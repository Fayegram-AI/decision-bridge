import { requireCondition as check } from './errors.mjs';
import { jsonNodeLimit } from './json-limits.mjs';
import { isRecord } from './runtime-types.mjs';

// Internal result provenance: downstream policies reuse the bridge's validated
// pre-dispatch snapshot without trusting result metadata or re-reading providers.
export const resultValidationPolicies = new WeakMap();

/** Rounding allowance is selected by a provider contract, never response metadata. */
export function validateResultOptions(options) {
    check(isRecord(options) &&
        Object.getOwnPropertySymbols(options).length === 0 &&
        Object.entries(Object.getOwnPropertyDescriptors(options)).every(([key, descriptor]) =>
            ['native', 'nullableUsage', 'probabilityDecimalPlaces', 'maxJsonNodes'].includes(key) && descriptor.enumerable && 'value' in descriptor),
    'Result-validation options contain an unknown field or accessor.', 'CONFIGURATION_ERROR');
    // Only own data fields select policy; inherited values and getters are not settings.
    const { native = false, nullableUsage = false, probabilityDecimalPlaces, maxJsonNodes } = Object.assign(Object.create(null), options);
    check(typeof native === 'boolean', 'native must be boolean.', 'CONFIGURATION_ERROR');
    check(typeof nullableUsage === 'boolean', 'nullableUsage must be boolean.', 'CONFIGURATION_ERROR');
    check(probabilityDecimalPlaces === undefined || (Number.isSafeInteger(probabilityDecimalPlaces) &&
        probabilityDecimalPlaces >= 1 && probabilityDecimalPlaces <= 15),
    'probabilityDecimalPlaces must be an integer from 1 to 15.', 'CONFIGURATION_ERROR');
    // Keep even an omitted precision as an own value when callers read this policy again.
    return { native, nullableUsage, probabilityDecimalPlaces, maxJsonNodes: jsonNodeLimit(maxJsonNodes) };
}

/** Preserve native numbers. Only grid-aligned values receive the rounding budget. */
export function withinProbabilityTolerance(numbers, tolerance = 0.001) {
    const total = numbers.reduce((sum, value) => sum + value, 0);
    // Resolve sums at either boundary from the original decimal spellings.
    // This avoids both a false rejection of 0.334 + 0.334 + 0.333 and an
    // expanded floating-point allowance for out-of-range answers.
    if (tolerance !== 0.001 || Math.abs(Math.abs(total - 1) - tolerance) > Number.EPSILON * numbers.length) {
        return total >= 1 - tolerance && total <= 1 + tolerance;
    }
    const terms = numbers.map(value => {
        const [mantissa, exponent = '0'] = String(value).split('e');
        const [integer, fraction = ''] = mantissa.split('.');
        return { value: BigInt(integer + fraction), places: fraction.length - Number(exponent) };
    });
    const precision = terms.reduce((max, term) => Math.max(max, term.places), 3);
    const sum = terms.reduce((acc, term) => acc + term.value * 10n ** BigInt(precision - term.places), 0n);
    const unit = 10n ** BigInt(precision - 3);
    return sum >= 999n * unit && sum <= 1001n * unit;
}

export function validateProbabilitySum(numbers, probabilityDecimalPlaces) {
    const scale = probabilityDecimalPlaces === undefined ? undefined : 10 ** probabilityDecimalPlaces;
    const rounded = scale !== undefined && numbers.every(value =>
        Math.abs(value * scale - Math.round(value * scale)) <= 1e-9);
    const tolerance = rounded ? Math.max(0.001, numbers.length / (2 * scale)) + 1e-12 : 0.001;
    check(withinProbabilityTolerance(numbers, tolerance),
        'Probabilities must sum to 1 within the provider precision allowance.', 'INVALID_RESPONSE');
}
