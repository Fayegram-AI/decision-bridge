// Request grammar shared by extraction admission and provider-specific preflight.
import { requireCondition as check } from '../errors.mjs';
import { isRecord } from '../validation.mjs';

const numeric = ['integer', 'decimals', 'unit'];
const predictive = ['min', 'max', 'step', 'scale', 'unit'];
const options = {
    text: ['knowledge', 'minLength', 'maxLength', 'pattern', 'enum'],
    number: [...numeric, 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'enum', 'knowledge', 'source_only'],
    compute: [...numeric, 'null_threshold'],
    date: ['source_only', 'null_threshold'],
    time: ['source_only', 'null_threshold'],
    datetime: ['source_only', 'null_threshold'],
    duration: [...numeric, 'null_threshold'],
    boolean: [],
    enum: ['enum'],
    object: ['properties'],
    list: [...numeric, 'items', 'max_items', 'knowledge', 'source_only', 'enum'],
    estimate: predictive,
    forecast: [...predictive, 'horizon', 'interval'],
};
export const EXTRACTION_FIELD_TYPES = Object.freeze(Object.keys(options));
export const isExtractionDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const nonnegativeInteger = value => Number.isSafeInteger(value) && value >= 0;
const propertyTypes = ['text', 'number', 'boolean', 'enum'];

/** Use UTC and round-trip the day so dates such as February 31 cannot roll into March. */
function calendarIndex(value, step) {
    const date = new Date(value + 'T00:00:00Z');
    check(Number.isFinite(date.getTime()) && date.getUTCFullYear() > 0 &&
        date.toISOString().slice(0, 10) === value, 'Clairic requires a valid ISO calendar date.');
    if (step === 'year') return date.getUTCFullYear();
    if (step === 'month') return date.getUTCFullYear() * 12 + date.getUTCMonth();
    return date.getTime() / 86400000;
}

function validateClairicGrid({ min, max, step }) {
    if (typeof min === 'string') {
        const range = calendarIndex(max, step) - calendarIndex(min, step);
        const days = typeof step === 'number' ? step : 1;
        check(Number.isInteger(days) && days >= 1 && days <= range, 'Invalid Clairic calendar range or step.');
    } else {
        check(min < max, 'Clairic predictions require distinct, increasing bounds.');
        if (step !== undefined) {
            const intervals = (max - min) / step;
            check(typeof step === 'number' && intervals >= 1 && intervals <= 1_000_000, 'Invalid Clairic numeric grid step.');
        }
    }
}

function validateClairicConstraints(field) {
    check(!field.integer || !field.decimals, 'Clairic integer fields require zero decimals.');
    if (field.minLength !== undefined && field.maxLength !== undefined) {
        check(field.minLength <= field.maxLength, 'Clairic text length bounds are contradictory.');
    }
    if (field.type === 'number') {
        const lower = Math.max(field.minimum ?? -Infinity, field.exclusiveMinimum ?? -Infinity);
        const upper = Math.min(field.maximum ?? Infinity, field.exclusiveMaximum ?? Infinity);
        check(lower < upper || lower === upper && lower !== field.exclusiveMinimum && upper !== field.exclusiveMaximum,
            'Clairic number bounds are contradictory.');
    }
}

/** Hosted model rules apply at dispatch, independently of saved requests and other providers. */
export function validateClairicDispatch({ fields, reference_date }, transport) {
    if (reference_date !== undefined) calendarIndex(reference_date);
    for (const [name, field] of Object.entries(fields)) {
        // The REST input schema handles top-level enum choices differently from nested properties.
        if (transport === 'rest' && field.enum) {
            check(field.enum.every(choice => choice === null || ['number', 'string'].includes(typeof choice)),
                'Clairic REST accepts strings, numbers or null in top-level enum choices.', 'UNSUPPORTED_CAPABILITY');
        }
        validateClairicConstraints(field);
        const properties = field.properties ?? field.items?.properties;
        if (properties) Object.values(properties).forEach(validateClairicConstraints);
        if (field.type === 'estimate' || field.type === 'forecast') validateClairicGrid(field);
        if (field.type === 'forecast') {
            check(field.horizon !== undefined, 'Clairic forecasts require a horizon.');
            for (let step = 1; step <= field.horizon; step++) {
                check(!Object.hasOwn(fields, name + '.' + step), 'Clairic forecast step collides with another field.');
            }
        }
    }
}

function validateProperties(properties, settings) {
    check(isRecord(properties) && Object.keys(properties).length > 0, 'Object fields require named properties.');
    for (const [name, child] of Object.entries(properties)) {
        check(/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(name), 'Invalid extraction property name.');
        check(isRecord(child) && propertyTypes.includes(child.type), 'Object properties require text, number, boolean or enum.');
        check(child.source_only !== true, 'source_only is unavailable on object properties.');
        validateExtractionField(child, { ...settings, cloudflare: true });
    }
}

