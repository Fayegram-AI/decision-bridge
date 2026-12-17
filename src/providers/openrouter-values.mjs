// Value questions and legacy fields share a single criteria and answer contract.
import { requireCondition as check } from '../errors.mjs';
import { isRecord } from '../validation.mjs';
import { validateExtractionField } from '../extraction/fields.mjs';
import { validateExtractionResponse } from '../extraction/response.mjs';
import { valueTypes } from './openrouter-profile.mjs';

const common = ['type', 'instructions', 'null_threshold'];
const predictive = ['min', 'max', 'step', 'scale', 'unit'];
const keys = { text: ['unit'], date: ['unit'], datetime: ['unit'], time: ['unit'], number: ['unit', 'integer', 'decimals'],
    duration: ['unit', 'integer', 'decimals'], list: ['items', 'unit', 'integer', 'decimals'], estimate: predictive,
    forecast: [...predictive, 'horizon', 'interval'] };

export function supportedField(spec) {
    return isRecord(spec) && typeof spec.type === 'string' && Object.hasOwn(keys, spec.type) &&
        Object.keys(spec).every(key => common.includes(key) || keys[spec.type].includes(key)) &&
        (spec.type !== 'list' || typeof spec.items === 'string');
}

export function validateField(name, spec) {
    check(name.trim() && supportedField(spec), 'Invalid extraction field.');
    validateExtractionField(spec, { allowZeroThreshold: true, numericListInteger: true });
    check(spec.decimals === undefined || spec.decimals <= 6, 'OpenRouter decimals must be between 0 and 6.');
    if (spec.type === 'forecast') check(spec.horizon !== undefined && spec.horizon <= 64 && spec.interval !== undefined,
        'OpenRouter forecast requires a horizon from 1 to 64 and an interval.');
}

export function validateReferenceDate(request) {
    check(request.reference_date === undefined || typeof request.reference_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(request.reference_date),
        'reference_date must be an ISO date.');
}

function valueQuestion({ type, items, instructions, ...criteria }) {
    return { type: type === 'list' ? 'multi_extract_' + items : 'extract_' + type,
        ...(instructions === undefined ? {} : { instructions }),
        ...(Object.keys(criteria).length ? { criteria } : {}) };
}

export function valueField(name, question) {
    const { type, instructions, criteria = {} } = question;
    check(valueTypes.includes(type) && isRecord(criteria) &&
        Object.keys(question).every(key => ['type', 'instructions', 'criteria'].includes(key)) &&
        !['items', 'type', 'instructions'].some(key => Object.hasOwn(criteria, key)), 'Invalid value question.');
    const spec = { ...criteria, ...(instructions === undefined ? {} : { instructions }),
        ...(type.startsWith('multi_') ? { type: 'list', items: type.slice('multi_extract_'.length) } : { type: type.slice('extract_'.length) }) };
    validateField(name, spec);
    return spec;
}

export function extractionWire({ fields, ...rest }, protocol) {
    if (protocol !== 'v1') return { ...rest, fields };
    return { ...rest, questions: Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, valueQuestion(field)])) };
}

// Decode only the selected family. Unified callers keep the original answer objects.
export function validateValues(data, fields, v1 = false) {
    const answers = Object.fromEntries(Object.entries(fields).map(([name, spec]) => {
        const answer = data.answers[name];
        check(Object.hasOwn(data.answers, name) && isRecord(answer) &&
            answer.type === (v1 ? valueQuestion(spec).type : spec.type), 'Invalid extraction answer type.', 'INVALID_RESPONSE');
        if (spec.type === 'forecast') validateForecast(answer);
        return [name, { ...answer, type: spec.type }];
    }));
    return validateExtractionResponse({ ...data, answers }, { fields }, { openRouter: true });
}

/** OpenRouter specifies predictive arrays explicitly; preserve unknown extension fields. */
function validateForecast(answer) {
    const valid = (condition, message) => check(condition, message, 'INVALID_RESPONSE');
    const scalar = value => typeof value === 'number' || typeof value === 'string';
    const values = value => Array.isArray(value) && value.every(scalar);
    valid(answer.value === null || values(answer.value), 'Invalid OpenRouter forecast value.');
    for (const key of ['guess', 'mean', 'median', 'p10', 'p90']) if (Object.hasOwn(answer, key)) {
        valid(values(answer[key]), 'Invalid OpenRouter forecast array.');
    }
    if (Object.hasOwn(answer, 'steps')) {
        valid(Array.isArray(answer.steps), 'Invalid OpenRouter forecast steps.');
        for (const step of answer.steps) {
            valid(isRecord(step) && Object.hasOwn(step, 'value') && (step.value === null || scalar(step.value)),
                'Invalid OpenRouter forecast step.');
            for (const key of ['mean', 'median', 'p10', 'p90']) if (Object.hasOwn(step, key)) {
                valid(scalar(step[key]), 'Invalid OpenRouter forecast statistic.');
            }
            if (Object.hasOwn(step, 'quantiles')) valid(values(step.quantiles), 'Invalid OpenRouter forecast quantiles.');
            for (const key of ['p_below', 'p_above']) if (Object.hasOwn(step, key)) {
                valid(typeof step[key] === 'number' && step[key] >= 0 && step[key] <= 1, 'Invalid OpenRouter forecast probability.');
            }
        }
    }
}
