// Native Decisions protocol, with a separate projection into the common probability contract.
import { executeModel, registerClient, admitted } from '../client-selection.mjs';
import { requireCondition as check, withResponseMeta } from '../errors.mjs';
import { cloneJson, freezeJson, isRecord, validateRequest, validateResult } from '../validation.mjs';
import { builtInCapabilities, assertCapabilities } from '../capabilities.mjs';
import { validateProbabilitySum } from '../probabilities.mjs';
import { serializeRequestBody } from '../transport.mjs';
import { fields } from './decisions-input.mjs';
import { valueTypes } from './openrouter-profile.mjs';
import { valueField, validateValues, validateReferenceDate } from './openrouter-values.mjs';
import { checkRefusals, openRouterSettings, openRouterTransport, openRouterRequest, openRouterResponse, openRouterMeta, openRouterModels } from './openrouter-shared.mjs';
import { validateOpenRouterAssets } from './openrouter-assets.mjs';
import { validateOpenRouterMedia, openRouterInputPart } from './openrouter-media.mjs';

const entry = value => typeof value === 'string' || Array.isArray(value) || isRecord(value);

export function prepareOpenRouterDecision(input, settings = {}, unified = false) {
    const request = openRouterRequest(input, settings, ['state', 'questions', 'assets', ...(unified ? ['reference_date'] : [])]);
    check(isRecord(request.questions) && Object.keys(request.questions).length > 0, 'Decisions require named questions.');
    let values = 0;
    for (const [name, question] of Object.entries(request.questions)) {
        check(name.trim() && isRecord(question), 'Invalid decision question.');
        if (unified && valueTypes.includes(question.type)) {
            valueField(name, question);
            values++;
            continue;
        }
        check(['noul', 'choice', 'score', 'box'].includes(question.type) || unified && question.type === 'predicate',
            'Invalid decision question.');
        fields(question, ['type', 'instructions', ...(question.type === 'box' ? [] : ['criteria'])],
            unified && question.type !== 'box' ? ['type'] : ['type', 'instructions'], 'question');
        check(question.instructions === undefined || entry(question.instructions), 'Invalid instructions.');
        if (question.type === 'choice') {
            check(isRecord(question.criteria) && Object.keys(question.criteria).length > 0 &&
                Object.values(question.criteria).every(v => v === null || entry(v)), 'Invalid choice criteria.');
        } else if (question.type === 'score') check(Array.isArray(question.criteria) && question.criteria.length > 0 &&
            question.criteria.every(entry), 'Invalid score criteria.');
        else if (question.criteria !== undefined) check(isRecord(question.criteria) &&
            Object.keys(question.criteria).every(k => ['true', 'false'].includes(k)) && Object.values(question.criteria).every(entry), 'Invalid noul criteria.');
    }
    check(entry(request.state) || values === Object.keys(request.questions).length && request.state === undefined && isRecord(request.assets) &&
        Object.keys(request.assets).length, 'Decisions require state or value assets.');
    check(values || request.reference_date === undefined, 'reference_date requires a value question.');
    validateReferenceDate(request);
    serializeRequestBody(request, settings.maxRequestBytes);
    validateOpenRouterAssets(request, { extraction: !!values });
    if (values) validateValueMedia(request, values !== Object.keys(request.questions).length);
    validateOpenRouterMedia(request);
    return freezeJson(request);
}

