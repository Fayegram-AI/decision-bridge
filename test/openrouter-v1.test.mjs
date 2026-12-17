/** API version selection, value translation, mixed answers and public diagnostics. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OpenRouterDecisionsProvider, publicError } from '../src/index.mjs';
import { OpenRouterExtractionProvider } from '../src/extraction/index.mjs';

const options = { model: 'vendor/future', apiKey: 'fixture' };
const usage = { input_tokens: 3, output_tokens: 0 };
const envelope = answers => Response.json({ model: 'served', usage, answers, extension: true });
const state = 'Total 42 USD';
const questions = { total: { type: 'extract_number', instructions: 'Read total', criteria: { unit: 'USD', decimals: 2 } },
    names: { type: 'multi_extract_text' } };
const fields = { total: { type: 'number', instructions: 'Read total', unit: 'USD', decimals: 2 },
    names: { type: 'list', items: 'text' } };
const values = { total: { type: 'extract_number', value: 42, extra: true }, names: { type: 'multi_extract_text', value: null } };
const judgments = { q: { type: 'noul', instructions: 'True?' } };
const pdf = { format: 'pdf', data_base64: btoa('%PDF-1.7') };

test('v1 translates fields and answers, checks actual bytes and replays across protocols and limits', async () => {
    let bytes;
    const provider = new OpenRouterExtractionProvider({ ...options, fetchImpl: async (url, init) => {
        bytes = Buffer.byteLength(init.body);
        assert.equal(url, 'https://openrouter.ai/api/v1/decisions');
        assert.deepEqual(JSON.parse(init.body), { model: options.model, state, questions, provider: { allow_fallbacks: false } });
        return envelope(values);
    } });
    const result = await provider.extract({ state, fields });
    assert.deepEqual(result.extraction.answers.total, { type: 'number', value: 42, extra: true });
    assert.equal(result.extraction.answers.names.type, 'list');
    const small = new OpenRouterExtractionProvider({ ...options, maxRequestBytes: bytes - 1 });
    assert.throws(() => small.validate({ state, fields }), { code: 'REQUEST_TOO_LARGE' });
    const replay = new OpenRouterExtractionProvider({ ...options, protocol: 'alpha', maxRequestBytes: 1 });
    assert.deepEqual(replay.validateResult(result, { state, fields }), result);
    assert.throws(() => replay.validateResult(result, { state, fields, model: 'different' }), { code: 'INVALID_RESPONSE' });
    const wrong = new OpenRouterExtractionProvider({ ...options, fetchImpl: async () => envelope(result.extraction.answers) });
    await assert.rejects(wrong.extract({ state, fields }), { code: 'INVALID_RESPONSE' });
});

test('custom origins default to alpha, protocol overrides are explicit and failed requests are never downgraded', async () => {
    for (const [baseURL, protocol, path] of [['https://example.org', undefined, 'alpha'], ['https://example.org', 'v1', 'v1'],
        [undefined, 'alpha', 'alpha'], [undefined, undefined, 'v1']]) {
        const calls = [];
        const provider = new OpenRouterDecisionsProvider({ ...options, baseURL, protocol, fetchImpl: async url => {
            calls.push(new URL(url).pathname);
            return Response.json({ error: { message: 'private', metadata: {
                accepted_question_types: ['noul', 'extract_number', 'private', 'noul', 1],
            } } }, { status: 400 });
        } });
        await assert.rejects(provider.createDecision({ state, questions: judgments }), error => {
            assert.deepEqual(publicError(error).acceptedQuestionTypes, ['noul', 'extract_number']);
            assert(!JSON.stringify(error).includes('private'));
            return error.status === 400;
        });
        if (path === 'alpha') await assert.rejects(provider.createUnifiedDecision({ state, questions }), { code: 'UNSUPPORTED_OPERATION' });
        assert.deepEqual(calls, ['/api/' + path + '/decisions']);
    }
    assert.throws(() => new OpenRouterDecisionsProvider({ ...options, api: 'systemone', protocol: 'v1' }), { code: 'CONFIGURATION_ERROR' });
});

test('v1 preserves mixed answers and per-question refusal in one immutable native response', async () => {
    const request = { state, questions: { ...questions, q: { type: 'predicate' }, other: { type: 'choice', criteria: { a: 'A', b: 'B' } } } };
    let calls = 0;
    const provider = new OpenRouterDecisionsProvider({ ...options, fetchImpl: async (_, init) => {
        calls++;
        assert.deepEqual(JSON.parse(init.body).questions, request.questions);
        return envelope({ ...values, q: { type: 'noul', noul: 0.5 }, other: { type: 'refusal', reason: 'unavailable' } });
    } });
    const { decision } = await provider.createUnifiedDecision(request);
    assert.equal(decision.answers.other.reason, 'unavailable');
    assert.equal(decision.answers.total.type, 'extract_number');
    assert.equal(decision.extension, true);
    assert(Object.isFrozen(decision.answers.q));
    assert.equal(calls, 1);
});

test('v1 enforces value criteria, question keys and mixed media boundaries before dispatch', async () => {
    let calls = 0;
    const provider = new OpenRouterDecisionsProvider({ ...options, fetchImpl: async () => { calls++; return envelope(values); } });
    await provider.createUnifiedDecision({ questions, assets: { report: pdf } });
    const mixed = new OpenRouterDecisionsProvider({ ...options, fetchImpl: async () =>
        envelope({ q: { type: 'noul', noul: 0.9 }, total: values.total }) });
    await mixed.createUnifiedDecision({ state: 'Invoice', assets: { in: pdf },
        questions: { q: { type: 'noul', instructions: 'Is this an invoice?' },
            total: { type: 'extract_number', instructions: 'Read asset in' } } });
    const png = { format: 'png', data_base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+r990AAAAASUVORK5CYII=' };
    await mixed.createUnifiedDecision({ state: 'Inspect receipt.png', assets: { receipt: pdf, 'receipt.png': png },
        questions: { ...judgments, total: { type: 'extract_number', instructions: 'Read receipt' } } });
    for (const input of [
        { questions }, { questions: { ...questions, ...judgments }, assets: { invoice: pdf } },
        { state, questions: { bad: { type: 'extract_forecast', criteria: { min: 0, max: 10 } } } },
        { state, questions: { bad: { type: 'multi_extract_text', criteria: { items: 'number' } } } },
        { state, questions: { bad: { type: 'box' } } },
        { questions, state: [{ type: 'image_url', image_url: { url: 'https://example.org/photo.jpg' } }] },
        { state, questions: { ...questions, q: { type: 'noul',
            instructions: [{ type: 'image_url', image_url: { url: 'https://example.org/photo.jpg' } }] } } },
        { questions: { ...questions, ...judgments }, state: 'report', assets: { report: pdf } },
        { questions, state: { ref: 'one' }, assets: { one: pdf, two: pdf } },
    ]) await assert.rejects(provider.createUnifiedDecision(input), { code: 'VALIDATION_ERROR' });
    assert.equal(calls, 1);
    await assert.rejects(provider.createUnifiedDecision({ state, questions: judgments }), { code: 'INVALID_RESPONSE' });
});

test('existing decision and extraction methods raise a typed refusal without partial answers', async () => {
    const config = { ...options, fetchImpl: async () => envelope({ q: { type: 'refusal', reason: 'private' } }) };
    const decision = new OpenRouterDecisionsProvider(config);
    const extraction = new OpenRouterExtractionProvider(config);
    for (const call of [decision.createDecision({ state, questions: judgments }), decision.evaluate({ state, questions: judgments }),
        extraction.extract({ state, fields: { q: { type: 'text' } } })]) {
        await assert.rejects(call, { code: 'MODEL_REFUSAL', refusedQuestions: [{ name: 'q', index: 0 }] });
    }
});

test('unified and translated lists forward the same endpoint-specific options', async () => {
    for (const items of ['text', 'number', 'date']) {
        const calls = [];
        const type = 'multi_extract_' + items;
        const config = { ...options, fetchImpl: async (_, init) => {
            calls.push(JSON.parse(init.body));
            return envelope({ q: { type, value: null } });
        } };
        await new OpenRouterExtractionProvider(config).extract({ state, fields: { q: { type: 'list', items, null_threshold: 0 } } });
        await new OpenRouterDecisionsProvider(config).createUnifiedDecision({ state,
            questions: { q: { type, criteria: { null_threshold: 0 } } } });
        assert.deepEqual(calls[0], calls[1]);
        assert.deepEqual(calls[1].questions.q.criteria, { null_threshold: 0 });
    }
});

test('judgment-only unified responses validate typed metadata and preserve extensions', async () => {
    const call = extra => new OpenRouterDecisionsProvider({ ...options, fetchImpl: async () => Response.json({
        model: 'served', answers: { q: { type: 'refusal' } }, usage, ...extra,
    }) }).createUnifiedDecision({ state, questions: judgments });
    for (const extra of [{ truncated: 1 }, { state_text: {} }, { usage: { ...usage, passes: 'bad' } }]) {
        await assert.rejects(call(extra), { code: 'INVALID_RESPONSE' });
    }
    for (const reason of [null, false, { text: 'unexpected' }]) {
        await assert.rejects(call({ answers: { q: { type: 'refusal', reason } } }), { code: 'INVALID_RESPONSE' });
    }
    const result = await call({ state_text: null, extension: { key: true } });
    assert.equal(result.decision.extension.key, true);
});
