import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CloudflareExtractionProvider, OpenRouterExtractionProvider, validateExtractionRequest, extractBatch } from '../src/extraction/index.mjs';
import { image } from './decisions-fixtures.mjs';
import { envelope, json, pdf, pdfDataUrl } from './cloudflare-fixtures.mjs';

const fields = { text: { type: 'text' }, number: { type: 'number', integer: true }, date: { type: 'date' },
    time: { type: 'time' }, datetime: { type: 'datetime' }, duration: { type: 'duration', unit: 'days' },
    list: { type: 'list', items: 'text' }, estimate: { type: 'estimate', min: 0, max: 100, step: 1 },
    forecast: { type: 'forecast', min: 0, max: 100, horizon: 64, interval: 'day' } };
const request = { state: 'Invoice facts', fields, reference_date: '2026-10-20',
    options: { include_quantiles: true, return_state_text: true } };
function response(input) {
    return { model: input.model ?? 'clairic', answers: Object.fromEntries(Object.entries(input.fields).map(([name, spec]) => [name,
        { type: spec.type, value: spec.type === 'list' ? [] : ['number', 'duration', 'estimate'].includes(spec.type) ? 4
            : spec.type === 'forecast' ? [4, 5] : null, ...(spec.type === 'text' ? { guess: 'INV-1', span: [0, 5], p_null: 1 } : {}),
        ...(spec.type === 'estimate' ? { mean: 4.1, p10: 1, p90: 8, quantiles: [1, 4, 8] } : {}),
        ...(spec.type === 'forecast' ? { steps: [{ value: 4, vendor_extra: true }, { value: 5 }] } : {}) }])),
        truncated: true, state_text: 'Invoice facts', usage: { input_tokens: 655, output_tokens: 0, passes: 3 }, vendor_extra: { preserved: true } };
}
function fixture(options = {}, mutate = value => value) {
    const calls = [];
    const provider = new CloudflareExtractionProvider({ apiKey: 'fixture', accountId: 'account', ...options,
        fetchImpl: async (url, init) => { const input = JSON.parse(init.body); calls.push({ url, input });
            return json(envelope(mutate(response(input))), 200, { 'cf-ai-req-id': 'req', 'cf-aig-log-id': 'log' }); } });
    return { provider, calls };
}

test('Clairic REST preserves all field families, predictive JSON, nulls and diagnostics', async () => {
    const { provider, calls } = fixture();
    const result = await provider.extract({ ...request, model: '@cf/cloudflare/clairic' });
    assert.deepEqual(result.extraction, response(request));
    assert.equal(result.meta.requestedModel, '@cf/cloudflare/clairic');
    assert.equal(result.meta.resolvedModel, 'clairic');
    assert.equal(result.meta.gatewayLogId, 'log');
    assert(Object.isFrozen(result.extraction.answers.forecast.steps[0]));
    assert(!Object.isFrozen(request));
    assert(calls[0].url.endsWith('/ai/run/@cf/cloudflare/clairic'));
    assert.deepEqual(calls[0].input.options, request.options);
    assert.equal(calls[0].input.fields.forecast.horizon, 64);
});

test('both hosted Clairic models apply current field constraints before dispatch', async () => {
    for (const model of ['clairic', 'clairic-flash']) {
        const { provider, calls } = fixture({ model });
        for (const fields of [
            { ['x'.repeat(65)]: { type: 'number' } },
            { value: { type: 'number', decimals: 7 } },
            { value: { type: 'forecast', min: 0, max: 1, horizon: 65 } },
            { value: { type: 'text', unit: 'label' } },
            { value: { type: 'number', null_threshold: 0.2 } },
        ]) await assert.rejects(provider.extract({ state: 'Invoice', fields }), { code: 'VALIDATION_ERROR' });
        assert.equal(calls.length, 0);

        const lists = { ['x'.repeat(64)]: { type: 'list', items: 'number', integer: false, decimals: 6, unit: 'USD' },
            date: { type: 'date', null_threshold: 0.2 } };
        await provider.extract({ state: 'Invoice', fields: lists });
        assert.deepEqual(calls[0].input.fields, lists);
    }
});

