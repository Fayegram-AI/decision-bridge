import { policyFields } from '../model-selection.mjs';
import { parseBaseURL } from '../transport.mjs';
import { openRouterPreferences } from '../providers/openrouter-shared.mjs';
import { requireCondition as check } from '../errors.mjs';
import { cloneJson, isRecord } from '../validation.mjs';
import { cloudflareGateway, validateCloudflareLimits } from '../providers/cloudflare-profile.mjs';
import { generationOptions } from '../custom/generative/shared.mjs';
import { anthropicOptions, anthropicRequestCeiling, ANTHROPIC_API_VERSIONS } from '../custom/generative/anthropic-options.mjs';
import { jevDangerZone, jevRequestLimit } from '../providers/jev-profile.mjs';
import { validateRoutingConfig } from './routing-config.mjs';
import { GEMINI_REQUEST_CEILING } from '../providers/gemini-profile.mjs';

export const PROVIDERS = ['jev', 'gemini-decisions', 'openrouter-decisions', 'openrouter-extraction', 'openai-decisions', 'cloudflare-decisions', 'cloudflare-extraction', 'custom-decision', 'custom-generative'];
export const PRESETS = ['openai-compatible', 'openrouter', 'anthropic'];
export const TRANSPORT = ['baseURL', 'maxRetries', 'maxRequestBytes', 'maxResponseBytes'];
export const GENERATION = ['maxTokens', 'responseFormat', 'apiVersion', 'tokenParameter', 'parameters', 'noAuth', 'workspaceId'];
export const PROVIDER_FIELDS = [...TRANSPORT, ...GENERATION, 'fallbackModel', 'apiKeyEnv', 'model', 'preset', 'module',
    'options', 'accountId', 'rejectIfBusy', 'gateway', 'dangerZone', 'api', 'protocol', 'providerPreferences'];
const FIELDS = new Set(['$schema', 'schemaVersion', 'provider', 'allowModelFallback', 'timeoutMs', ...PROVIDER_FIELDS]);
export const NUMERIC = new Set(['timeoutMs', 'maxRetries', 'maxRequestBytes', 'maxResponseBytes', 'maxTokens']);
export { KEY_ENVS } from './credentials.mjs';
export const isModule = config => ['custom-decision', 'custom-generative'].includes(config.provider) && config.module !== undefined;

