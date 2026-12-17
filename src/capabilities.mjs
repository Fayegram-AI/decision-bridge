import { DecisionError, requireCondition as check } from './errors.mjs';
import { cloneJson, freezeJson, isRecord } from './validation.mjs';
import { CLOUDFLARE_MODELS } from './providers/cloudflare-profile.mjs';
import { openaiModelProfile } from './providers/openai-profile.mjs';
import { jevFeatures } from './providers/jev-profile.mjs';
import { geminiCapabilities } from './providers/gemini-profile.mjs';
import { DEFAULT_JSON_NODES, jsonNodeLimit } from './json-limits.mjs';
import { anthropicResponseFormat } from './providers/anthropic-profile.mjs';
import { documentMimeTypes, assertDocumentMime } from './document-media.mjs';

/** Conservative defaults preserve the pre-existing custom-provider contract. */
export const LEGACY_CAPABILITIES = freezeJson({
    supported: true, orderedInput: false, images: false, typedChoices: false,
    labeledScores: false, safetyIdentifier: false,
    maxImages: 0, maxQuestions: null, maxQuestionIdLength: null, maxChoiceOptions: 255, maxScoreLevels: 10,
    audio: false, videos: false, maxAudioClips: 0, maxVideos: 0,
    boxes: false,
    conversation: false, toolHistory: false, remoteImages: false, promptCaching: false,
    jsonInput: false, questionContent: false,
    documents: false, remoteAudio: false, remoteVideos: false, remoteDocuments: false, maxDocuments: 0,
    documentMimeTypes: ['application/pdf'],
    questionContentTypes: [],
    imageResolutions: [], videoResolutions: [], documentResolutions: [], documentPageOptions: false, maxJsonNodes: DEFAULT_JSON_NODES,
});

const CLOUDFLARE_CAPABILITIES = freezeJson({
    supported: true, orderedInput: true, images: true, typedChoices: true,
    labeledScores: true, safetyIdentifier: false, maxImages: null, maxChoiceOptions: null, maxScoreLevels: null,
});

// These flags describe the OpenRouter wire encoder. Model admission happens upstream.
const OPENROUTER_CAPABILITIES = freezeJson({
    capabilityScope: 'adapter',
    ...LEGACY_CAPABILITIES, orderedInput: true, images: true, remoteImages: true, boxes: true,
    typedChoices: true, labeledScores: true, audio: true, remoteAudio: true, videos: true, remoteVideos: true,
    documents: true, remoteDocuments: true, documentMimeTypes: ['*/*'],
    maxImages: null, maxAudioClips: null, maxVideos: null, maxDocuments: null, maxChoiceOptions: null, maxScoreLevels: null,
});

