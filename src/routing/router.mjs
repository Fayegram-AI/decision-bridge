// Shared operation-independent state machine; existing bridges own result validation.
import { forConsumer } from '../client-selection.mjs';
import { matchesBinding, constraintType, ownership } from './ownership.mjs';
import { reconcile } from '../model-selection.mjs';
import { optionsObject } from '../options.mjs';
import { validateSignal } from '../async.mjs';
import { DecisionError, requireCondition as check } from '../errors.mjs';
import { validateRequestStructure, cloneJson, freezeJson } from '../validation.mjs';
import { validateExtractionStructure } from '../extraction/validation.mjs';
import { routerOptions, ids, integer } from './configuration.mjs';
import { createTargets } from './targets.mjs';
import { inspection, selectorReadiness, assertRequired, noEligible } from './eligibility.mjs';
import { refreshEligibility, candidateDiagnostics } from './preflight.mjs';
import { openRouterCatalog } from './openrouter-catalog.mjs';
import { routingBudget } from './budget.mjs';
import { selectRoute } from './selection.mjs';
import { executeSelected, observe } from './execution.mjs';
import { MAX_JSON_NODES } from '../json-limits.mjs';

export const routerInternals = new WeakMap();
const CALL_FIELDS = ['route', 'candidates', 'labels', 'routingDescription', 'onAmbiguity', 'clarify', 'signal', 'timeoutMs'];

