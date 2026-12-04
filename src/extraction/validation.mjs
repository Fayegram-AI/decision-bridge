import { requireCondition as check } from '../errors.mjs';
import { cloneJson, freezeJson, isRecord } from '../validation.mjs';
import { serializeRequestBody } from '../transport.mjs';
import { optionsObject } from '../options.mjs';
import { cloudflareBindingBody } from '../providers/cloudflare-preflight.mjs';
import { cloudflareGateway, validateCloudflareLimits } from '../providers/cloudflare-profile.mjs';
import { extractionRequestLimit, validateExtractionMedia } from './cloudflare-media.mjs';
import { validateClairicDispatch, validateExtractionField, isExtractionDate } from './fields.mjs';

const own = (value, key) => Object.hasOwn(value, key);
export const CLOUDFLARE_EXTRACTION_MODELS = Object.freeze(['clairic', 'clairic-flash']);

export function extractionModel(value = 'clairic') {
    const model = CLOUDFLARE_EXTRACTION_MODELS.find(name => value === name || value === '@cf/cloudflare/' + name);
    check(model !== undefined, 'Unsupported extraction model.', 'UNSUPPORTED_CAPABILITY');
    return model;
}

/** Structural validation is independent of route model and transport policy. */
export function validateExtractionStructure(input, { deferMedia = false, allowDocuments = true, ...fieldOptions } = {}) {
    const request = cloneJson(input, 'extraction request');
    check(isRecord(request) && Object.keys(request).every(key =>
        ['model', 'state', 'fields', 'images', 'documents', 'reference_date', 'options'].includes(key)), 'Invalid extraction request fields.');
    check(allowDocuments || !own(request, 'documents'),
        'OpenRouter common extraction does not accept documents; use native extraction assets for supported PDFs.', 'UNSUPPORTED_CAPABILITY');
    check(request.model === undefined || (typeof request.model === 'string' && request.model.trim()), 'model must be nonempty text.');
    check(isRecord(request.fields) && Object.keys(request.fields).length > 0, 'Extraction requires named fields.');
    for (const [name, spec] of Object.entries(request.fields)) {
        check(/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(name), 'Invalid extraction field name.');
        if (fieldOptions.cloudflare) check(name.length <= 64, 'Cloudflare extraction field names must be at most 64 characters.');
        validateExtractionField(spec, fieldOptions);
    }
    check(request.state === undefined || typeof request.state === 'string', 'Extraction state must be text.');
    check(request.images === undefined || Array.isArray(request.images), 'Cloudflare images must be an array.');
    check(request.documents === undefined || Array.isArray(request.documents), 'Cloudflare documents must be an array.');
    check((request.state?.length ?? 0) > 0 || request.images?.length > 0 || request.documents?.length > 0,
        'Provide text, embedded images, or embedded PDF documents.');
    check(request.reference_date === undefined || isExtractionDate(request.reference_date), 'reference_date must be an ISO date.');
    const inference = own(request, 'options') ? request.options : {};
    check(isRecord(inference) && Object.keys(inference).every(key => ['include_quantiles', 'return_state_text', 'rejectIfBusy'].includes(key)) &&
        Object.values(inference).every(value => typeof value === 'boolean'), 'Invalid extraction options.');
    if (!allowDocuments) check(!(request.images ?? []).some(image => isRecord(image) && own(image, 'rotation')),
        'OpenRouter does not support extraction image rotation.', 'UNSUPPORTED_CAPABILITY');
    if (!deferMedia) validateExtractionMedia(request, { allowRotation: true, checkImageHeaders: !request.documents?.length });
    return request;
}

/** Request identity and field validation also apply when reading saved results. */
export function cloudflareExtractionSnapshot(input, model, { replay = false } = {}) {
    const request = validateExtractionStructure(input, { deferMedia: true, numericListInteger: true, cloudflare: true });
    const defaultModel = extractionModel(model);
    const resolved = own(request, 'model') ? extractionModel(request.model) : defaultModel;
    if (replay) validateExtractionMedia(request, { allowRotation: true, checkImageHeaders: true });
    return { ...request, model: resolved };
}

/** Credential-free preflight shares the exact wire budget with actual dispatch. */
export function validateExtractionRequest(input, options = {}) {
    const settings = optionsObject(options, ['model', 'transport', 'gateway', 'maxRequestBytes', 'maxRetries', 'rejectIfBusy'], 'Extraction validation options');
    const request = cloudflareExtractionSnapshot(input, settings.model);
    const inference = request.options ?? {};
    const transport = settings.transport === undefined ? 'rest' : settings.transport;
    check(['rest', 'binding'].includes(transport), 'Unknown Cloudflare transport.', 'CONFIGURATION_ERROR');
    validateClairicDispatch(request, transport);
    const gateway = cloudflareGateway(settings.gateway);
    const rejectIfBusy = inference.rejectIfBusy ?? settings.rejectIfBusy ?? false;
    validateCloudflareLimits({ ...settings, gateway, rejectIfBusy });
    const result = { ...request, ...(rejectIfBusy ? { options: { ...inference, rejectIfBusy } } : {}) };
    serializeRequestBody(transport === 'binding' ? cloudflareBindingBody(result, gateway) : result,
        extractionRequestLimit(settings.maxRequestBytes));
    validateExtractionMedia(result, { enforceLimits: true, allowRotation: true, checkImageHeaders: true });
    return freezeJson(result);
}
