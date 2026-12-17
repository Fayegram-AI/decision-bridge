// Lazy targets separate local readiness and pure preflight from client construction.
import { optionsObject, TRANSPORT_FIELDS } from '../options.mjs';
import { DecisionError, requireCondition as check } from '../errors.mjs';
import { cloneJson, freezeJson, equalJson } from '../validation.mjs';
import { providerContract } from '../provider-contract.mjs';
import { createBridge } from '../bridge.mjs';
import { clientProfile, markedRequest } from '../client-selection.mjs';
import { canonical, inferType, isOpenRouter, policyFields, reconcile, requireModel, selectModel } from '../model-selection.mjs';
import { createProvider } from '../providers/index.mjs';
import { createExtractionProvider } from '../extraction/index.mjs';
import { extractionProviderContract } from '../extraction/result.mjs';
import { prepareCommonOpenRouterExtraction } from '../extraction/openrouter.mjs';
import { prepareCommonOpenRouterDecision } from '../providers/openrouter-decisions.mjs';
import { openRouterSettings, hasOpenRouterCatalog } from '../providers/openrouter-shared.mjs';
import { prepareCommonGeminiDecision } from '../providers/gemini-codec.mjs';
import { GEMINI_REQUEST_CEILING } from '../providers/gemini-profile.mjs';
import { validateExtractionRequest } from '../extraction/validation.mjs';
import { preflightCommonJevDecision } from '../providers/jev-preflight.mjs';
import { preflightCommonDecision } from '../providers/decisions-preflight.mjs';
import { preflightCommonCloudflareDecision } from '../providers/cloudflare-preflight.mjs';
import { cloudflareGateway, validateCloudflareLimits } from '../providers/cloudflare-profile.mjs';
import { jevDangerZone, jevRequestLimit } from '../providers/jev-profile.mjs';
import { validateApiKey, parseBaseURL } from '../transport.mjs';
import { ROUTE_FIELDS, integer } from './configuration.mjs';

// CLI-only context stays outside the public registration shape and provider wire settings.
export const registryEnvironment = new WeakMap();
export const factoryProfiles = new WeakMap();

const NATIVE = ['gemini-decisions', 'openrouter-decisions', 'openrouter-extraction', 'jev', 'openai-decisions', 'cloudflare-decisions', 'cloudflare-extraction'];
const pure = { 'gemini-decisions': (request, options) => prepareCommonGeminiDecision(request, options).request,
    'openrouter-decisions': (request, options) => prepareCommonOpenRouterDecision(request, options).request, 'openrouter-extraction': prepareCommonOpenRouterExtraction, jev: preflightCommonJevDecision, 'openai-decisions': preflightCommonDecision,
    'cloudflare-decisions': preflightCommonCloudflareDecision, 'cloudflare-extraction': validateExtractionRequest };