export function makeRouter(input, operation) {
    const options = routerOptions(input);
    const registry = createTargets(options);
    const policy = options.auto;
    const cooldowns = new Map();
    const catalog = openRouterCatalog(registry, policy, operation);
    const state = { options, registry, policy, cooldowns, operation, catalog };
    // Neutral admission accepts the largest contract; candidate preflights enforce their own limits.
    const structure = operation === 'decision' ? value => validateRequestStructure(value, { maxJsonNodes: MAX_JSON_NODES })
        : value => validateExtractionStructure(value, { allowZeroThreshold: true, numericListInteger: true });
    const normalized = new WeakSet();
    function callOptions(value) {
        if (normalized.has(value)) return { ...value };
        optionsObject(value, CALL_FIELDS, 'Routing call options');
        const { signal, onAmbiguity, ...json } = value;
        validateSignal(signal);
        const supplied = Object.fromEntries(Object.entries(json).filter(([, setting]) => setting !== undefined));
        const call = { ...cloneJson(supplied, 'routing call options', 'CONFIGURATION_ERROR'), signal, onAmbiguity };
        const route = call.route ?? options.defaultRoute;
        check(route !== undefined && (route === 'auto' ? !!policy : registry.has(route)), 'Select a configured route or set defaultRoute.', 'CONFIGURATION_ERROR');
        if (call.candidates !== undefined) {
            ids(call.candidates, 'call.candidates');
            check((route === 'auto' || !call.route && policy) && call.candidates.every(id => policy.candidates.includes(id)), 'Call candidates must narrow auto.candidates.', 'CONFIGURATION_ERROR');
        }
        if (call.labels !== undefined) check(Array.isArray(call.labels) && call.labels.length <= 100 &&
            call.labels.every(label => typeof label === 'string' && label.length > 0 && label.length <= 100), 'Invalid routing labels.', 'CONFIGURATION_ERROR');
        check(call.routingDescription === undefined || typeof call.routingDescription === 'string', 'routingDescription must be text.', 'CONFIGURATION_ERROR');
        check(call.onAmbiguity === undefined || typeof call.onAmbiguity === 'function', 'onAmbiguity must be a function.', 'CONFIGURATION_ERROR');
        check(call.clarify === undefined || typeof call.clarify === 'boolean', 'clarify must be boolean.', 'CONFIGURATION_ERROR');
        if (call.timeoutMs !== undefined) integer(call.timeoutMs, 'timeoutMs');
        const result = { ...call, route, implicit: call.route === undefined };
        normalized.add(result);
        return result;
    }
    // CLI flags are separate constraints. Carry them through re-inspection without
    // changing the spelling of the row or sharing state with another batch item.
    const invocations = new WeakMap();
    function resolveCall(call, request, original) {
        call.invocation = invocations.get(original);
        if (call.route === 'auto' || !call.implicit || !policy) return;
        const target = registry.get(call.route);
        if (request.model !== undefined && (!matchesBinding(target, request.model) || !matchesBinding(target, call.invocation)
            || !ownership(registry, policy, operation, request.model, new Set([call.route]))(target))) call.route = 'auto';
        check(!call.candidates || call.route === 'auto', 'Call candidates must narrow auto.candidates.', 'CONFIGURATION_ERROR');
    }
    function constrain(input, value, model) {
        if (model === undefined) return input;
        const request = structure(forConsumer(input));
        const call = callOptions(value);
        resolveCall(call, { ...request, model });
        reconcile(constraintType(registry, policy, operation, call, model), request.model, model);
        const constrained = { ...request, model: request.model ?? model };
        invocations.set(constrained, model);
        return constrained;
    }
    function callback(call) {
        return call.route === 'auto' && call.clarify !== false && policy.clarification?.enabled !== false
            ? call.onAmbiguity ?? options.onAmbiguity : undefined;
    }
    function prerequisites(call, clarify) {
        if (call.route !== 'auto') {
            const target = registry.get(call.route);
            check(target.enabled, 'The requested route is disabled.', 'ROUTE_UNAVAILABLE');
            check(target.operation === operation, 'Requested route has a different operation.', 'UNSUPPORTED_OPERATION');
            check(target.isReady(), 'Requested route lacks local provider configuration.', 'CONFIGURATION_ERROR');
        } else {
            assertRequired(registry, policy, operation);
            check(policy.policy !== 'decision-assisted' || !!clarify || selectorReadiness(policy, registry).ready,
                'Unattended decision-assisted routing requires a ready decision selector, model and explicit minProbability/minMargin.', 'CONFIGURATION_ERROR');
        }
    }
    function errorWithDiagnostics(error, ticket) {
        const safe = error instanceof DecisionError ? error : new DecisionError('Routing failed.', { code: 'PROVIDER_ERROR' });
        return new DecisionError(safe.message, { ...safe.toJSON(), routing: freezeJson(cloneJson({ ...ticket.diagnostics,
            timings: ticket.budget.timings() })) });
    }
    async function prepare(input, value = {}, admission) {
        const call = callOptions(value);
        const budget = routingBudget(options, call, admission?.startedAt);
        const ticket = { call, budget, admission, requestedRoute: call.route, clarify: callback(call), diagnostics: {
            requestedRoute: call.route, ...(options.policyRevision === undefined ? {} : { policyRevision: options.policyRevision }), attempts: [],
        } };
        try {
            await budget.run('work', async signal => {
                ticket.request = freezeJson(structure(forConsumer(input)));
                if (ticket.request.model !== undefined) ticket.diagnostics.requestedModel = ticket.request.model;
                resolveCall(call, ticket.request, input);
                // Resolve an opaque default before deciding which policy owns preparation.
                // A caller-selected route remains direct even if initialization reveals a pin.
                if (call.implicit && policy && call.route !== 'auto' && ticket.request.model !== undefined) {
                    const target = registry.get(call.route);
                    if (!target.type && target.enabled && target.operation === operation && target.isReady()) {
                        await target.initialize(signal);
                        resolveCall(call, ticket.request, input);
                    }
                }
                ticket.requestedRoute = ticket.diagnostics.requestedRoute = call.route;
                ticket.clarify = callback(call);
                prerequisites(call, ticket.clarify);
                if (options.prepare) {
                    let prepared;
                    try { prepared = await options.prepare(ticket.request, Object.freeze({ operation, requestedRoute: call.route, signal })); }
                    catch { throw new DecisionError('Routing preparation failed.', { code: 'EXTENSION_ERROR' }); }
                    if (prepared !== undefined) {
                        const next = structure(prepared);
                        const original = ticket.request.model;
                        if (next.model !== undefined) {
                            check(original !== undefined, 'Preparation cannot add a model.', 'EXTENSION_ERROR');
                            const type = constraintType(registry, policy, operation, call, original);
                            reconcile(type, next.model, original, 'EXTENSION_ERROR');
                        }
                        ticket.request = freezeJson(original === undefined ? next : { ...next, model: original });
                    }
                }
                const direct = call.route === 'auto' ? undefined : call.route;
                const report = await refreshEligibility(state, ticket.request, call, signal, { direct });
                ticket.report = report;
                ticket.diagnostics.candidates = candidateDiagnostics(report);
                if (!report.verified.length) noEligible(report);
            });
            return ticket;
        } catch (error) {
            admission?.done(); budget.close();
            throw errorWithDiagnostics(error, ticket);
        }
    }
    async function execute(ticket) {
        try {
            const selected = await selectRoute(ticket, state);
            const result = await executeSelected(ticket, state, selected);
            ticket.budget.close();
            return await observe(result, ticket, state);
        } catch (error) { throw errorWithDiagnostics(error, ticket); }
        finally { ticket.admission?.done(); ticket.budget.close(); }
    }
    const router = Object.freeze({
        operation,
        inspect(input, value = {}) {
            const call = callOptions(value);
            const request = structure(forConsumer(input));
            resolveCall(call, request, input);
            return inspection(registry, policy, request, operation, call, cooldowns, !!options.prepare, call.route, !!callback(call), catalog);
        },
        [operation === 'decision' ? 'evaluate' : 'extract']: async (input, call = {}) => execute(await prepare(input, call)),
    });
    routerInternals.set(router, { operation, callOptions, prepare, execute, constrain });
    return router;
}