test('Flash dispatches PDF-only and mixed requests with the effective model on REST and binding', async () => {
    const input = { documents: [pdfDataUrl], fields: { amount: { type: 'number' }, items: { type: 'list', items: 'text' } } };
    const { provider, calls } = fixture({ model: '@cf/cloudflare/clairic-flash' }, data => ({
        ...data, model: 'reported-build', usage: { ...data.usage, output_tokens: 2 },
        answers: { amount: { ...data.answers.amount, span: null, valid: true },
            items: { ...data.answers.items, value: ['Consulting'], spans: [null] } },
    }));
    assert.equal(provider.defaultModel, 'clairic-flash');
    const flash = await provider.extract(input);
    assert(calls[0].url.endsWith('/ai/run/@cf/cloudflare/clairic-flash'));
    assert.deepEqual(calls[0].input, { ...input, model: 'clairic-flash' });
    assert.equal(flash.meta.requestedModel, '@cf/cloudflare/clairic-flash');
    assert.equal(flash.meta.resolvedModel, 'clairic-flash');
    assert.equal(flash.extraction.model, 'reported-build');
    assert.equal(flash.extraction.usage.output_tokens, 2);
    assert.equal(flash.extraction.answers.amount.span, null);
    assert.equal(flash.extraction.answers.amount.valid, true);
    assert.deepEqual(flash.extraction.answers.items.spans, [null]);
    assert.deepEqual(provider.validateResult(flash, input), flash);
    await assert.rejects(provider.extract({ ...input, model: 'clairic' }), { code: 'VALIDATION_ERROR' });
    assert.equal(calls.length, 1);

    const mixed = { ...input, state: 'Invoice', documents: [pdf], images: [image] };
    const binding = new CloudflareExtractionProvider({ transport: 'binding', ai: { async run(model, body) {
        assert.equal(model, '@cf/cloudflare/clairic-flash');
        assert.deepEqual(body, { ...mixed, model: 'clairic-flash' });
        return json(response(body));
    } } });
    assert.equal(binding.defaultModel, 'clairic');
    const result = await binding.extract({ ...mixed, model: '@cf/cloudflare/clairic-flash' });
    assert.equal(result.meta.requestedModel, '@cf/cloudflare/clairic-flash');
    assert.equal(result.meta.resolvedModel, 'clairic-flash');
    assert.throws(() => binding.validate({ ...mixed, model: 'cloudflare/clairic-flash' }), { code: 'UNSUPPORTED_CAPABILITY' });
});

