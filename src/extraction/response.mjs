import { verifyCloudflareModel } from '../providers/cloudflare-profile.mjs';
import { requireCondition as check } from '../errors.mjs';
import { cloneJson, equalJson, freezeJson, isRecord } from '../validation.mjs';

const own = (value, key) => Object.hasOwn(value, key);
const probability = value => typeof value === 'number' && value >= 0 && value <= 1;
const span = item => Array.isArray(item) && item.length === 2 &&
    item.every(n => Number.isSafeInteger(n) && n >= 0) && item[1] >= item[0];
const nullableSpan = item => item === null || span(item);

/** Validate the native answer shape. Generation constraints are applied by Workers AI. */
function matchesValue(value, spec) {
    if (value === null) return true;
    switch (spec.type) {
        case 'object':
            return isRecord(value) && Object.entries(spec.properties).every(([key, child]) =>
                own(value, key) && matchesValue(value[key], child));
        case 'list':
            if (!Array.isArray(value)) return false;
            if (isRecord(spec.items)) return value.every(row => isRecord(row) && matchesValue(row, spec.items));
            return value.every(item => typeof item === (spec.items === 'number' ? 'number' : 'string'));
        case 'enum': return spec.enum.some(choice => equalJson(choice, value));
        case 'boolean': return typeof value === 'boolean';
        case 'compute': case 'number': case 'duration': return typeof value === 'number';
        case 'estimate': return typeof value === typeof spec.min;
        case 'forecast': return true;
        default: return typeof value === 'string';
    }
}

function validateCloudflareMetadata(answer, invalid) {
    for (const key of ['valid', 'complete', 'null_recovered']) if (own(answer, key)) {
        invalid(typeof answer[key] === 'boolean', 'Invalid extraction status.');
    }
    for (const key of ['tokens', 'retry_input_tokens']) if (own(answer, key)) {
        invalid(Number.isSafeInteger(answer[key]) && answer[key] >= 0, 'Invalid extraction token count.');
    }
    for (const key of ['decoder', 'raw', 'grounding_method', 'normalization_method', 'failure_reason',
        'p_null_method', 'confidence_method', 'span_method', 'source', 'unit']) if (own(answer, key)) {
        invalid(typeof answer[key] === 'string', 'Invalid extraction metadata.');
    }
    if (own(answer, 'printed_value')) invalid(answer.printed_value === null || typeof answer.printed_value === 'string', 'Invalid printed value.');
    if (own(answer, 'log_probability')) invalid(Number.isFinite(answer.log_probability), 'Invalid log probability.');
    for (const key of ['confidences', 'p_nulls']) if (own(answer, key)) {
        invalid(Array.isArray(answer[key]) && answer[key].every(probability), 'Invalid extraction probabilities.');
    }
    if (own(answer, 'property_spans')) invalid(Array.isArray(answer.property_spans) &&
        answer.property_spans.every(row => isRecord(row) && Object.values(row).every(nullableSpan)), 'Invalid extraction property spans.');
}

/** Validate established fields without guessing predictive structures or span units. */
export function validateExtractionResponse(input, request, { openRouter = false } = {}) {
    const data = cloneJson(input, 'extraction response', 'INVALID_RESPONSE');
    const invalid = (condition, message) => check(condition, message, 'INVALID_RESPONSE');
    invalid(isRecord(data) && typeof data.model === 'string' && data.model.trim() && isRecord(data.answers) &&
        (typeof data.truncated === 'boolean' || openRouter && data.truncated === undefined) && isRecord(data.usage), 'Invalid extraction response.');
    if (!openRouter) verifyCloudflareModel(request.model, data.model);
    invalid(Object.keys(data.answers).length === Object.keys(request.fields).length, 'Extraction answer count mismatch.');
    invalid(data.state_text === undefined || typeof data.state_text === 'string' || openRouter && data.state_text === null, 'Invalid returned state text.');
    for (const key of ['input_tokens', 'output_tokens', 'state_tokens', 'image_tokens', 'schema_tokens', 'passes']) {
        if (['input_tokens', 'output_tokens'].includes(key) || own(data.usage, key)) {
            invalid(Number.isSafeInteger(data.usage[key]) && data.usage[key] >= 0, 'Invalid extraction usage.');
        }
    }
    for (const [name, spec] of Object.entries(request.fields)) {
        invalid(own(data.answers, name), 'Missing extraction answer.');
        const answer = data.answers[name];
        invalid(isRecord(answer) && answer.type === spec.type && own(answer, 'value'), 'Extraction answer type mismatch.');
        const value = answer.value;
        invalid(matchesValue(value, spec), 'Invalid extraction value.');
        if (!openRouter) validateCloudflareMetadata(answer, invalid);
        for (const key of ['confidence', 'p_null', 'p_below', 'p_above']) if (own(answer, key)) {
            invalid(probability(answer[key]), 'Invalid extraction probability.');
        }
        if (own(answer, 'span')) invalid((!openRouter && answer.span === null) || span(answer.span), 'Invalid extraction span.');
        if (own(answer, 'spans')) invalid(Array.isArray(answer.spans) && answer.spans.every(nullableSpan), 'Invalid extraction spans.');
        for (const key of ['quantiles', 'steps']) if (own(answer, key)) invalid(Array.isArray(answer[key]), 'Invalid predictive array.');
    }
    return freezeJson(data);
}
