// Standalone invocations share connections, never a row's selected model.
import { DecisionError, requireCondition as check } from '../errors.mjs';
import { abortError, deadline, withSignal } from '../async.mjs';
import { assertCapabilities, builtInCapabilities } from '../capabilities.mjs';
import { isRecord, validateRequestStructure } from '../validation.mjs';
import { operationFor, ownerOf, selectModel, reconcile, requireModel, canonical, inferType } from '../model-selection.mjs';
import { clientProfile, markedRequest, requestId } from '../client-selection.mjs';
import { createBridge } from '../bridge.mjs';
import { configuredProvider } from './provider-loader.mjs';
import { isModule, validateConfig, validateEndpoint } from './config-validation.mjs';
import { decisionProfile } from './decisions.mjs';
import { openRouterProtocol } from '../providers/openrouter-profile.mjs';
import { extractionProfile } from './extractions.mjs';

function profileFor(config, extracting) {
    return extracting ? extractionProfile(config.provider) : decisionProfile(config.provider, config.api);
}

export function standalone(loaded, command, values, extracting, signal) {
    const { config: saved, invocation, defaultProvider, env } = loaded;
    const operation = extracting ? 'extraction' : 'decision';
    const init = command === 'init';
    const clients = new Map();
    const maxInputBytes = Math.max(saved.maxRequestBytes ?? 0, saved.provider
        ? profileFor(saved, extracting)?.inputLimit ?? 8 * 1024 * 1024
        : extracting ? extractionProfile(defaultProvider).inputLimit
            : Math.max(...['jev', 'cloudflare-decisions'].map(id => decisionProfile(id).inputLimit)));

    function resolve(input, client) {
        const requested = requestId(input);
        const module = isModule(saved);
        const implementation = client && clientProfile(client);
        const binding = saved.model ?? (module ? saved.options?.model : undefined);
        const providerType = saved.provider?.startsWith('custom-') ? saved.preset ?? 'custom' : saved.provider;
        const type = providerType ?? ownerOf(binding ?? invocation ?? requested);
        if (module) reconcile(type, saved.model, saved.options?.model, 'CONFIGURATION_ERROR');
        if (binding !== undefined && type) canonical(type, binding, 'CONFIGURATION_ERROR');
        reconcile(type, invocation, binding, 'CONFIGURATION_ERROR');
        reconcile(type, requested, invocation);
        const fallbackModel = saved.fallbackModel ?? implementation?.fallbackModel;
        const environmentModel = () => {
            const value = loaded.environmentModel ?? (!saved.provider && !extracting ? env.JEV_MODEL : undefined);
            check(value === undefined || typeof value === 'string' && value.trim(),
                'Environment model must be nonempty.', 'CONFIGURATION_ERROR');
            return value;
        };
        // A factory may advertise a higher-priority intrinsic default after loading.
        const selection = selectModel({ type, operation, api: saved.api, protocol: saved.protocol, requested: requested ?? invocation, binding,
            defaultModel: implementation?.defaultModel, deferred: module && !client,
            allowModelFallback: saved.allowModelFallback ?? implementation?.allowModelFallback,
            fallbackModel, env, environmentModel, implicitJev: loaded.environmentModel === undefined, implicit: saved.provider ? undefined : defaultProvider });
        const provider = saved.provider ?? selection.type ??
            (init && fallbackModel ? inferType(fallbackModel, operation) : undefined);
        if (!provider && !init) requireModel(selection);
        check(provider && operationFor(provider) === operation,
            'Select a provider or model matching the command operation.', 'CONFIGURATION_ERROR');
        const scoped = loaded.scoped(provider);
        const config = validateConfig({ ...scoped.config, provider,
            ...(init && invocation !== undefined ? { model: invocation } : {}) }, { complete: !init });
        if (init) validateEndpoint(config);
        check(!values.unified || config.provider === 'openrouter-decisions' && openRouterProtocol(config) === 'v1',
            '--unified requires native OpenRouter Decisions v1.', 'USAGE_ERROR');
        const profile = profileFor(config, extracting);
        check(!values.native || profile?.native, 'This provider does not expose a separate native request format.', 'USAGE_ERROR');
        check(command !== 'models' || !profile || profile.models,
            'This decision provider does not implement model listing.', 'UNSUPPORTED_OPERATION');
        return { config, flags: scoped.flags, selection, profile, module };
    }

    function prepare(input, client) {
        check(isRecord(input), 'A request object is required.');
        const resolved = resolve(input, client);
        const { selection, module, profile, config, flags } = resolved;
        if ((!module && (profile || command !== 'validate')) || client) requireModel(selection);
        const raw = selection.state === 'selected' ? { ...input, model: selection.model } : input;
        if ((values.native || extracting) && flags.rejectIfBusy !== undefined) {
            check(raw.options === undefined || isRecord(raw.options), 'Native execution options must be an object.');
            raw.options = { ...raw.options, rejectIfBusy: flags.rejectIfBusy };
        }
        const validated = profile ? profile[values.native ? 'native' : 'common'](raw, profile.options(config), ...(values.unified ? [true] : []))
            : validateRequestStructure(raw);
        if (!profile && !module) assertCapabilities(validated,
            builtInCapabilities(config.provider, selection.resolvedModel, config));
        return { ...resolved, raw, validated };
    }

    function connect(config) {
        const id = JSON.stringify(config);
        if (!clients.has(id)) clients.set(id, configuredProvider({ ...loaded, config }, { signal }));
        return clients.get(id);
    }

    function validate(input) {
        const { selection, module, config, validated } = prepare(input);
        return { valid: true, operation, validationScope: module ? 'structure' : 'provider',
            ...(config.provider.startsWith('openrouter-') || config.preset === 'openrouter' ? { modelSupport: 'unverified' } : {}),
            ...(extracting ? { fieldCount: Object.keys(validated.fields).length } : { questionCount: Object.keys(validated.questions).length }),
            model: selection.model ?? null,
            ...(selection.state === 'selected' ? { resolvedModel: selection.resolvedModel, modelOrigin: selection.modelOrigin } : {}),
            ...(values.native ? { native: true } : {}) };
    }

    async function execute(input, budget) {
        let prepared = prepare(input);
        budget?.throwIfAborted();
        const provider = await connect(prepared.config);
        if (prepared.module) prepared = prepare(input, provider);
        const { selection, raw, config } = prepared;
        const request = markedRequest(provider, raw, requireModel(selection));
        if (extracting) return values.native ? provider.createExtraction(request, { signal }) : provider.extract(request, { signal });
        const timeoutMs = config.timeoutMs ?? 60000;
        if (!values.native) return createBridge({ provider, timeoutMs }).evaluate(request, { signal });
        budget.throwIfAborted();
        const method = values.unified ? 'createUnifiedDecision' : 'createDecision';
        return provider[method](request, { signal: budget.signal });
    }

    async function evaluate(input) {
        if (!values.native || extracting) return execute(input);
        // Native decisions bypass the bridge. Include synchronous preflight in
        // the same per-row deadline and distinguish expiry from caller aborts.
        const budget = deadline(saved.timeoutMs ?? 60000, signal);
        try {
            budget.throwIfAborted();
            const result = await withSignal(execute(input, budget), budget.signal);
            budget.throwIfAborted();
            return result;
        } catch (error) {
            if (signal?.aborted) throw abortError();
            if (budget.timedOut) throw new DecisionError('Native decision deadline exceeded.', { code: 'TIMEOUT' });
            throw error;
        } finally { budget.close(); }
    }

    return { validate, evaluate, maxInputBytes,
        template: () => resolve().config,
        async models() {
            const { config } = resolve();
            return createBridge({ provider: await connect(config), timeoutMs: config.timeoutMs ?? 60000 }).listModels({ signal });
        },
    };
}
