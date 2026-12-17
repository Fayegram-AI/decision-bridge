import { inferType, reconcile, canonical, permitted } from '../model-selection.mjs';
import { originalModel, admitted, forConsumer, remember, executeModel, clientOptions, clientProfile, requestId } from '../client-selection.mjs';
import { optionsObject, TRANSPORT_FIELDS } from '../options.mjs';
import { DecisionError, requireCondition as check, withResponseMeta } from '../errors.mjs';
import { deadline } from '../async.mjs';
import { cloneJson, freezeJson } from '../validation.mjs';
import { CloudflareTransport } from '../providers/cloudflare-transport.mjs';
import { cloudflareGateway, validateCloudflareLimits } from '../providers/cloudflare-profile.mjs';
import { unwrapCloudflareResponse } from '../providers/cloudflare-validation.mjs';
import { validateExtractionRequest, cloudflareExtractionSnapshot, extractionModel, CLOUDFLARE_EXTRACTION_MODELS } from './validation.mjs';
import { validateExtractionResponse } from './response.mjs';
import { extractionRequestLimit } from './cloudflare-media.mjs';
import { evaluateBatch } from '../batch.mjs';
import { extractionResult } from './result.mjs';
import { OpenRouterExtractionProvider } from './openrouter.mjs';

export { validateExtractionRequest } from './validation.mjs';
export { OpenRouterExtractionProvider };

export function createExtractionProvider(input) {
    const options = optionsObject(input, ['type', 'apiKey', 'model', 'allowModelFallback', 'fallbackModel', 'baseURL', 'protocol', 'providerPreferences',
        'transport', 'accountId', 'ai', 'rejectIfBusy', 'gateway', ...TRANSPORT_FIELDS], 'Extraction provider config');
    const { type: stated, ...settings } = Object.assign(Object.create(null), options);
    const type = stated === undefined ? inferType(Object.getOwnPropertyDescriptor(settings, 'model')?.value, 'extraction') : stated;
    check(['cloudflare-extraction', 'openrouter-extraction'].includes(type), 'Unknown extraction provider.', 'CONFIGURATION_ERROR');
    return type === 'openrouter-extraction' ? new OpenRouterExtractionProvider(settings) : new CloudflareExtractionProvider(settings);
}

/** Typed extraction remains independent of the decision bridge's answer contract. */
export class CloudflareExtractionProvider {
    name = 'cloudflare-extraction';
    kind = 'extraction';
    #settings;
    #transport;
    #timeoutMs;

    constructor(options = {}) {
        const supplied = clientOptions(this, this.name, options, ['transport', 'accountId', 'apiKey', 'baseURL', 'ai', 'model',
            'rejectIfBusy', 'gateway', ...TRANSPORT_FIELDS], 'Cloudflare extraction options');
        const transport = supplied.transport === undefined ? 'rest' : supplied.transport;
        check(['rest', 'binding'].includes(transport), 'Unknown Cloudflare transport.', 'CONFIGURATION_ERROR');
        check(transport !== 'binding' || ['accountId', 'apiKey', 'baseURL', 'fetchImpl'].every(key => supplied[key] === undefined),
            'Binding transport does not accept REST credentials or HTTP options.', 'CONFIGURATION_ERROR');
        check(transport !== 'rest' || supplied.ai === undefined, 'REST transport does not accept an ai binding.', 'CONFIGURATION_ERROR');
        this.defaultModel = extractionModel(supplied.model);
        this.#timeoutMs = supplied.timeoutMs ?? 30000;
        const gateway = cloudflareGateway(supplied.gateway);
        this.#settings = { model: this.defaultModel, transport, gateway, ...validateCloudflareLimits({ ...supplied, gateway }) };
        this.#transport = new CloudflareTransport({ ...supplied, ...this.#settings }, {
            models: CLOUDFLARE_EXTRACTION_MODELS, requestLimit: (_model, ceiling) => extractionRequestLimit(ceiling),
        });
    }

    validate(input) {
        const { request, selection } = admitted(this, input);
        return remember(this, validateExtractionRequest(request, { ...this.#settings, model: selection.model }), selection);
    }

    validateResult(result, input) {
        input = forConsumer(input, this);
        const snapshot = cloneJson(input, 'extraction request');
        const request = cloudflareExtractionSnapshot(snapshot, this.#settings.model, { replay: true });
        return extractionResult(result, request, { provider: this.name,
            requestedModel: originalModel(this, input) ?? clientProfile(this).binding ?? this.#settings.model,
            // Older clients saved the short constructor ID when the request omitted a selector.
            legacyRequestedModel: snapshot.model ?? this.#settings.model, validateResponse: validateExtractionResponse });
    }

    extract(input, options = {}) {
        return executeModel(this, input, options, this.#extract);
    }

    async #extract(input, options) {
        const { signal } = optionsObject(options, ['signal'], 'Extraction call options');
        const budget = deadline(this.#timeoutMs, signal);
        try {
            budget.throwIfAborted();
            const snapshot = cloneJson(input, 'extraction request');
            const request = this.validate(snapshot);
            const requestedModel = snapshot.model ?? this.#settings.model;
            budget.throwIfAborted();
            const { data, meta } = await this.#transport.request(request, { signal: budget.signal });
            const extraction = withResponseMeta(meta, () => validateExtractionResponse(
                unwrapCloudflareResponse(data, this.#settings.transport, meta), request));
            budget.throwIfAborted();
            return freezeJson({ extraction, meta: { ...meta, provider: 'cloudflare-extraction',
                requestedModel, resolvedModel: request.model } });
        } catch (error) {
            const details = error instanceof DecisionError ? error.toJSON() : {};
            if (signal?.aborted) throw new DecisionError('Extraction cancelled.', { ...details, code: 'ABORTED', source: 'client' });
            if (budget.timedOut) throw new DecisionError('Extraction deadline exceeded.', { ...details, code: 'TIMEOUT', source: 'client' });
            throw error;
        } finally { budget.close(); }
    }
}

/** Reuse the existing ordered, preflighted, caller-controlled batch implementation. */
export function extractBatch(provider, inputs, options = {}) {
    check(provider && typeof provider.validate === 'function' && typeof provider.extract === 'function',
        'An extraction provider is required.', 'CONFIGURATION_ERROR');
    return evaluateBatch({
        validate(input) {
            // Preflight resolves the wire model, but dispatch must retain the caller's
            // selection for diagnostics. Snapshot before validation and async work.
            input = forConsumer(input, provider);
            const profile = clientProfile(provider);
            const custom = profile.type === 'custom';
            if (custom && requestId(input) !== undefined) canonical('custom', requestId(input), 'CONFIGURATION_ERROR');
            if (custom && requestId(input) === undefined && profile.defaultModel === undefined &&
                profile.fallbackModel === undefined && permitted(profile.allowModelFallback)) {
                const snapshot = freezeJson(cloneJson(input, 'extraction request'));
                provider.validate(snapshot);
                return snapshot;
            }
            const { request, selection } = admitted(provider, input);
            const copy = custom ? cloneJson(request) : request;
            const validated = provider.validate(copy);
            check(requestId(copy) === selection.model, 'Extraction validation changed the selected model.');
            const id = requestId(validated);
            check(id !== undefined, 'Extraction validation must return the selected model.');
            reconcile(profile.type, selection.model, id);
            return remember(provider, freezeJson({ ...validated, model: selection.model }), selection);
        },
        evaluate: (input, call) => provider.extract(input, call),
    }, inputs, options);
}
