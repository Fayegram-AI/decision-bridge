// OpenRouter owns upstream IDs, including values resembling native aliases.
import { requireCondition as check } from '../errors.mjs';

export function openRouterModel(value) {
    check(typeof value === 'string' && value.trim(), 'OpenRouter requires an explicit model ID.');
    return value.trim();
}

export const valueTypes = Object.freeze(['extract_text', 'extract_number', 'extract_date', 'extract_datetime',
    'extract_time', 'extract_duration', 'extract_estimate', 'extract_forecast',
    'multi_extract_text', 'multi_extract_number', 'multi_extract_date']);
export const questionTypes = Object.freeze(['noul', 'predicate', 'choice', 'score', 'box', ...valueTypes]);

/** A custom deployment must opt in before receiving v1 requests. */
export function openRouterProtocol({ baseURL, protocol, api }) {
    check(protocol === undefined || (api !== 'systemone' && ['v1', 'alpha'].includes(protocol)),
        'protocol requires native OpenRouter Decisions or Extractions and v1 or alpha.', 'CONFIGURATION_ERROR');
    if (api === 'systemone') return undefined;
    return protocol ?? (baseURL === undefined || new URL(baseURL).origin === 'https://openrouter.ai' ? 'v1' : 'alpha');
}