test('PDF preflight rejects invalid evidence and applies attachment and serialized-body ceilings', () => {
    const input = { fields: { amount: { type: 'number' } } };
    for (const documents of [[], [null], pdf, ['https://example.test/file.pdf'],
        [{ ...pdf, content_type: 'text/plain' }], [{ ...pdf, remote: false }],
        [{ ...pdf, base64: 'JVBERi1=' }], ['data:application/pdf;base64,AAAA'],
        Array(33).fill(pdf),
    ]) assert.throws(() => validateExtractionRequest({ ...input, documents }), { code: 'VALIDATION_ERROR' });
    for (const model of ['clairic', 'clairic-flash']) {
        assert.doesNotThrow(() => validateExtractionRequest({ ...input, model, images: Array(31).fill(image), documents: [pdf] }));
    }
    assert.throws(() => validateExtractionRequest({ ...input, images: Array(32).fill(image), documents: [pdf] }),
        { code: 'VALIDATION_ERROR' });

    const MiB = 1024 * 1024;
    const pdfOfSize = size => {
        const bytes = Buffer.alloc(size);
        bytes.write('%PDF-');
        return { ...pdf, base64: bytes.toString('base64') };
    };
    const options = { maxRequestBytes: 16 * MiB };
    const four = pdfOfSize(4 * MiB);
    const eight = { ...input, documents: [four, four] };
    assert.doesNotThrow(() => validateExtractionRequest(eight, options));
    assert.doesNotThrow(() => validateExtractionRequest({ ...eight, images: [image] }));
    assert.throws(() => validateExtractionRequest(eight, { maxRequestBytes: 8 * MiB }), { code: 'REQUEST_TOO_LARGE' });
    assert.throws(() => validateExtractionRequest({ ...input, documents: [pdfOfSize(4 * MiB + 1)] }, options),
        { code: 'REQUEST_TOO_LARGE', message: /at most 4 MiB each/ });

    const withPdf = { ...input, documents: [pdf] };
    const restBytes = Buffer.byteLength(JSON.stringify({ ...withPdf, model: 'clairic' }));
    assert.doesNotThrow(() => validateExtractionRequest(withPdf, { maxRequestBytes: restBytes }));
    assert.throws(() => validateExtractionRequest(withPdf, { maxRequestBytes: restBytes, transport: 'binding' }),
        { code: 'REQUEST_TOO_LARGE' });
    const state = ' '.repeat(16 * MiB);
    const raised = { maxRequestBytes: 64 * MiB };
    const overhead = Buffer.byteLength(JSON.stringify({ ...input, state: '', model: 'clairic' }));
    assert.doesNotThrow(() => validateExtractionRequest({ ...input, state: state.slice(overhead) }, raised));
    assert.throws(() => validateExtractionRequest({ ...input, state: state.slice(overhead - 1) }, raised), { code: 'REQUEST_TOO_LARGE' });
    assert.throws(() => validateExtractionRequest({ ...withPdf, state }, raised), { code: 'REQUEST_TOO_LARGE' });
});

test('OpenRouter common extraction requires its native API for PDF assets', async () => {
    const provider = new OpenRouterExtractionProvider({ apiKey: 'fixture', model: 'cloudflare/clairic',
        fetchImpl: () => assert.fail('Unexpected dispatch') });
    const input = { state: 'Invoice', fields: { amount: { type: 'number' } }, documents: [pdf] };
    await assert.rejects(provider.extract(input), { code: 'UNSUPPORTED_CAPABILITY' });
});

test('binding keeps inference options in inputs and execution/Gateway options separately', async () => {
    let call;
    const provider = new CloudflareExtractionProvider({ transport: 'binding', rejectIfBusy: true,
        gateway: { id: 'gateway' }, ai: { async run(model, input, options) {
            call = { model, input, options }; return json(response(input));
        } } });
    await provider.extract(request);
    assert.deepEqual(call.input.options, request.options);
    assert.equal(call.options.rejectIfBusy, true);
    assert.equal(call.options.returnRawResponse, true);
    assert.equal(call.options.gateway.id, 'gateway');
    assert.equal(call.model, '@cf/cloudflare/clairic');
});

test('extraction preflight is offline, checks structure and client budgets before dispatch', async () => {
    assert.equal(validateExtractionRequest({ images: Array(4).fill(image), fields: { x: { type: 'text' } } }).model, 'clairic');
    const { provider, calls } = fixture({ maxRequestBytes: 100 });
    await assert.rejects(provider.extract(request), { code: 'REQUEST_TOO_LARGE', source: 'client' });
    for (const bad of [
        null,
        { ...request, fields: {} }, { ...request, fields: { x: { type: 'unknown' } } },
        { ...request, fields: { x: { type: 'list' } } }, { ...request, fields: { x: { type: 'estimate', min: 2, max: 1 } } },
        { ...request, options: { include_quantiles: 'yes' } }, { ...request, state: 1 },
        { ...request, options: null },
    ]) assert.throws(() => validateExtractionRequest(bad), { code: 'VALIDATION_ERROR' });
    await assert.rejects(provider.extract(null), { code: 'VALIDATION_ERROR' });
    assert.equal(calls.length, 0);
});