// Values use named assets. Shared judgment state may only refer to judgment-compatible images.
function validateValueMedia({ assets = {}, state, questions }, mixed) {
    const seen = new Set();
    const names = Object.keys(assets).sort((a, b) => b.length - a.length);
    // Match complete tokens so a short asset key cannot collide with an ordinary word.
    const references = new RegExp('(?<![\\p{L}\\p{N}_])(?:' +
        names.map(name => name.replace(/[^a-zA-Z0-9_]/gu, char => '\\u{' + char.codePointAt(0).toString(16) + '}')).join('|') +
        ')(?![\\p{L}\\p{N}_])', 'gu');
    function visit(item, judgment) {
        if (typeof item === 'string') {
            for (const name of names.length ? item.match(references) ?? [] : []) {
                check(!judgment || !['pdf', 'webp'].includes(assets[name].format),
                    'A judgment cannot reference a value-only asset.');
                seen.add(name);
            }
        } else if (item && typeof item === 'object') {
            check(!['image_url', 'input_audio', 'file', 'video_url'].includes(item.type),
                'Use named assets for requests with value questions.');
            for (const child of Object.values(item)) visit(child, judgment);
        }
    }
    visit(state, mixed);
    for (const q of Object.values(questions)) visit([q.instructions, q.criteria], !valueTypes.includes(q.type));
    check(state === undefined || names.every(name => seen.has(name)), 'Missing value asset reference.');
}

export function prepareCommonOpenRouterDecision(input, settings = {}) {
    const request = validateRequest(input, settings.model ?? '');
    assertCapabilities(request, builtInCapabilities('openrouter-decisions'));
    const questions = Object.fromEntries(Object.entries(request.questions).map(([id, q]) => [id, {
        type: q.type, instructions: q.instructions,
        ...(q.options ? { criteria: Object.fromEntries(q.options.map((o, i) => ['option_' + i, o.description ?? String(o.value)])) }
            : q.levels ? { criteria: q.levels } : q.criteria === undefined ? {} : { criteria: q.criteria }),
    }]));
    const state = request.input ? request.input.map(openRouterInputPart) : request.state;
    const native = prepareOpenRouterDecision({ model: request.model, state, questions }, settings);
    return { request, native };
}

export function validateOpenRouterDecision(input, request, unified = false) {
    const data = openRouterResponse(input);
    const valid = (condition, message) => check(condition, message, 'INVALID_RESPONSE');
    const probability = value => typeof value === 'number' && value >= 0 && value <= 1;
    valid(Object.keys(data.answers).length === Object.keys(request.questions).length, 'Decision answer count mismatch.');
    if (!unified) checkRefusals(data.answers, request.questions);
    const values = Object.create(null);
    for (const [id, q] of Object.entries(request.questions)) {
        const a = data.answers[id];
        valid(Object.hasOwn(data.answers, id) && isRecord(a), 'Missing decision answer.');
        if (unified && a.type === 'refusal') {
            valid(a.reason === undefined || typeof a.reason === 'string', 'Invalid refusal reason.');
            continue;
        }
        valid(a.type === (q.type === 'predicate' ? 'noul' : q.type), 'Decision answer type mismatch.');
        if (valueTypes.includes(q.type)) {
            values[id] = valueField(id, q);
            continue;
        }
        if (a.confidence !== undefined) valid(probability(a.confidence), 'Invalid confidence.');
        if (a.type === 'noul') valid(probability(a.noul), 'Invalid noul probability.');
        else if (q.type === 'box') valid(isRecord(a.box) && ['top', 'bottom', 'left', 'right'].every(k => probability(a.box[k])) &&
            a.box.left < a.box.right && a.box.top < a.box.bottom, 'Invalid box.');
        else {
            const labels = q.type === 'choice' ? Object.keys(q.criteria) : q.criteria.map((_, i) => String(i));
            if (q.type === 'choice') valid(typeof a.choice === 'string' && labels.includes(a.choice), 'Invalid selected choice.');
            else valid(typeof a.score === 'number' && a.score >= 0 && a.score <= q.criteria.length - 1, 'Invalid score.');
            if (a.probabilities !== undefined) {
                valid(isRecord(a.probabilities) && Object.keys(a.probabilities).length === labels.length &&
                    labels.every(k => Object.hasOwn(a.probabilities, k) && probability(a.probabilities[k])), 'Invalid probabilities.');
                validateProbabilitySum(Object.values(a.probabilities), 4);
            }
            if (q.type === 'score' && a.legend !== undefined) valid(isRecord(a.legend) && Object.values(a.legend).every(entry), 'Invalid score legend.');
        }
    }
    if (Object.keys(values).length) validateValues(data, values, true);
    return freezeJson(data);
}