export function validateExtractionField(spec, settings = {}) {
    const { allowZeroThreshold = false, numericListInteger = false, cloudflare = false } = settings;
    check(isRecord(spec) && typeof spec.type === 'string' && Object.hasOwn(options, spec.type), 'Invalid extraction field.');
    const allowed = options[spec.type];
    check(Object.keys(spec).every(key => ['type', 'instructions', 'nullable'].includes(key) || allowed.includes(key) ||
        !cloudflare && ['unit', 'null_threshold'].includes(key)), 'Invalid option for extraction field type.');
    for (const key of ['instructions', 'unit', 'pattern']) check(spec[key] === undefined || typeof spec[key] === 'string', `${key} must be text.`);
    for (const key of ['nullable', 'knowledge', 'source_only', 'integer']) {
        check(spec[key] === undefined || typeof spec[key] === 'boolean', `${key} must be boolean.`);
    }
    check(spec.nullable !== false || ['text', 'number', 'boolean', 'enum', 'object'].includes(spec.type), 'Invalid nullable option.');
    check(!spec.source_only || !spec.knowledge && spec.null_threshold === undefined, 'source_only conflicts with knowledge or null_threshold.');
    check(spec.enum === undefined || Array.isArray(spec.enum) && spec.enum.length > 0, 'enum must be a nonempty array.');
    if (spec.type === 'enum') check(spec.enum !== undefined, 'Enum fields require allowed values.');
    for (const key of ['minLength', 'maxLength', 'max_items']) {
        check(spec[key] === undefined || nonnegativeInteger(spec[key]), `${key} must be a nonnegative integer.`);
    }
    for (const key of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum']) {
        check(spec[key] === undefined || Number.isFinite(spec[key]), `${key} must be a finite number.`);
    }
    check(spec.decimals === undefined || nonnegativeInteger(spec.decimals) && (!cloudflare || spec.decimals <= 6), 'Invalid decimals option.');
    if (spec.type === 'duration' && spec.unit !== undefined) check(['seconds', 'minutes', 'hours', 'days', 'weeks', 'months', 'years'].includes(spec.unit), 'Invalid duration unit.');
    if (spec.type === 'object') validateProperties(spec.properties, settings);
    if (spec.type === 'list') {
        if (isRecord(spec.items)) {
            check(spec.items.type === 'object', 'Structured list items must be objects.');
            validateExtractionField(spec.items, { ...settings, cloudflare: true });
            check([...numeric, 'knowledge', 'enum', 'source_only'].every(key => spec[key] === undefined),
                'Set row-specific options on the object properties.');
        } else {
            check(['text', 'number', 'date'].includes(spec.items), 'Lists require an item type.');
            check(spec.integer === undefined || numericListInteger && spec.items === 'number', 'Invalid integer option.');
            check(spec.decimals === undefined || spec.items === 'number', 'Invalid decimals option.');
            check(spec.knowledge === undefined || spec.items !== 'date', 'knowledge requires text or number list items.');
            check(spec.source_only === undefined || spec.items !== 'text', 'source_only requires number or date list items.');
        }
    }
    if (['estimate', 'forecast'].includes(spec.type)) {
        check((typeof spec.min === 'number' && typeof spec.max === 'number' && spec.min <= spec.max) ||
            (isExtractionDate(spec.min) && isExtractionDate(spec.max) && spec.min <= spec.max), 'Prediction fields require ordered numeric or ISO date bounds.');
    } else check(spec.min === undefined && spec.max === undefined && spec.step === undefined && spec.scale === undefined,
        'Prediction bounds apply only to estimates and forecasts.');
    check(spec.step === undefined || (typeof spec.step === 'number' && spec.step > 0) || ['month', 'year'].includes(spec.step), 'Invalid prediction grid step.');
    check(spec.scale === undefined || ['linear', 'log'].includes(spec.scale), 'Invalid prediction scale.');
    if (spec.scale === 'log') check(typeof spec.min === 'number' && spec.min > 0, 'Log grids require positive numeric bounds.');
    check(spec.null_threshold === undefined || (typeof spec.null_threshold === 'number' &&
        (allowZeroThreshold ? spec.null_threshold >= 0 : spec.null_threshold > 0) && spec.null_threshold <= 1), 'Invalid null threshold.');
    if (spec.type === 'forecast') {
        check(spec.horizon === undefined || (Number.isSafeInteger(spec.horizon) && spec.horizon > 0 && (!cloudflare || spec.horizon <= 64)), 'Invalid forecast horizon.');
        check(spec.interval === undefined || ['step', 'minute', 'hour', 'day', 'week', 'month', 'quarter', 'year'].includes(spec.interval), 'Invalid forecast interval.');
    } else check(spec.horizon === undefined && spec.interval === undefined, 'Forecast options require a forecast field.');
}