test('malformed required extraction results fail while additional JSON remains preserved', async () => {
    for (const mutate of [data => { delete data.answers.text; return data; }, data => { data.answers.number.value = 'wrong'; return data; },
        data => { data.answers.text.span = [5, 1]; return data; },
        data => { data.usage.input_tokens = -1; return data; }]) {
        const { provider } = fixture({}, mutate);
        await assert.rejects(provider.extract(request), { code: 'INVALID_RESPONSE', requestId: 'req' });
    }
});

test('extraction batches preflight every array request and retain order and failures', async () => {
    const { provider, calls } = fixture();
    await assert.rejects(extractBatch(provider, [request, { ...request, fields: {} }]), { code: 'VALIDATION_ERROR' });
    const rows = Object.defineProperty([request], Symbol.iterator, { value: () => assert.fail('Unexpected iterator call') });
    await assert.rejects(extractBatch(provider, rows), { code: 'VALIDATION_ERROR' });
    assert.equal(calls.length, 0);
    const results = await extractBatch(provider, [request, request], { concurrency: 2 });
    assert.deepEqual(results.map(row => [row.index, row.ok]), [[0, true], [1, true]]);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(provider.extract(request, { signal: controller.signal }), { code: 'ABORTED' });
    assert.equal(calls.length, 2);
});

test('saved extraction results retain the native response JSON budget on both providers', async () => {
    const input = { state: 'Invoice', fields: { text: { type: 'text' } } };
    let extension = 'leaf';
    for (let level = 0; level < 99; level++) extension = [extension];
    const native = { ...response(input), extension };
    const providers = [
        new CloudflareExtractionProvider({ transport: 'binding', ai: { async run() { return json(native); } } }),
        new OpenRouterExtractionProvider({ protocol: 'alpha', model: 'cloudflare/clairic', apiKey: 'fixture', fetchImpl: async () => json(native) }),
    ];
    for (const provider of providers) {
        const saved = JSON.parse(JSON.stringify(await provider.extract(input)));
        assert.deepEqual(provider.validateResult(saved, input), saved);
        for (const patch of [{ modelOrigin: 'invalid' }, { reportedModel: 'another' }, { modelSource: 'invalid' }]) {
            assert.throws(() => provider.validateResult({ ...saved, meta: { ...saved.meta, ...patch } }, input),
                { code: 'INVALID_RESPONSE' });
        }
        assert.throws(() => provider.validateResult({ ...saved, extraction: { ...native, extension: [extension] } }, input),
            { code: 'INVALID_RESPONSE' });
        for (const key of ['meta', 'extraction', 'extension']) {
            const accessor = Object.defineProperty({ ...saved }, key, { enumerable: true, get() { assert.fail('Unexpected getter'); } });
            assert.throws(() => provider.validateResult(accessor, input), { code: 'INVALID_RESPONSE' });
        }
    }
});

test('structured binding allocation errors preserve status and do not retry', async () => {
    let calls = 0;
    const provider = new CloudflareExtractionProvider({ transport: 'binding', maxRetries: 2, ai: { async run() {
        calls++; throw Object.assign(Error('private'), { status: 429, internalCode: 3036 });
    } } });
    await assert.rejects(provider.extract(request), { code: 'ALLOCATION_EXCEEDED', status: 429, upstreamCode: 3036, retryable: false });
    assert.equal(calls, 1);
});

test('extraction and saved-result validation use the request snapshot for model metadata', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const provider = new CloudflareExtractionProvider({ apiKey: 'fixture', accountId: 'account', fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body); await gate; return json(envelope(response(body)));
    } });
    const input = { ...request, documents: [pdf], model: '@cf/cloudflare/clairic-flash' };
    const pending = provider.extract(input);
    let reads = 0;
    Object.defineProperty(input, 'model', { get() { reads++; throw Error('caller changed after dispatch'); } });
    release();
    const saved = await pending;
    assert.equal(saved.meta.requestedModel, '@cf/cloudflare/clairic-flash');
    assert.equal(reads, 0);
    const protectedInput = new Proxy({ ...request, documents: [pdf], model: '@cf/cloudflare/clairic-flash' }, {
        get(target, key, receiver) {
            if (key === 'model') assert.fail('Read the model from outside the snapshot');
            return Reflect.get(target, key, receiver);
        },
    });
    assert.deepEqual(provider.validateResult(saved, protectedInput), saved);
});