function nativeConfig(input, model, operation) {
    check(input && typeof input === 'object' && !Object.hasOwn(input, 'model'),
        'Move config.model to route.model and remove config.model.', 'CONFIGURATION_ERROR');
    const supplied = Object.getOwnPropertyDescriptor(input, 'type')?.value;
    const type = supplied === undefined ? inferType(model, operation) : supplied;
    check(NATIVE.includes(type), 'Unknown routing native provider type.', 'CONFIGURATION_ERROR');
    const cloudflare = type.startsWith('cloudflare-');
    optionsObject(input, ['type', 'apiKey', 'baseURL', ...TRANSPORT_FIELDS,
        ...(cloudflare ? ['transport', 'accountId', 'ai', 'rejectIfBusy', 'gateway'] : []),
        ...(type === 'jev' ? ['dangerZone'] : []), ...(type.startsWith('openrouter-') ? ['api', 'protocol', 'providerPreferences'] : [])], 'Route provider config');
    // Snapshot JSON settings, retaining only the explicitly supported opaque handles.
    const { fetchImpl, ai, ...json } = input;
    const config = { type, ...cloneJson(Object.fromEntries(Object.entries(json).filter(([, value]) => value !== undefined)), 'route config', 'CONFIGURATION_ERROR'),
        ...(fetchImpl === undefined ? {} : { fetchImpl }), ...(ai === undefined ? {} : { ai }) };
    check(fetchImpl === undefined || typeof fetchImpl === 'function', 'fetchImpl must be a function.', 'CONFIGURATION_ERROR');
    if (model !== undefined) canonical(type, model, 'CONFIGURATION_ERROR');
    for (const key of ['timeoutMs', 'maxResponseBytes', 'maxRequestBytes']) if (config[key] !== undefined) {
        const ceiling = key === 'maxRequestBytes' && type === 'gemini-decisions' ? GEMINI_REQUEST_CEILING
            : key.endsWith('Bytes') ? 67108864 : 2147483647;
        integer(config[key], key, ceiling);
    }
    check(config.maxRetries === undefined || (Number.isSafeInteger(config.maxRetries) && config.maxRetries >= 0 && config.maxRetries <= 10), 'Invalid maxRetries.', 'CONFIGURATION_ERROR');
    check(config.apiKey === undefined || typeof config.apiKey === 'string', 'apiKey must be text.', 'CONFIGURATION_ERROR');
    if (config.baseURL !== undefined) {
        parseBaseURL(config.baseURL, { originOnly: true });
    }
    if (type.startsWith('openrouter-')) Object.assign(config, openRouterSettings(withoutType(config), { extraction: type.endsWith('-extraction') }));
    if (type === 'jev') { config.dangerZone = jevDangerZone(config.dangerZone); jevRequestLimit(config.maxRequestBytes); }
    if (cloudflare) {
        config.transport ??= 'rest';
        check(['rest', 'binding'].includes(config.transport), 'Unknown transport.', 'CONFIGURATION_ERROR');
        check(config.transport !== 'binding' || ['accountId', 'apiKey', 'baseURL', 'fetchImpl'].every(key => config[key] === undefined), 'Binding cannot use REST settings.', 'CONFIGURATION_ERROR');
        check(config.transport !== 'rest' || ai === undefined, 'REST cannot use a binding.', 'CONFIGURATION_ERROR');
        check(config.accountId === undefined || typeof config.accountId === 'string', 'Invalid accountId.', 'CONFIGURATION_ERROR');
        if (config.gateway !== undefined) config.gateway = cloudflareGateway(config.gateway);
        validateCloudflareLimits(config);
    }
    delete config.model;
    return Object.freeze(config);
}

function readyNative(config) {
    if (config.transport === 'binding') return typeof config.ai?.run === 'function';
    try { validateApiKey(config.apiKey); } catch { return false; }
    return !config.type.startsWith('cloudflare-') || typeof config.accountId === 'string' &&
        /^[A-Za-z0-9_-]+$/.test(config.accountId.trim()) && !/^(replace_with_|your_actual_|paste_)/i.test(config.accountId.trim());
}