/** Partial layers may omit a selector; complete execution must identify one implementation. */
export function validateConfig(input, { complete = false } = {}) {
    const config = cloneJson(input, 'configuration', 'CONFIGURATION_ERROR');
    if (config?.schemaVersion === 2) return validateRoutingConfig(config);
    check(isRecord(config) && Object.keys(config).every(key => FIELDS.has(key)),
        'Configuration contains an unknown field; use apiKeyEnv for credentials.', 'CONFIGURATION_ERROR');
    check(config.schemaVersion === undefined || config.schemaVersion === 1,
        'Unsupported configuration schemaVersion.', 'CONFIGURATION_ERROR');
    if (PRESETS.includes(config.provider)) check(false,
        `Provider ${config.provider} moved to provider custom-generative with preset ${config.provider}.`, 'CONFIGURATION_ERROR');
    check(config.provider === undefined || PROVIDERS.includes(config.provider),
        'Select a native provider, custom-decision or custom-generative; provider custom is no longer supported.', 'CONFIGURATION_ERROR');
    for (const field of ['$schema', 'model', 'baseURL', 'apiKeyEnv', 'module', 'accountId', 'preset', 'workspaceId']) {
        check(config[field] === undefined || (typeof config[field] === 'string' && config[field].trim()),
            'Configuration string fields must be nonempty.', 'CONFIGURATION_ERROR');
    }
    if (config.apiKeyEnv !== undefined) check(/^[A-Za-z_][A-Za-z0-9_]*$/.test(config.apiKeyEnv),
        'apiKeyEnv must name an environment variable.', 'CONFIGURATION_ERROR');
    policyFields(config);
    check(config.noAuth === undefined || typeof config.noAuth === 'boolean', 'noAuth must be boolean.', 'CONFIGURATION_ERROR');
    for (const field of NUMERIC) {
        if (config[field] === undefined) continue;
        const min = field === 'maxRetries' ? 0 : 1;
        const max = field === 'maxRetries' ? 10 : field === 'maxTokens' ? 1048576
            : field === 'maxRequestBytes' && (!config.provider || config.provider === 'gemini-decisions') ? GEMINI_REQUEST_CEILING
                : field === 'maxRequestBytes' && config.preset === 'anthropic' ? anthropicRequestCeiling(config.baseURL) : field.endsWith('Bytes') ? 67108864 : 2147483647;
        check(Number.isSafeInteger(config[field]) && config[field] >= min && config[field] <= max,
            'Numeric configuration field is out of range.', 'CONFIGURATION_ERROR');
    }
    check(config.responseFormat === undefined || ['tool', 'json_schema', 'json_object', 'text'].includes(config.responseFormat),
        'Unsupported responseFormat.', 'CONFIGURATION_ERROR');
    check(config.apiVersion === undefined || ANTHROPIC_API_VERSIONS.includes(config.apiVersion),
        'Unsupported Anthropic API version.', 'CONFIGURATION_ERROR');
    check(config.tokenParameter === undefined || ['max_tokens', 'max_completion_tokens'].includes(config.tokenParameter),
        'Unsupported tokenParameter.', 'CONFIGURATION_ERROR');
    for (const field of ['parameters', 'options']) check(config[field] === undefined || isRecord(config[field]),
        'parameters and options must be JSON objects.', 'CONFIGURATION_ERROR');
    if (config.options) check(!Object.hasOwn(config.options, 'fallbackModel') && !Object.hasOwn(config.options, 'allowModelFallback'),
        'Declare model fallback on the profile.', 'CONFIGURATION_ERROR');
    if (config.options) check(!Object.hasOwn(config.options, 'apiKey') && !Object.hasOwn(config.options, 'api_key'),
        'Custom module credentials must use apiKeyEnv.', 'CONFIGURATION_ERROR');
    check(!(config.module && config.preset), 'Choose a preset or a module, not both.', 'CONFIGURATION_ERROR');
    check(config.preset === undefined || (config.provider === 'custom-generative' && PRESETS.includes(config.preset)),
        'preset requires custom-generative and a supported preset name.', 'CONFIGURATION_ERROR');
    check(config.module === undefined || ['custom-decision', 'custom-generative'].includes(config.provider),
        'module requires custom-decision or custom-generative.', 'CONFIGURATION_ERROR');
    check(config.options === undefined || isModule(config), 'options requires a custom provider module.', 'CONFIGURATION_ERROR');
    // Validate nested shape even when a partial file omits its provider selector.
    if (Object.hasOwn(config, 'dangerZone')) config.dangerZone = jevDangerZone(config.dangerZone);
    if (config.api !== undefined) check(config.provider === 'openrouter-decisions' && ['decisions', 'systemone'].includes(config.api),
        'api selects the native OpenRouter Decisions endpoint.', 'CONFIGURATION_ERROR');
    if (config.protocol !== undefined) check(['openrouter-decisions', 'openrouter-extraction'].includes(config.provider) &&
        config.api !== 'systemone' && ['v1', 'alpha'].includes(config.protocol),
        'protocol requires native OpenRouter Decisions or Extractions and v1 or alpha.', 'CONFIGURATION_ERROR');
    if (config.providerPreferences !== undefined) {
        check(['openrouter-decisions', 'openrouter-extraction'].includes(config.provider), 'providerPreferences requires native OpenRouter.', 'CONFIGURATION_ERROR');
        config.providerPreferences = openRouterPreferences(config.providerPreferences);
    }
    if (config.provider !== undefined) {
        if (config.provider !== 'jev') check(!Object.hasOwn(config, 'dangerZone'),
            'dangerZone requires Jev.', 'CONFIGURATION_ERROR');
        else {
            jevRequestLimit(config.maxRequestBytes);
        }
        if (!['cloudflare-decisions', 'cloudflare-extraction'].includes(config.provider)) check(['accountId', 'rejectIfBusy', 'gateway'].every(key => config[key] === undefined),
            'Cloudflare settings require a Cloudflare provider.', 'CONFIGURATION_ERROR');
        else {
            config.gateway = cloudflareGateway(config.gateway);
            if (config.gateway === undefined) delete config.gateway;
            validateCloudflareLimits(config);
        }
        if (isModule(config) || config.provider === 'custom-decision') check([...TRANSPORT, ...GENERATION].every(key => config[key] === undefined),
            'Custom module transport and generation settings belong inside options.', 'CONFIGURATION_ERROR');
        else if (config.provider !== 'custom-generative') check(GENERATION.every(key => config[key] === undefined),
            'Generation settings require a custom-generative preset.', 'CONFIGURATION_ERROR');
    }
    if (config.preset === 'anthropic') check(config.tokenParameter === undefined,
        'Anthropic uses maxTokens rather than tokenParameter.', 'CONFIGURATION_ERROR');
    if (config.preset) {
        if (config.preset === 'anthropic') anthropicOptions(config);
        else {
            check(config.apiVersion === undefined && config.workspaceId === undefined && config.responseFormat !== 'tool',
                'apiVersion and tool response format require the Anthropic preset.', 'CONFIGURATION_ERROR');
            generationOptions(config);
        }
    }
    if (config.preset === 'openrouter') check(config.baseURL === undefined,
        'The OpenRouter preset has a fixed endpoint; select preset openai-compatible for another gateway.', 'CONFIGURATION_ERROR');
    check(config.noAuth === undefined || (config.provider === 'custom-generative' && config.preset === 'openai-compatible'),
        'noAuth requires the openai-compatible custom-generative preset.', 'CONFIGURATION_ERROR');
    if (complete) {
        validateEndpoint(config);
        check(config.provider !== 'custom-decision' || !!config.module, 'custom-decision requires a module.', 'CONFIGURATION_ERROR');
        check(config.provider !== 'custom-generative' || !!(config.module || config.preset),
            'custom-generative requires a preset or module.', 'CONFIGURATION_ERROR');
    }
    return config;
}

// Apply the SDK origin restrictions offline, without resolving any credentials.
export function validateEndpoint(config) {
    if (isModule(config)) return;
    check(!config.baseURL || config.apiKeyEnv || config.noAuth,
        'A custom baseURL requires apiKeyEnv or explicit noAuth.', 'CONFIGURATION_ERROR');
    if (config.baseURL || config.noAuth) {
        const endpoint = parseBaseURL(config.baseURL ?? 'https://api.openai.com/v1',
            { originOnly: config.preset !== 'openai-compatible' });
        check(!config.noAuth || endpoint.loopback, 'Unauthenticated connections require loopback.', 'CONFIGURATION_ERROR');
    }
}