export function builtInCapabilities(type, model, options = {}) {
    if (type === 'openrouter-decisions') return OPENROUTER_CAPABILITIES;
    if (type === 'custom-generative' && options.preset === 'anthropic') anthropicResponseFormat(model, options.responseFormat);
    if (type === 'gemini-decisions') return freezeJson({ ...LEGACY_CAPABILITIES, ...geminiCapabilities(model) });
    if (type === 'jev') return freezeJson({ ...LEGACY_CAPABILITIES,
        ...jevFeatures(model, Object.hasOwn(options, 'dangerZone') ? options.dangerZone : undefined),
        maxChoiceOptions: null, maxScoreLevels: null });
    if (type === 'cloudflare-decisions') {
        const key = typeof model === 'string' ? model.trim().replace(/^@cf\/cloudflare\//, '') : '';
        const profile = Object.hasOwn(CLOUDFLARE_MODELS, key) ? CLOUDFLARE_MODELS[key] : undefined;
        return freezeJson({ ...LEGACY_CAPABILITIES, ...CLOUDFLARE_CAPABILITIES, supported: !!profile,
            maxQuestions: profile?.maxQuestions ?? null, maxQuestionIdLength: profile?.maxQuestionIdLength ?? null,
            maxImages: profile?.maxImages ?? null, maxChoiceOptions: profile?.maxChoiceOptions ?? null,
            maxScoreLevels: profile?.maxScoreLevels ?? null,
            audio: profile?.omni ?? false, videos: profile?.omni ?? false,
            maxAudioClips: profile?.omni ? null : 0, maxVideos: profile?.omni ? null : 0 });
    }
    if (type !== 'openai-decisions') return LEGACY_CAPABILITIES;
    const profile = openaiModelProfile(model);
    return freezeJson({ ...LEGACY_CAPABILITIES, ...profile, supported: !!profile,
        questionContentTypes: profile?.questionContent ? ['text', 'image', 'json'] : [] });
}

export function providerCapabilities(provider, model) {
    let supplied;
    try { supplied = provider.getCapabilities?.(model) ?? LEGACY_CAPABILITIES; }
    catch (error) {
        if (error instanceof DecisionError) throw error;
        throw new DecisionError('Provider capability lookup failed.', { code: 'PROVIDER_ERROR' });
    }
    if (!isRecord(supplied)) {
        // Observe invalid async hooks while preserving the synchronous profile contract.
        try { Promise.prototype.then.call(supplied, () => {}, () => {}); }
        catch { /* Non-Promise profiles are rejected by JSON validation below. */ }
    }
    const profile = cloneJson(supplied, 'capabilities', 'CONFIGURATION_ERROR');
    check(isRecord(profile) && Object.keys(profile).every(key => Object.hasOwn(LEGACY_CAPABILITIES, key) ||
        key === 'capabilityScope' && profile.capabilityScope === 'adapter'),
        'Invalid capability profile.', 'CONFIGURATION_ERROR');
    const result = { ...LEGACY_CAPABILITIES, ...profile };
    documentMimeTypes(result.documentMimeTypes);
    result.maxJsonNodes = jsonNodeLimit(result.maxJsonNodes);
    for (const [key, allowed] of [['imageResolutions', ['low', 'medium', 'high', 'ultra_high']],
        ['documentResolutions', ['low', 'medium', 'high']], ['videoResolutions', ['low', 'medium', 'high']]]) {
        check(Array.isArray(result[key]) && result[key].every(value => allowed.includes(value)) &&
            new Set(result[key]).size === result[key].length,
        'Invalid media resolution capabilities.', 'CONFIGURATION_ERROR');
    }
    if (!Object.hasOwn(profile, 'questionContentTypes')) result.questionContentTypes =
        result.questionContent ? ['text', 'image', 'json'] : [];
    for (const key of ['supported', 'orderedInput', 'images', 'typedChoices', 'labeledScores', 'safetyIdentifier', 'audio', 'videos', 'boxes',
        'conversation', 'toolHistory', 'remoteImages', 'promptCaching', 'jsonInput', 'questionContent',
        'documents', 'documentPageOptions', 'remoteAudio', 'remoteVideos', 'remoteDocuments']) {
        check(typeof result[key] === 'boolean', 'Capability flags must be boolean.', 'CONFIGURATION_ERROR');
    }
    check(Array.isArray(result.questionContentTypes) && result.questionContentTypes.every(value =>
        ['text', 'image', 'json'].includes(value)) && new Set(result.questionContentTypes).size === result.questionContentTypes.length &&
        (result.questionContent || result.questionContentTypes.length === 0),
    'Invalid question content capabilities.', 'CONFIGURATION_ERROR');
    for (const key of ['maxImages', 'maxQuestions', 'maxQuestionIdLength', 'maxChoiceOptions', 'maxScoreLevels', 'maxAudioClips', 'maxVideos', 'maxDocuments']) {
        check(result[key] === null || (Number.isSafeInteger(result[key]) && result[key] >= 0),
            'Capability limits must be nonnegative integers or null.', 'CONFIGURATION_ERROR');
    }
    return freezeJson(result);
}

function conversationParts(request) {
    return request.conversation?.flatMap(item => Array.isArray(item.content) ? item.content
        : Array.isArray(item.output) ? item.output : []) ?? [];
}

/** Run before dispatch, including when a provider is used without a bridge. */
export function assertCapabilities(request, capabilities) {
    const requireFeature = (condition, feature) => check(condition,
        `Selected provider/model does not support ${feature}.`, 'UNSUPPORTED_CAPABILITY');
    requireFeature(capabilities.supported, 'this model');
    const historyParts = conversationParts(request);
    const questionParts = Object.values(request.questions).flatMap(q => q.instructionParts ?? []);
    const ids = Object.keys(request.questions);
    requireFeature(ids.length <= (capabilities.maxQuestions ?? Infinity), 'this question count');
    requireFeature(ids.every(id => id.length <= (capabilities.maxQuestionIdLength ?? Infinity)), 'this question ID length');
    const parts = [...(request.input ?? []), ...historyParts, ...questionParts];
    for (const part of parts) if (Object.hasOwn(part, 'resolution')) {
        const supported = part.type === 'document' ? capabilities.documentResolutions : part.type === 'image' ? capabilities.imageResolutions : capabilities.videoResolutions;
        requireFeature(supported?.includes(part.resolution), 'this media resolution');
    }
    if (parts.some(part => Object.hasOwn(part, 'pageOptions'))) requireFeature(capabilities.documentPageOptions, 'PDF page options');
    const images = parts.filter(part => ['image', 'input_image'].includes(part.type));
    if (images.length) requireFeature(capabilities.images, 'image input');
    requireFeature(capabilities.maxImages === null || images.length <= capabilities.maxImages, 'this image count');
    if (images.some(part => Object.hasOwn(part, 'url') || /^https?:/i.test(part.image_url))) {
        requireFeature(capabilities.remoteImages, 'remote images');
    }
    if (parts.some(part => ['json', 'input_json'].includes(part.type))) requireFeature(capabilities.jsonInput, 'JSON input');
    if (Object.hasOwn(request, 'conversation')) {
        requireFeature(capabilities.conversation, 'conversation input');
        if (request.conversation.some(item => !Object.hasOwn(item, 'role'))) requireFeature(capabilities.toolHistory, 'tool history');
        if (historyParts.some(part => Object.hasOwn(part, 'prompt_cache_breakpoint'))) requireFeature(capabilities.promptCaching, 'prompt caching');
    }
    if (Object.hasOwn(request, 'promptCacheKey') || Object.hasOwn(request, 'promptCacheOptions') ||
        request.input?.some(part => Object.hasOwn(part, 'promptCacheBreakpoint'))) requireFeature(capabilities.promptCaching, 'prompt caching');
    if (Object.hasOwn(request, 'input')) {
        requireFeature(capabilities.orderedInput, 'ordered input');
        for (const [kind, flag, limit, remote] of [['audio', 'audio', 'maxAudioClips', 'remoteAudio'],
            ['video', 'videos', 'maxVideos', 'remoteVideos'], ['document', 'documents', 'maxDocuments', 'remoteDocuments']]) {
            const media = request.input.filter(part => part.type === kind);
            const count = media.length;
            if (media.some(part => Object.hasOwn(part, 'url'))) requireFeature(capabilities[remote], 'remote ' + kind + ' input');
            if (count) {
                requireFeature(capabilities[flag], kind + ' input');
                requireFeature(capabilities[limit] === null || count <= (capabilities[limit] ?? 0), 'this ' + kind + ' count');
                if (kind === 'document') media.forEach(part => assertDocumentMime(part, capabilities.documentMimeTypes));
            }
        }
    }
    if (Object.hasOwn(request, 'safetyIdentifier')) requireFeature(capabilities.safetyIdentifier, 'safetyIdentifier');
    for (const q of Object.values(request.questions)) {
        if (Object.hasOwn(q, 'instructionParts')) requireFeature(capabilities.questionContent, 'question content');
        if (q.instructionParts) requireFeature(q.instructionParts.every(part =>
            (capabilities.questionContentTypes ?? ['text', 'image', 'json']).includes(part.type)), 'this question content type');
        if (q.type === 'box') requireFeature(capabilities.boxes, 'box questions');
        if (q.options) requireFeature(capabilities.typedChoices, 'typed choices');
        if (q.levels) requireFeature(capabilities.labeledScores, 'labelled scores');
        const choices = q.options?.length ?? (q.type === 'choice' ? Object.keys(q.criteria).length : 0);
        const levels = q.levels?.length ?? (q.type === 'score' ? q.criteria.length : 0);
        requireFeature(capabilities.maxChoiceOptions === null || choices <= capabilities.maxChoiceOptions, 'this choice count');
        requireFeature(capabilities.maxScoreLevels === null || levels <= capabilities.maxScoreLevels, 'this score level count');
    }
    return request;
}

export function commonSchemaVersion(request) {
    if (request.input?.some(part => part.type === 'document' && (part.resolution || part.pageOptions))) return 9;
    if (request.input?.some(part => Object.hasOwn(part, 'resolution'))) return 8;
    if (request.input?.some(part => part.type === 'document' || Object.hasOwn(part, 'mimeType') ||
        ['audio', 'video'].includes(part.type) && Object.hasOwn(part, 'url'))) return 7;
    if (Object.values(request.questions).some(q => Object.hasOwn(q, 'instructionParts')) ||
        request.input?.some(part => part.type === 'json') || conversationParts(request).some(part => part.type === 'input_json')) return 6;
    if (Object.hasOwn(request, 'conversation') || Object.hasOwn(request, 'promptCacheKey') ||
        Object.hasOwn(request, 'promptCacheOptions') || request.input?.some(part =>
        Object.hasOwn(part, 'url') || Object.hasOwn(part, 'promptCacheBreakpoint'))) return 5;
    if (Object.values(request.questions).some(q => q.type === 'box')) return 4;
    if (request.input?.some(part => ['audio', 'video'].includes(part.type))) return 3;
    return Object.hasOwn(request, 'input') || Object.hasOwn(request, 'safetyIdentifier') ||
        Object.values(request.questions).some(q => q.options || q.levels) ? 2 : 1;
}