/** Does not inspect supplied provider methods until an execution or inspection preflight. */
export function target(id, input, recovery, permission, env) {
    optionsObject(input, ROUTE_FIELDS, 'Concrete route');
    input = Object.assign(Object.create(null), input);
    policyFields(input);
    check([input.provider, input.config, input.factory].filter(value => value !== undefined).length === 1,
        'Each route needs exactly one provider, config or factory.', 'CONFIGURATION_ERROR');
    for (const key of ['enabled', 'required', 'ready', 'singleDispatch', 'allowGenerative']) check(input[key] === undefined || typeof input[key] === 'boolean', `${key} must be boolean.`, 'CONFIGURATION_ERROR');
    check(input.operation === undefined || ['decision', 'extraction'].includes(input.operation), 'Unknown route operation.', 'CONFIGURATION_ERROR');
    check(input.description === undefined || (typeof input.description === 'string' && input.description.length <= 2000), 'Route description exceeds 2000 characters.', 'CONFIGURATION_ERROR');
    check(input.cooldownGroup === undefined || (typeof input.cooldownGroup === 'string' && input.cooldownGroup.length > 0 && input.cooldownGroup.length <= 100), 'Invalid cooldownGroup.', 'CONFIGURATION_ERROR');
    check(input.model === undefined || (typeof input.model === 'string' && input.model.trim()), 'Invalid route model.', 'CONFIGURATION_ERROR');
    let config = input.config === undefined ? undefined : nativeConfig(input.config, input.model, input.operation);
    const operation = input.operation ?? (config?.type.endsWith('-extraction') ? 'extraction' : 'decision');
    check(input.kind === undefined || !config && operation === 'decision' && ['decision', 'generative'].includes(input.kind),
        'kind applies only to supplied decision providers or factories.', 'CONFIGURATION_ERROR');
    check(!config || (config.type.endsWith('-extraction')) === (operation === 'extraction'), 'Provider operation mismatch.', 'CONFIGURATION_ERROR');
    check(input.factory === undefined || (operation === 'decision' && typeof input.factory === 'function' && ['decision', 'generative'].includes(input.kind)),
        'Factories require an explicit decision or generative kind.', 'CONFIGURATION_ERROR');
    check(operation !== 'extraction' || config || extractionProviderContract(input.provider),
        'Extraction routes require an extraction provider.', 'CONFIGURATION_ERROR');
    let provider = input.provider;
    check(input.provider === undefined || !!provider, 'A supplied provider must be an object.', 'CONFIGURATION_ERROR');
    const declared = factoryProfiles.get(input.factory);
    function profile() {
        if (!provider) return config ?? declared;
        const client = clientProfile(provider);
        // An application module cannot silently claim the native selector namespace.
        return declared?.type === 'custom' ? { ...client, type: 'custom' } : client;
    }
    function verifyModel(client) {
        const { type, binding } = clientProfile(client);
        if (input.model !== undefined) canonical(type, input.model, 'CONFIGURATION_ERROR');
        reconcile(type, input.model, binding, 'CONFIGURATION_ERROR');
    }
    if (provider) verifyModel(provider);
    const contract = provider && operation === 'decision' ? providerContract(provider) : undefined;
    const kind = contract?.kind ?? input.kind ?? (operation === 'extraction' ? 'extraction' : 'decision');
    check(input.kind === undefined || input.kind === (contract?.kind ?? kind), 'Provider kind mismatch.', 'CONFIGURATION_ERROR');
    check(kind !== 'generative' || input.allowGenerative === true, 'Generative routing requires allowGenerative: true.', 'CONFIGURATION_ERROR');
    if (recovery && input.enabled !== false) {
        if (config) {
            check((config.maxRetries ?? 0) === 0 && (config.gateway?.retries?.maxAttempts ?? 1) === 1,
                'Failover requires maxRetries: 0 and Gateway maxAttempts: 1.', 'CONFIGURATION_ERROR');
            check(!config.type.startsWith('openrouter-') || config.providerPreferences.allow_fallbacks === false,
                'Local failover requires OpenRouter allow_fallbacks: false.', 'CONFIGURATION_ERROR');
            config = Object.freeze({ ...config, maxRetries: 0 });
        } else check(input.singleDispatch === true, 'Failover requires singleDispatch: true for supplied providers and factories.', 'CONFIGURATION_ERROR');
    }
    const descriptor = { id, operation, kind, enabled: input.enabled !== false, required: input.required === true,
        description: input.description ?? '',
        // A factory may be ineligible before its implementation is ever loaded.
        opaqueRegistration: input.factory && !declared ? Object.freeze({ model: input.model }) : undefined,
        get binding() { return profile()?.binding; },
        get model() { return input.model ?? profile()?.binding; },
        get type() { return profile()?.type; },
        get api() {
            const info = profile();
            return info?.type === 'openrouter-decisions' ? info.api ?? 'decisions'
                : info?.type === 'openrouter' ? 'chat' : info?.type;
        },
        get fallback() { return input.fallbackModel ?? profile()?.fallbackModel; }, cooldownGroup: input.cooldownGroup,
        isReady: () => input.ready !== false && (config ? readyNative(config) : true),
        get defersModelSupport() { return isOpenRouter(descriptor.type); },
        get catalogSource() {
            if (provider) return hasOpenRouterCatalog(provider) ? provider : undefined;
            if (config?.type.startsWith('openrouter-') && config.api !== 'systemone') return config;
        },
        isInitialized: () => !!provider,
        canonical: value => value === undefined ? undefined : canonical(descriptor.type, value),
        resolve(requested) {
            const info = profile();
            if (!info) return { state: 'deferred' };
            if (info.type === 'custom' && requested === undefined && input.model === undefined && info.defaultModel !== undefined) {
                canonical(info.type, info.defaultModel);
            }
            return selectModel({ env, type: info.type, api: descriptor.api, protocol: info.protocol, operation, binding: info.binding, route: input.model,
                requested, defaultModel: info.defaultModel, fallbackModel: descriptor.fallback,
                allowModelFallback: permission ?? info.allowModelFallback });
        },
        preflight(request, previous, lock) {
            if (!provider && !config) return;
            const selection = previous?.selection ?? lock ?? requireModel(descriptor.resolve(request.model));
            const resolved = previous?.request ?? (provider ? markedRequest(provider, request, selection)
                : freezeJson({ ...request, model: selection.model }));
            if (config) pure[config.type](resolved, preflightOptions(config));
            else if (operation === 'extraction') {
                const validated = provider.validate(resolved);
                if (validated?.model !== undefined) reconcile(descriptor.type, validated.model, selection.model, 'UNSUPPORTED_CAPABILITY');
            } else createBridge({ provider }).validate(resolved);
            return Object.freeze({ request: resolved, selection });
        },
        async initialize(signal) {
            if (provider) {
                if (operation === 'decision') check(providerContract(provider).kind === kind, 'Registered provider kind changed.', 'CONFIGURATION_ERROR');
                return provider;
            }
            // Failures are never cached; one caller's cancellation cannot poison future calls.
            let initialized;
            try {
                initialized = config ? config.type.endsWith('-extraction')
                    ? createExtractionProvider(config) : createProvider(config)
                    : await input.factory(Object.freeze({ signal }));
            } catch (error) {
                if (config && error instanceof DecisionError) throw error;
                throw new DecisionError('Route provider initialization failed.', { code: 'CONFIGURATION_ERROR' });
            }
            if (operation === 'decision') check(providerContract(initialized).kind === kind, 'Initialized provider kind mismatch.', 'CONFIGURATION_ERROR');
            verifyModel(initialized);
            if (!signal.aborted) provider ??= initialized;
            if (provider) return provider;
            return initialized;
        },
        // Private identity is never exposed in inspection or diagnostics.
        get identity() { return provider ?? input.factory ?? config; },
        config,
    };
    return Object.freeze(descriptor);
}

