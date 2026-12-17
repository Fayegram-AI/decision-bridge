// Shared saved-envelope checks bind protocol validation to the configured provider.
import { requireCondition as check } from '../errors.mjs';
import { verifyReportedOwner } from '../model-selection.mjs';
import { cloneJson, freezeJson, isRecord } from '../validation.mjs';

export function extractionResult(input, request, { provider, requestedModel, legacyRequestedModel, validateResponse }) {
    const valid = (condition, message) => check(condition, message, 'INVALID_RESPONSE');
    valid(isRecord(input), 'Invalid extraction result envelope.');
    const descriptors = Object.getOwnPropertyDescriptors(input);
    const body = Object.hasOwn(descriptors, 'extraction') && descriptors.extraction;
    valid(body?.enumerable && Object.hasOwn(body, 'value'), 'Invalid extraction result envelope.');
    // The native response has its own JSON budget, as it does during live extraction.
    // Keep its position in the envelope and validate other descriptors without invoking accessors.
    descriptors.extraction = { value: null, enumerable: true };
    const saved = cloneJson(Object.create(null, descriptors), 'extraction result', 'INVALID_RESPONSE');
    valid(isRecord(saved.meta), 'Invalid extraction result envelope.');
    const meta = saved.meta;
    valid(meta.provider === provider && meta.resolvedModel === request.model && (meta.requestedModel === requestedModel ||
        meta.modelOrigin === undefined && legacyRequestedModel !== undefined && meta.requestedModel === legacyRequestedModel ||
        provider === 'openrouter-extraction' && typeof meta.requestedModel === 'string' && meta.requestedModel.trim() === requestedModel),
        'Extraction result provenance does not match the request.');
    valid(Number.isSafeInteger(meta.attempts) && meta.attempts >= 1 && typeof meta.durationMs === 'number' && meta.durationMs >= 0,
        'Invalid extraction transport metadata.');
    for (const key of ['requestId', 'gatewayLogId', 'responseId', 'upstreamProvider']) valid(meta[key] === undefined || typeof meta[key] === 'string',
        'Invalid extraction transport identity.');
    valid(meta.modelOrigin === undefined ||
        ['request', 'configuration', 'route', 'default', 'user-fallback', 'environment'].includes(meta.modelOrigin),
        'Invalid extraction model origin.');
    saved.extraction = validateResponse(body.value, request);
    verifyReportedOwner(provider, saved.extraction.model);
    // Both extraction protocols require the service's model on the response.
    valid((meta.modelSource === undefined || meta.modelSource === 'reported') &&
        (meta.reportedModel === undefined || meta.reportedModel === saved.extraction.model),
        'Extraction metadata contradicts the reported model.');
    return freezeJson(saved);
}

export function extractionProviderContract(provider) {
    check(provider && provider.kind === 'extraction' && typeof provider.name === 'string' && provider.name.trim() &&
        ['validate', 'extract', 'validateResult'].every(key => typeof provider[key] === 'function'),
    'An extraction provider with request and result validation is required.', 'CONFIGURATION_ERROR');
    return provider;
}
