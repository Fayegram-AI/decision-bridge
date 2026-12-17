// Pure policy and capability filtering is shared by inspection and execution.
import { DecisionError, requireCondition as check } from '../errors.mjs';
import { freezeJson } from '../validation.mjs';
import { matches, requestFacts, publicTarget } from './context.mjs';
import { ambiguousApis, matchesBinding, ownership } from './ownership.mjs';
import { cooldownKey } from './cooldown.mjs';
import { preferredCandidates } from './openrouter-catalog.mjs';

const EXCLUSIONS = new Set(['VALIDATION_ERROR', 'UNSUPPORTED_CAPABILITY', 'UNSUPPORTED_OPERATION', 'REQUEST_TOO_LARGE', 'INPUT_TOO_LARGE']);

export function eligible(registry, policy, request, operation, call, cooldowns, { direct, prepared = true, admitted = new Map(), lock } = {}) {
    const facts = requestFacts(request, operation, call.labels);
    let permitted = new Set(direct ? [direct] : policy.candidates);
    if (!direct) {
        if (call.candidates) permitted = new Set([...permitted].filter(id => call.candidates.includes(id)));
        for (const rule of policy.rules ?? []) if (prepared && rule.effect === 'require' && matches(rule.when, facts)) {
            permitted = new Set([...permitted].filter(id => rule.routes.includes(id)));
        }
    }
    const owns = lock ? target => lock.api === target.api : direct ? () => true : ownership(registry, policy, operation, request.model, permitted);
    const entries = [];
    for (const id of direct ? [direct] : policy.candidates) {
        const target = registry.get(id);
        let status = !target.enabled ? 'disabled' : target.operation !== operation ? 'wrong-operation'
            : !target.isReady() ? 'unavailable' : !permitted.has(id) ? 'constrained' : undefined;
        let code;
        let modelIssue;
        let retryAt;
        if (!status && (!owns(target) || !matchesBinding(target, lock?.model ?? request.model) ||
            !matchesBinding(target, call.invocation) || call.invocation !== undefined && target.type &&
            target.canonical(call.invocation) !== target.canonical(request.model))) {
            status = 'unsupported';
            code = 'UNSUPPORTED_CAPABILITY';
            modelIssue = !owns(target) ? 'unbound' : target.model !== undefined ? 'conflict' : 'incompatible';
        }
        if (!status && !prepared) status = 'preparation-required';
        if (!status) {
            try {
                const candidate = target.preflight(request, admitted.get(id), lock);
                if (candidate) admitted.set(id, candidate);
                status = candidate ? 'eligible' : 'provisional';
            }
            catch (error) {
                if (!(error instanceof DecisionError)) throw error;
                if (!EXCLUSIONS.has(error.code)) throw error;
                if (error.code === 'UNSUPPORTED_CAPABILITY' && target.type === 'custom') modelIssue = 'incompatible';
                if (error.code === 'VALIDATION_ERROR' && target.resolve(request.model).state === 'missing') modelIssue = 'missing';
                status = 'unsupported'; code = error.code;
            }
        }
        // A temporary cooldown cannot make an incompatible request retryable.
        const expires = cooldowns.get(cooldownKey(target));
        if (!direct && ['eligible', 'provisional', 'preparation-required'].includes(status) && expires > Date.now()) {
            status = 'cooldown'; retryAt = expires;
        }
        const selection = admitted.get(id)?.selection;
        entries.push({ ...publicTarget(target), status,
            ...(selection ? { model: selection.model, resolvedModel: selection.resolvedModel, modelOrigin: selection.modelOrigin } : {}),
            ...(status === 'eligible' && target.defersModelSupport ? { modelSupport: 'unverified' } : {}),
            ...(modelIssue ? { modelIssue } : {}), ...(code ? { code } : {}), ...(retryAt ? { retryAt } : {}) });
    }
    const verified = entries.filter(item => item.status === 'eligible').map(item => item.id);
    const provisional = entries.filter(item => ['provisional', 'preparation-required'].includes(item.status)).map(item => item.id);
    return { entries, verified, provisional, facts, admitted, apiConflict: ambiguousApis(registry, verified, request) };
}