function withoutType(config) { const { type: _type, ...rest } = config; return rest; }
function preflightOptions(config) {
    return Object.fromEntries(['model', 'maxRequestBytes', 'protocol', 'providerPreferences', ...(config.type === 'jev' ? ['dangerZone'] : []),
        ...(config.type.startsWith('cloudflare-') ? ['transport', 'gateway', 'maxRetries', 'rejectIfBusy'] : [])]
        .filter(key => config[key] !== undefined).map(key => [key, config[key]]));
}

export function createTargets(options) {
    const entries = Object.entries(options.routes).filter(([id]) => id !== 'auto').map(([id, value]) => [id,
        target(id, value, !!options.auto?.failover && options.auto.candidates.includes(id), options.allowModelFallback, registryEnvironment.get(options.routes))]);
    // Reject duplicates we can prove; opaque factories/accounts are not guessed equivalent.
    for (let i = 0; i < entries.length; i++) for (let j = 0; j < i; j++) {
        const a = entries[i][1]; const b = entries[j][1];
        const equal = (target, value) => target.type ? target.canonical(value) : value;
        check(!(a.operation === b.operation && equal(a, a.model) === equal(b, b.model) &&
            (a.model !== undefined || a.fallback === b.fallback) && sameConnection(a, b)), 'Duplicate concrete route target.', 'CONFIGURATION_ERROR');
    }
    return new Map(entries);
}

// Compare only known identities. A client returned by two different factories may be shared.
export function sameConnection(a, b) {
    if (a.identity === b.identity) return true;
    if (!a.config || !b.config || a.config.fetchImpl !== b.config.fetchImpl || a.config.ai !== b.config.ai) return false;
    return Object.keys({ ...a.config, ...b.config }).every(key =>
        ['fetchImpl', 'ai'].includes(key) || equalJson(a.config[key], b.config[key]));
}