export class OpenRouterDecisionsProvider {
    name = 'openrouter-decisions';
    kind = 'decision';
    probabilitySource = 'native';
    #settings;
    #transport;
    constructor(options = {}) {
        this.#settings = openRouterSettings(options);
        registerClient(this, this.name, this.#settings);
        this.defaultModel = this.#settings.model;
        this.#transport = openRouterTransport(this.#settings, this);
    }
    getCapabilities() { return builtInCapabilities('openrouter-decisions'); }
    // Native optional confidence is independent of native probability provenance.
    getResultValidationOptions() { return { probabilityDecimalPlaces: 4 }; }
    validateRequest(input) {
        input = admitted(this, input).request;
        prepareCommonOpenRouterDecision(input, this.#settings);
    }
    createDecision(input, options = {}) {
        return executeModel(this, input, options, this.#createDecision);
    }

    async #createDecision(input, options) {
        return this.#perform(prepareOpenRouterDecision(input, this.#settings), options);
    }
    createUnifiedDecision(input, options = {}) {
        return executeModel(this, input, options, this.#unified);
    }

    async #unified(input, options) {
        check(this.#settings.protocol === 'v1', 'Unified questions require OpenRouter Decisions v1.', 'UNSUPPORTED_OPERATION');
        return this.#perform(prepareOpenRouterDecision(input, this.#settings, true), options, true);
    }

    async #perform(request, options, unified = false) {
        const path = this.#settings.api === 'systemone' ? '/api/v1/systemone' : '/api/' + this.#settings.protocol + '/decisions';
        const { data, meta } = await this.#transport.request('POST', path, request, options);
        const decision = withResponseMeta(meta, () => validateOpenRouterDecision(data, request, unified));
        return freezeJson({ decision, meta: { ...openRouterMeta(decision, meta, request.model), provider: this.name } });
    }
    evaluate(input, options = {}) {
        return executeModel(this, input, options, this.#evaluate);
    }

    async #evaluate(input, options) {
        const { request, native } = prepareCommonOpenRouterDecision(input, this.#settings);
        const { decision, meta } = await this.#perform(native, options);
        return withResponseMeta(meta, () => {
            const answers = cloneJson(decision.answers);
            const nativeDetails = Object.create(null);
            for (const [id, q] of Object.entries(request.questions)) {
                const a = answers[id];
                // Common Noul answers carry only the probability; retain extra native confidence in metadata.
                if (q.type === 'noul' && a.confidence !== undefined) {
                    nativeDetails[id] = { confidence: a.confidence };
                    delete a.confidence;
                }
                if (['choice', 'score'].includes(q.type)) check(a.probabilities !== undefined,
                    'This response lacks probabilities required by evaluate(); use createDecision() for native answers.', 'UNSUPPORTED_CAPABILITY');
                if (q.options) {
                    a.choice = q.options[Number(a.choice.slice('option_'.length))].value;
                    a.probabilities = q.options.map((o, i) => ({ value: o.value, probability: a.probabilities['option_' + i] }));
                }
                if (q.type === 'score' && a.legend === undefined) a.legend = Object.fromEntries((q.levels ?? q.criteria).map((v, i) => [i, v]));
            }
            return freezeJson(validateResult({ model: decision.model, answers,
                usage: { input_tokens: decision.usage.input_tokens, output_tokens: decision.usage.output_tokens },
                meta: { ...meta, probabilitySource: 'native', modelSource: 'reported', openRouter: { usage: decision.usage,
                    ...(Object.keys(nativeDetails).length ? { answers: nativeDetails } : {}) } },
            }, request.questions, this.getResultValidationOptions()));
        });
    }
    async listModels(options = {}) {
        // The catalogue supports Decisions as a filter but has no System One filter.
        check(this.#settings.api !== 'systemone',
            "OpenRouter System One model listing is unavailable. Use api: 'decisions' to browse the Decisions catalogue.",
            'UNSUPPORTED_OPERATION');
        return openRouterModels(this.#transport, 'decisions', options);
    }
}