test('extraction batches preserve caller model selectors in ordered diagnostics', async () => {
    const { provider, calls } = fixture();
    const inputs = [{ fields, documents: [pdf], model: '@cf/cloudflare/clairic-flash' }, { ...request, model: 'clairic' }, request];
    const results = await extractBatch(provider, inputs, { concurrency: 2 });
    assert(results.every(row => row.ok));
    assert.deepEqual(results.map(row => row.result.meta.requestedModel), ['@cf/cloudflare/clairic-flash', 'clairic', 'clairic']);
    assert.deepEqual(results.map(row => row.result.meta.resolvedModel), ['clairic-flash', 'clairic', 'clairic']);
    assert.deepEqual(calls.find(call => call.input.model === 'clairic-flash').input.documents, [pdf]);
    assert.equal(inputs[0].model, '@cf/cloudflare/clairic-flash');
    assert(!Object.isFrozen(inputs[0]));
});

test('extraction batches honor class defaults and disabled fallback before dispatch', async () => {
    const sent = [];
    class Extractor {
        get fallbackModel() { return 'vendor/fallback'; }
        get allowModelFallback() { return false; }
        validate(input) { return input; }
        async extract(input) { sent.push(input.model); }
    }
    const provider = new Extractor();
    await assert.rejects(extractBatch(provider, [request]), { code: 'VALIDATION_ERROR' });
    assert.deepEqual(sent, []);
    provider.defaultModel = 'vendor/default';
    await extractBatch(provider, [request, { ...request, model: 'vendor/explicit' }], { concurrency: 1 });
    assert.deepEqual(sent, ['vendor/default', 'vendor/explicit']);
});

test('custom extraction batches reject incompatible or replaced IDs before any row is dispatched', async () => {
    const sent = [];
    const provider = { kind: 'extraction', name: 'custom',
        validate(input) {
            if (input.model === 'project/mutated') input.model = 'project/other';
            return input.model === 'project/replaced' ? { ...input, model: 'project/other' } : input;
        },
        async extract(input) { sent.push(input.model); },
    };
    const valid = { ...request, model: 'project/a' };
    for (const [model, code] of [['clairic', 'CONFIGURATION_ERROR'], ['project/mutated', 'VALIDATION_ERROR'],
        ['project/replaced', 'VALIDATION_ERROR']]) {
        await assert.rejects(extractBatch(provider, [valid, { ...request, model }]), { code });
    }
    await assert.rejects(extractBatch({ ...provider, allowModelFallback: false }, [request]), { code: 'VALIDATION_ERROR' });
    assert.deepEqual(sent, []);
    await extractBatch(provider, [valid]);
    assert.deepEqual(sent, ['project/a']);
    const opaque = { ...provider, validate: input => ({ ...input, model: 'internal' }), extract: async input => input };
    assert.deepEqual((await extractBatch(opaque, [{ documentId: 7 }]))[0].result, { documentId: 7 });
});

test('validated Cloudflare snapshots retain the original selector and default through batch and saved replay', async () => {
    const { provider } = fixture();
    const implicit = provider.validate(request);
    const explicit = provider.validate({ ...request, model: '@cf/cloudflare/clairic' });
    const rows = await extractBatch(provider, [implicit, explicit]);
    assert.deepEqual(rows.map(row => [row.result.meta.modelOrigin, row.result.meta.requestedModel]),
        [['default', 'clairic'], ['request', '@cf/cloudflare/clairic']]);
    assert.deepEqual(provider.validateResult(rows[1].result, explicit), rows[1].result);
});

