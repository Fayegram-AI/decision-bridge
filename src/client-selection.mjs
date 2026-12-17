// Private associations keep selection provenance off the wire and off shared clients.
import { requireCondition as check } from './errors.mjs';
import { isRecord, cloneJson, freezeJson } from './validation.mjs';
import { MAX_JSON_NODES } from './json-limits.mjs';
import { optionsObject } from './options.mjs';
import { POLICY_FIELDS, canonical, intrinsic, policyFields, requireModel, selectModel, verifyReportedOwner } from './model-selection.mjs';

const clients = new WeakMap();
const requests = new WeakMap();

export function registerClient(client, type, options) {
    const { model, api, protocol } = options;
    if (model !== undefined) canonical(type, model, 'CONFIGURATION_ERROR');
    clients.set(client, Object.freeze({ type, api, protocol, binding: model, defaultModel: intrinsic(type), ...policyFields(options) }));
}

export function clientProfile(client) {
    const owned = clients.get(client);
    if (owned) return owned;
    let settings;
    try {
        settings = { defaultModel: client.defaultModel, fallbackModel: client.fallbackModel,
            allowModelFallback: client.allowModelFallback };
    } catch { check(false, 'Cannot read provider model settings.', 'CONFIGURATION_ERROR'); }
    return { type: 'custom', defaultModel: settings.defaultModel, ...policyFields(settings) };
}

export function capabilityModel(client) {
    return selectModel(clientProfile(client)).resolvedModel;
}

export function requestId(input) {
    const descriptor = Object.getOwnPropertyDescriptor(input ?? {}, 'model');
    if (!descriptor) return;
    check(descriptor.enumerable && 'value' in descriptor && typeof descriptor.value === 'string' && descriptor.value.trim(),
        'model must be nonempty text when provided.');
    return descriptor.value;
}

// A public validation snapshot carries the authority of its creator only.
export function forConsumer(input, client, scope) {
    const note = requests.get(input);
    if (!note || note.selection.modelOrigin === 'request' ||
        note.client === client && (!note.scope || note.scope === scope)) return input;
    const { model, ...original } = input;
    return original;
}

export function remember(client, request, selection, scope) {
    if (request && typeof request === 'object') requests.set(request, { client, selection, scope });
    return request;
}

export function markedRequest(client, input, selection) {
    check(isRecord(input), 'A request object is required.');
    const request = cloneJson(input, 'request', 'VALIDATION_ERROR', MAX_JSON_NODES);
    Object.defineProperty(request, 'model', { value: selection.model, enumerable: true });
    return remember(client, freezeJson(request), selection);
}

export function originalModel(client, request) {
    const note = requests.get(request);
    return note?.client === client ? note.selection.model : requestId(request);
}

export function selectionFor(client, input, overrides = {}) {
    input = forConsumer(input, client, overrides.scope);
    const previous = requests.get(input);
    const profile = clientProfile(client);
    const requested = requestId(input);
    if (previous?.client === client && requested !== undefined &&
        previous.selection.resolvedModel === canonical(profile.type, requested)) return previous.selection;
    return requireModel(selectModel({ ...profile, operation: client.kind === 'extraction' ? 'extraction' : 'decision',
        ...overrides, requested }));
}

export function admitted(client, input, overrides) {
    const selection = selectionFor(client, input, overrides);
    return { request: markedRequest(client, input, selection), selection };
}

export function modelMeta({ model, resolvedModel, modelOrigin }, reportedModel) {
    return { requestedModel: model, resolvedModel, modelOrigin, modelSource: reportedModel === undefined ? 'requested' : 'reported',
        ...(reportedModel === undefined ? {} : { reportedModel }) };
}

// Strip Core selection policy before forwarding transport options.
export function clientOptions(client, type, options, keys, label) {
    const supplied = Object.assign(Object.create(null), optionsObject(options, [...keys, ...POLICY_FIELDS], label));
    registerClient(client, type, supplied);
    const { fallbackModel, allowModelFallback, ...settings } = supplied;
    return Object.assign(Object.create(null), settings);
}

export function selectedResult(result, selection) {
    const envelope = result.decision ?? result.extraction;
    const reported = envelope ? envelope.model : result.meta?.modelSource === 'reported' ? result.model : result.meta?.geminiDecisions?.reportedModel;
    verifyReportedOwner(selection.type, reported);
    return freezeJson({ ...result, meta: { ...result.meta, ...modelMeta(selection, reported),
        ...(result.meta?.modelSource === 'requested' ? { modelSource: 'requested' } : {}) } });
}

export async function executeModel(client, input, options, execute) {
    const { request, selection } = admitted(client, input);
    const normalized = ['jev', 'anthropic', 'openai-compatible', 'openrouter'].includes(selection.type)
        ? { ...request, model: selection.resolvedModel } : request;
    return selectedResult(await execute.call(client, normalized, options), selection);
}