export function localChoice(policy, verified, facts) {
    if (verified.length === 1) return { id: verified[0], method: 'single' };
    for (const rule of policy.rules ?? []) if (rule.effect === 'prefer' && matches(rule.when, facts)) {
        const id = rule.routes.find(id => verified.includes(id));
        if (id) return { id, method: 'rule' };
    }
    const id = policy.priority?.find(id => verified.includes(id));
    return id ? { id, method: 'priority' } : undefined;
}

// Catalog filtering can remove OpenRouter candidates only. A rule or priority
// that already picks another provider therefore survives every catalog outcome.
export function catalogCanChangeChoice(registry, policy, report) {
    if (report.provisional.length || policy.policy === 'decision-assisted' && policy.selector?.when === 'multiple') return true;
    const choice = localChoice(policy, report.verified, report.facts);
    return !choice || !!registry.get(choice.id).catalogSource;
}

export function selectorReadiness(policy, registry) {
    if (policy.policy !== 'decision-assisted') return { ready: false, reason: 'policy' };
    const selector = policy.selector;
    if (!selector) return { ready: false, reason: 'missing-selector' };
    const target = registry.get(selector.route);
    if (!target.enabled || target.operation !== 'decision' || target.kind !== 'decision' || !target.isReady()) return { ready: false, reason: 'selector-unavailable' };
    if (target.resolve().state === 'missing') return { ready: false, reason: 'selector-model-required' };
    if (selector.minProbability === undefined || selector.minMargin === undefined) return { ready: false, reason: 'selector-thresholds-required' };
    return { ready: true };
}

export function assertRequired(registry, policy, operation) {
    for (const id of policy.candidates) {
        const target = registry.get(id);
        check(!target.enabled || !target.required || target.operation !== operation || target.isReady(),
            'A required enabled route lacks local provider configuration.', 'CONFIGURATION_ERROR');
    }
}

export function noEligible(report) {
    const cooldown = report.entries.filter(item => item.status === 'cooldown');
    throw new DecisionError(cooldown.length ? 'Eligible routes are temporarily unavailable.' : 'No configured route can execute this request.',
        { code: cooldown.length ? 'ROUTE_UNAVAILABLE' : 'NO_ELIGIBLE_ROUTE',
            ...(cooldown.length ? { retryAfterMs: Math.max(0, Math.min(...cooldown.map(item => item.retryAt)) - Date.now()) } : {}) });
}

export function inspection(registry, policy, request, operation, call, cooldowns, needsPrepare, requestedRoute, canClarify, catalog) {
    const direct = requestedRoute === 'auto' ? undefined : requestedRoute;
    const report = eligible(registry, policy, request, operation, call, cooldowns, { direct, prepared: !needsPrepare });
    const discoveryMatters = !direct && catalog && catalogCanChangeChoice(registry, policy, report);
    if (!direct) catalog?.apply(report, request);
    const preferred = preferredCandidates(report);
    const unresolved = report.provisional.length > 0 || discoveryMatters && report.refreshDue;
    const requiresSelector = !direct && policy.policy === 'decision-assisted' && policy.selector?.when === 'multiple' && preferred.length > 1;
    const choice = unresolved || requiresSelector || report.apiConflict ? undefined : direct && preferred.length ? { id: direct, method: 'direct' }
        : !direct ? localChoice(policy, preferred, report.facts) : undefined;
    const prerequisite = direct ? undefined : selectorReadiness(policy, registry);
    return freezeJson({ operation, requestedRoute, validationScope: needsPrepare || report.provisional.length ? 'structure' : 'provider',
        requiresPreparation: needsPrepare, routes: report.entries, eligible: report.verified, provisional: report.provisional,
        outcome: unresolved ? 'unresolved' : report.verified.length === 0 ? 'impossible' : choice ? 'selected' : 'ambiguous',
        ...(choice ? { selectedRoute: choice.id, method: choice.method, selectedModel: report.admitted.get(choice.id).selection.resolvedModel } : {}),
        ...(prerequisite ? { selector: prerequisite, missingUnattendedPrerequisite: policy.policy === 'decision-assisted' && !prerequisite.ready,
            clarificationAvailable: canClarify } : {}) });
}
