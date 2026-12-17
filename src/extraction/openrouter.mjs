// OpenRouter Extractions keeps native optional fields and explicit model IDs.
import { executeModel, registerClient, clientProfile, requestId, admitted, forConsumer, remember } from '../client-selection.mjs';
import { requireCondition as check, withResponseMeta } from '../errors.mjs';
import { freezeJson, isRecord } from '../validation.mjs';
import { serializeRequestBody } from '../transport.mjs';
import { embeddedDataUrl } from '../embedded.mjs';
import { checkRefusals, openRouterSettings, openRouterTransport, openRouterRequest, openRouterResponse, openRouterMeta, openRouterModels } from '../providers/openrouter-shared.mjs';
import { validateOpenRouterAssets } from '../providers/openrouter-assets.mjs';
import { supportedField, validateField, validateReferenceDate, extractionWire, validateValues } from '../providers/openrouter-values.mjs';
import { validateExtractionStructure } from './validation.mjs';
import { extractionResult } from './result.mjs';

export function prepareOpenRouterExtraction(input, settings = {}) {
    const request = openRouterRequest(input, settings, ['state', 'fields', 'assets', 'reference_date']);
    check((request.state === undefined || typeof request.state === 'string') &&
        ((request.state?.length ?? 0) > 0 || isRecord(request.assets) && Object.keys(request.assets).length > 0),
        'Extraction requires state text or assets.');
    check(isRecord(request.fields) && Object.keys(request.fields).length > 0, 'Extraction requires named fields.');
    for (const [name, spec] of Object.entries(request.fields)) validateField(name, spec);
    validateReferenceDate(request);
    if (!settings.replay) serializeRequestBody(extractionWire(request, settings.protocol), settings.maxRequestBytes);
    validateOpenRouterAssets(request, { extraction: true });
    return freezeJson(request);
}

/** Keep the reusable common snapshot separate from its provider-specific wire form. */
function prepareCommonExtraction(input, settings) {
    const request = validateExtractionStructure(input, { allowZeroThreshold: true, numericListInteger: true, allowDocuments: false });
    check(request.options === undefined || Object.keys(request.options).length === 0,
        'Cloudflare extraction options are not portable; configure OpenRouter providerPreferences.options explicitly.', 'UNSUPPORTED_CAPABILITY');
    check(Object.values(request.fields).every(supportedField), 'OpenRouter does not support this extraction field.', 'UNSUPPORTED_CAPABILITY');
    const assets = {};
    const occupied = JSON.stringify(request);
    const refs = (request.images ?? []).map((image, index) => {
        const data = typeof image === 'string' ? embeddedDataUrl(image, 'image')
            : { format: image.content_type, payload: image.base64 };
        check(['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(data.format), 'OpenRouter extraction assets require PNG/JPEG/WebP.');
        let reference = `__decision_bridge_image_${index}__`;
        while (occupied.includes(reference) || Object.hasOwn(assets, reference)) reference += '_';
        assets[reference] = { type: 'image', format: data.format === 'image/jpeg' ? 'jpg' : data.format.slice(6), data_base64: data.payload };
        return reference;
    });
    const native = prepareOpenRouterExtraction({ ...(request.model === undefined ? {} : { model: request.model }),
        ...(request.state ? { state: [request.state, ...refs].join('\n') } : {}), fields: request.fields,
        ...(request.reference_date === undefined ? {} : { reference_date: request.reference_date }),
        ...(refs.length ? { assets } : {}),
    }, settings);
    return { request: freezeJson({ ...request, model: native.model }), native };
}

export function prepareCommonOpenRouterExtraction(input, settings = {}) {
    return prepareCommonExtraction(input, settings).native;
}

function response(input, request, v1 = false) {
    const data = openRouterResponse(input);
    check(Object.keys(data.answers).length === Object.keys(request.fields).length, 'Extraction answer count mismatch.', 'INVALID_RESPONSE');
    if (v1) checkRefusals(data.answers, request.fields);
    return validateValues(data, request.fields, v1);
}

export class OpenRouterExtractionProvider {
    name = 'openrouter-extraction';
    kind = 'extraction';
    #settings;
    #transport;
    constructor(options = {}) {
        this.#settings = openRouterSettings(options, { extraction: true });
        registerClient(this, this.name, this.#settings);
        this.defaultModel = this.#settings.model;
        this.#transport = openRouterTransport(this.#settings, this);
    }
    listModels(options = {}) { return openRouterModels(this.#transport, 'extractions', options); }
    validate(input) {
        const { request, selection } = admitted(this, input);
        return remember(this, prepareCommonExtraction(request, this.#settings).request, selection);
    }
    validateResult(result, input) {
        input = forConsumer(input, this);
        const profile = clientProfile(this);
        const model = requestId(input) ?? profile.binding ?? profile.fallbackModel;
        const request = prepareCommonExtraction(input, { ...this.#settings, model, replay: true }).request;
        return extractionResult(result, request, { provider: this.name, requestedModel: request.model, validateResponse: response });
    }
    extract(input, options = {}) {
        return executeModel(this, input, options, this.#extract);
    }

    async #extract(input, options) {
        return this.#perform(prepareCommonOpenRouterExtraction(input, this.#settings), options);
    }
    createExtraction(input, options = {}) {
        return executeModel(this, input, options, this.#createExtraction);
    }

    async #createExtraction(input, options) {
        return this.#perform(prepareOpenRouterExtraction(input, this.#settings), options);
    }
    async #perform(request, options) {
        const { protocol } = this.#settings;
        const path = protocol === 'v1' ? '/api/v1/decisions' : '/api/alpha/extractions';
        const { data, meta } = await this.#transport.request('POST', path, extractionWire(request, protocol), options);
        const extraction = withResponseMeta(meta, () => response(data, request, protocol === 'v1'));
        return freezeJson({ extraction, meta: { ...openRouterMeta(extraction, meta, request.model), provider: this.name } });
    }
}
