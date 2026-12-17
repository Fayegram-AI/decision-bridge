// Provider profiles own selectors. Resolution never probes a network or invents a connection.
import { requireCondition as check } from './errors.mjs';
import { environmentValue } from './runtime-env.mjs';
import { GEMINI_MODEL, knownGemini, geminiModel, reportedGeminiModel } from './providers/gemini-profile.mjs';
import { JEV_DEFAULT_MODEL, knownJev } from './providers/jev-profile.mjs';
import { OPENAI_DEFAULT_MODEL, openaiModelProfile, resolveOpenAIModel } from './providers/openai-profile.mjs';
import { knownCloudflare, cloudflareModel, extractionModel, knownExtraction } from './providers/cloudflare-profile.mjs';
import { openRouterModel } from './providers/openrouter-profile.mjs';

const trim = value => value.trim();
const profiles = new Map([
    ['gemini-decisions', { accepts: knownGemini, resolve: geminiModel, default: GEMINI_MODEL,
        reportedModel: reportedGeminiModel }],
    ['jev', { accepts: id => knownJev(id.trim()), resolve: trim, default: JEV_DEFAULT_MODEL }],
    ['openai-decisions', { accepts: openaiModelProfile, resolve: resolveOpenAIModel, default: OPENAI_DEFAULT_MODEL }],
    ['cloudflare-decisions', { accepts: knownCloudflare,
        resolve: cloudflareModel, default: cloudflareModel() }],
    ['cloudflare-extraction', { accepts: knownExtraction,
        resolve: extractionModel, default: extractionModel() }],
]);
export const isOpenRouter = type => ['openrouter', 'openrouter-decisions', 'openrouter-extraction'].includes(type);
export const operationFor = type => type?.endsWith('-extraction') ? 'extraction' : 'decision';
export const intrinsic = type => profiles.get(type)?.default;

export function ownerOf(id, { reported = false } = {}) {
    if (typeof id !== 'string') return;
    const owners = [...profiles].filter(([, profile]) => reported && profile.reportedModel
        ? profile.reportedModel(id) !== undefined : profile.accepts(id));
    check(owners.length < 2, 'Model has multiple native owners. Supply the provider.', 'CONFIGURATION_ERROR');
    return owners[0]?.[0];
}

// Live and saved responses share native ownership rules. Provider codecs
// handle generation conflicts, while an opaque build label has no known owner.
export function verifyReportedOwner(type, reported) {
    if (!profiles.has(type) || typeof reported !== 'string') return;
    const owner = ownerOf(reported.trim(), { reported: true });
    check(!owner || owner === type, 'Service reported a different model.', 'INVALID_RESPONSE');
}

export function inferType(id, operation) {
    const owner = ownerOf(id);
    check(owner && (!operation || operationFor(owner) === operation),
        'Supply a provider or a recognized native model for the requested operation.', 'CONFIGURATION_ERROR');
    return owner;
}

export function canonical(type, id, code = 'UNSUPPORTED_CAPABILITY') {
    check(typeof id === 'string' && id.trim(), 'Model must be nonempty text.', code);
    if (isOpenRouter(type)) return openRouterModel(id);
    const profile = profiles.get(type);
    if (profile?.accepts(id)) return profile.resolve(id);
    // Only explicitly addressed Jev and custom implementations may accept opaque IDs.
    const resolved = type === 'custom' ? id : trim(id);
    check((!profile || type === 'jev') && !ownerOf(resolved), 'Model is incompatible with the selected provider.', code);
    return resolved;
}

export function reconcile(type, supplied, binding, code = 'VALIDATION_ERROR') {
    if (supplied === undefined || binding === undefined) return;
    check(canonical(type, supplied, code) === canonical(type, binding, code), 'Explicit model selections conflict.', code);
}

export const POLICY_FIELDS = ['fallbackModel', 'allowModelFallback'];
export function policyFields(input) {
    const { fallbackModel, allowModelFallback } = input;
    check(fallbackModel === undefined || typeof fallbackModel === 'string' && fallbackModel.trim(),
        'fallbackModel must be nonempty text.', 'CONFIGURATION_ERROR');
    check(allowModelFallback === undefined || typeof allowModelFallback === 'boolean',
        'allowModelFallback must be boolean.', 'CONFIGURATION_ERROR');
    return { fallbackModel, allowModelFallback };
}

// Defer environment reads until a fallback is actually needed, including in browsers.
export function permitted(explicit, env) {
    if (explicit !== undefined) return policyFields({ allowModelFallback: explicit }).allowModelFallback;
    const flag = environmentValue('DECISION_ALLOW_MODEL_FALLBACK', env);
    check(flag === undefined || flag === 'true' || flag === 'false',
        'DECISION_ALLOW_MODEL_FALLBACK must be true or false.', 'CONFIGURATION_ERROR');
    return flag !== 'false';
}

export function selectModel({ type, api, protocol, operation = operationFor(type), requested, binding, route,
    defaultModel = intrinsic(type), deferred, fallbackModel, allowModelFallback, environmentModel, env, implicit, implicitJev }) {
    reconcile(type, route, binding, 'CONFIGURATION_ERROR');
    reconcile(type, requested, route ?? binding);
    let model = requested ?? route ?? binding;
    let modelOrigin = requested !== undefined ? 'request' : route !== undefined ? 'route' : 'configuration';
    if (requested !== undefined) check(typeof requested === 'string' && requested.trim(), 'Model must be nonempty text.');
    if (model === undefined) {
        if (deferred) return { state: 'deferred' };
        model = defaultModel;
        modelOrigin = 'default';
    }
    if (model === undefined && permitted(allowModelFallback, env)) {
        model = fallbackModel;
        modelOrigin = 'user-fallback';
        if (model === undefined) {
            model = environmentModel?.();
            modelOrigin = 'environment';
        }
        if (model !== undefined && modelOrigin === 'environment' && !type && implicit === 'jev' && implicitJev) type = implicit;
        if (model === undefined && implicit) {
            type = implicit;
            model = intrinsic(type);
            modelOrigin = 'default';
        }
    }
    if (model === undefined) return { state: 'missing' };
    if (!type) type = inferType(model, operation);
    const resolvedModel = canonical(type, model, ['environment', 'user-fallback', 'configuration', 'default'].includes(modelOrigin) ? 'CONFIGURATION_ERROR' : 'UNSUPPORTED_CAPABILITY');
    return Object.freeze({ state: 'selected', type, api, protocol, operation, model, resolvedModel, modelOrigin, binding, route });
}

export function requireModel(selection) {
    check(selection.state === 'selected', 'Supply a model for this provider.');
    return selection;
}