test('extraction replay and batches interpret validated requests in the receiving client', async () => {
    const input = { state: 'Invoice', fields: { text: { type: 'text' } } };
    const { provider: source } = fixture();
    const { provider: cloud } = fixture({ model: '@cf/cloudflare/clairic-flash' });
    const external = new OpenRouterExtractionProvider({ protocol: 'alpha', apiKey: 'fixture', fallbackModel: 'vendor/own',
        fetchImpl: async (_, init) => json(response(JSON.parse(init.body))) });
    const implicit = source.validate(input);
    for (const [client, snapshot, expected] of [
        [cloud, implicit, 'clairic-flash'],
        [cloud, external.validate(input), 'clairic-flash'],
        [external, implicit, 'vendor/own'],
    ]) {
        const saved = await client.extract(snapshot);
        const [row] = await extractBatch(client, [snapshot]);
        for (const result of [saved, row.result]) {
            assert.equal(result.meta.resolvedModel, expected);
            assert.deepEqual(client.validateResult(result, snapshot), result);
        }
    }
    const custom = { defaultModel: 'local', validate: value => value, extract: async value => value.model };
    assert.equal((await extractBatch(custom, [implicit]))[0].result, 'local');
    const explicit = source.validate({ ...input, model: 'clairic' });
    await assert.rejects(extractBatch(custom, [explicit]), { code: 'CONFIGURATION_ERROR' });
    await assert.rejects(cloud.extract(explicit), { code: 'VALIDATION_ERROR' });
});

test('Clairic replay enforces live model ownership even when saved metadata agrees with the response', async () => {
    let reported = 'clairic';
    const { provider } = fixture({}, data => ({ ...data, model: reported }));
    const saved = await provider.extract(request);
    for (reported of ['gemini-decision-2', ' models/gemini-decision-2 ', 'jev-1.16.0', 'luna', ' luna ']) {
        await assert.rejects(provider.extract(request), { code: 'INVALID_RESPONSE' });
        const extraction = { ...saved.extraction, model: reported };
        for (const reportedModel of [reported, undefined]) {
            const meta = { ...saved.meta, reportedModel };
            if (reportedModel === undefined) delete meta.reportedModel;
            assert.throws(() => provider.validateResult({ extraction, meta }, request), { code: 'INVALID_RESPONSE' });
        }
    }
});

test('replay accepts the short configured ID saved for a qualified Clairic alias before modelOrigin', async () => {
    for (const id of ['clairic', 'clairic-flash']) {
        const model = '@cf/cloudflare/' + id;
        const { provider } = fixture({ model });
        const current = await provider.extract(request);
        const { modelOrigin, modelSource, reportedModel, ...transport } = current.meta;
        const legacy = { ...current, meta: { ...transport, requestedModel: id } };
        assert.deepEqual(provider.validateResult(legacy, request), legacy);
        assert.deepEqual(provider.validateResult(current, request), current);
        assert.throws(() => provider.validateResult(legacy, { ...request, model }), { code: 'INVALID_RESPONSE' });
        assert.throws(() => provider.validateResult({ ...legacy, meta: { ...legacy.meta, modelOrigin } }, request),
            { code: 'INVALID_RESPONSE' });
    }
});

test('custom extraction defaults resolve before environment permission is consulted', async () => {
    const original = process.env.DECISION_ALLOW_MODEL_FALLBACK;
    try {
        process.env.DECISION_ALLOW_MODEL_FALLBACK = 'invalid';
        const provider = { validate: input => input, extract: async input => input.model, defaultModel: 'project/a' };
        assert.equal((await extractBatch(provider, [request]))[0].result, 'project/a');
        await assert.rejects(extractBatch({ ...provider, defaultModel: undefined, fallbackModel: 'project/b' }, [request]),
            { code: 'CONFIGURATION_ERROR' });
    } finally {
        if (original === undefined) delete process.env.DECISION_ALLOW_MODEL_FALLBACK;
        else process.env.DECISION_ALLOW_MODEL_FALLBACK = original;
    }
});
