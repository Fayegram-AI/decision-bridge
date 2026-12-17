import test from 'node:test';
import assert from 'node:assert/strict';
import { CloudflareExtractionProvider, OpenRouterExtractionProvider, validateExtractionRequest } from '../src/extraction/index.mjs';
import { createExtractionRouter } from '../src/routing/index.mjs';
import { image } from './decisions-fixtures.mjs';
import { envelope, json } from './cloudflare-fixtures.mjs';

const row = { type: 'object', properties: { label: { type: 'text' }, amount: { type: 'number' } } };
const fields = {
    total: { type: 'compute', decimals: 2, unit: 'USD', null_threshold: 0.5 },
    paid: { type: 'boolean', nullable: false }, status: { type: 'enum', enum: [null, 'paid', 9] },
    first: row, rows: { type: 'list', items: row, max_items: 2 },
    printed: { type: 'number', source_only: true },
};
const input = { state: 'Paid invoice. Service 4, materials 5, total USD 9.00.', fields };
const service = { label: 'Service', amount: 4 };
const answers = {
    total: { type: 'compute', value: 9, guess: 9 },
    paid: { type: 'boolean', value: true, valid: true, complete: true, decoder: 'generated' },
    status: { type: 'enum', value: 'paid' }, first: { type: 'object', value: service },
    rows: { type: 'list', value: [service, { label: 'Materials', amount: 5 }], spans: [null, null],
        property_spans: [{ label: [14, 21], amount: null }, {}], extension: { retained: true } },
    printed: { type: 'number', value: 9, printed_value: 'USD 9.00', confidence: 0.975321 },
};
const native = { model: 'reported-model', answers, truncated: false, usage: { input_tokens: 120, output_tokens: 13 } };
const embedded = { content_type: 'image/png', base64: image.split(',')[1] };

test('both Clairic selectors forward structured fields and explicit rotation over REST and binding', async () => {
    for (const model of ['clairic', 'clairic-flash']) {
        const request = { ...input, model: '@cf/cloudflare/' + model, images: [{ ...embedded, rotation: 0 }] };
        const expected = { ...request, model };
        const rest = new CloudflareExtractionProvider({ apiKey: 'fixture', accountId: 'account', fetchImpl: async (url, init) => {
            assert.ok(String(url).endsWith('/ai/run/@cf/cloudflare/' + model));
            assert.deepEqual(JSON.parse(init.body), expected);
            return json(envelope(native));
        } });
        const binding = new CloudflareExtractionProvider({ transport: 'binding', ai: { async run(id, body) {
            assert.equal(id, request.model); assert.deepEqual(body, expected); return json(native);
        } } });
        for (const provider of [rest, binding]) {
            const result = await provider.extract(request);
            assert.deepEqual(result.extraction, native);
            assert.equal(result.meta.requestedModel, request.model);
            assert.equal(result.meta.resolvedModel, model);
            assert.deepEqual(provider.validateResult(result, request), result);
        }
    }
});

test('field constraints and row properties are type-specific', () => {
    const validate = field => validateExtractionRequest({ state: 'test', fields: { f: field } });
    for (const field of [
        { type: 'text', minLength: 0, maxLength: 12, pattern: '^[a-z]+$', enum: ['paid'], knowledge: false },
        { type: 'number', minimum: -1, maximum: 10, exclusiveMinimum: -2, exclusiveMaximum: 11, knowledge: true },
        { type: 'list', items: 'text', knowledge: true, max_items: 0 }, { type: 'list', items: 'date', source_only: true },
        { type: 'date', source_only: false, null_threshold: 1 }, { type: 'compute', nullable: true, integer: true },
        { type: 'object', properties: { flag: { type: 'boolean' }, status: { type: 'enum', enum: [true, 'true'] } } },
    ]) assert.deepEqual(validate(field).fields.f, field);
    for (const field of [
        { type: 'object', properties: {} }, { type: 'object', properties: { child: row } },
        { type: 'list', items: { type: 'number' } }, { type: 'list', items: row, unit: 'USD' },
        { type: 'object', properties: { ['x'.repeat(65)]: { type: 'text' } } },
        { type: 'object', properties: { status: { type: 'enum' } } },
        { type: 'number', source_only: true, knowledge: true }, { type: 'date', source_only: true, null_threshold: 0.5 },
        { type: 'compute', nullable: false }, { type: 'compute', null_threshold: 0 }, { type: 'compute', decimals: 7 },
        { type: 'enum', enum: [] }, { type: 'boolean', enum: [true] }, { type: 'number', maximum: '9' },
        { type: 'text', minLength: -1 }, { type: 'text', pattern: 17 }, { type: 'list', items: 'text', max_items: 0.5 },
    ]) assert.throws(() => validate(field), { code: 'VALIDATION_ERROR' });
});

test('image-only extraction enforces decoded boundaries and clockwise rotations before dispatch', async () => {
    const bytes = size => {
        const buffer = Buffer.alloc(size);
        Buffer.from(embedded.base64, 'base64').copy(buffer);
        return { ...embedded, base64: buffer.toString('base64') };
    };
    const MiB = 1024 * 1024;
    const four = bytes(4 * MiB);
    const provider = new CloudflareExtractionProvider({ accountId: 'account', apiKey: 'fixture', maxRequestBytes: 16 * MiB,
        fetchImpl: () => assert.fail('Unexpected dispatch') });
    const request = images => ({ fields: { label: { type: 'text' } }, images });
    assert.doesNotThrow(() => provider.validate(request([four, four])));
    assert.doesNotThrow(() => provider.validate(request([four, four, embedded])));
    for (const images of [[bytes(4 * MiB + 1)], [four, four, four]]) {
        await assert.rejects(provider.extract(request(images)), { code: 'REQUEST_TOO_LARGE' });
    }
    for (const rotation of [0, 90, 180, 270]) {
        assert.equal(provider.validate(request([{ ...embedded, rotation }])).images[0].rotation, rotation);
    }
    assert.equal(Object.hasOwn(provider.validate(request([embedded])).images[0], 'rotation'), false);
    for (const rotation of [360, -90, '90', null]) {
        await assert.rejects(provider.extract(request([{ ...embedded, rotation }])), { code: 'VALIDATION_ERROR' });
    }
});

test('Clairic preflight checks calendar grids, rounding and generated forecast names before transport', async () => {
    const provider = new CloudflareExtractionProvider({ transport: 'binding', ai: { run: () => assert.fail('Unexpected dispatch') } });
    const estimate = { type: 'estimate', min: 0, max: 10 };
    const dates = { type: 'estimate', min: '2024-02-28', max: '2024-03-01' };
    const forecast = { ...estimate, type: 'forecast', horizon: 1 };
    const request = (field, extra = {}) => ({ state: 'invoice', fields: { q: field }, ...extra });
    for (const input of [
        request({ ...estimate, type: 'forecast' }),
        { state: 'invoice', fields: { q: forecast, 'q.1': { type: 'text' } } },
        request({ ...estimate, max: 0 }), request({ ...estimate, step: 11 }), request({ ...estimate, step: 'month' }),
        request({ ...estimate, max: 1000001, step: 1 }), request({ ...dates, step: 0.5 }),
        request({ ...dates, max: '2024-02-29', step: 'month' }), request({ ...dates, min: '2023-02-29' }),
        request(estimate, { reference_date: '2026-02-31' }), request(estimate, { reference_date: '0000-01-01' }),
        request({ type: 'compute', integer: true, decimals: 1 }),
        request({ type: 'text', minLength: 5, maxLength: 2 }),
        request({ type: 'number', minimum: 1, exclusiveMaximum: 1 }),
        request({ type: 'object', properties: { n: { type: 'number', minimum: 3, maximum: 2 } } }),
        request({ type: 'list', items: 'number', integer: true, decimals: 2 }),
        request({ type: 'list', items: { type: 'object', properties: { n: { type: 'number', integer: true, decimals: 1 } } } }),
    ]) await assert.rejects(provider.extract(input), { code: 'VALIDATION_ERROR' });
    for (const input of [request({ ...dates, step: 2 }, { reference_date: '2024-02-29' }),
        request({ ...dates, step: 'month' }), request({ ...estimate, max: 1000000, step: 1 }),
        request({ type: 'number', integer: true, decimals: 0 }),
        request({ type: 'number', minimum: 1, maximum: 1, exclusiveMinimum: 0 }),
        { state: 'invoice', fields: { q: forecast, 'q.2': { type: 'text' } } },
    ]) assert.doesNotThrow(() => provider.validate(input));
});

test('REST checks top-level enum choices independently of binding requests and nested fields', () => {
    const request = field => ({ state: 'test', fields: { q: field } });
    for (const value of [false, { n: 1 }, [1]]) {
        const input = request({ type: 'enum', enum: [value] });
        assert.throws(() => validateExtractionRequest(input), { code: 'UNSUPPORTED_CAPABILITY' });
        assert.doesNotThrow(() => validateExtractionRequest(input, { transport: 'binding' }));
    }
    assert.doesNotThrow(() => validateExtractionRequest(request({ type: 'enum', enum: ['paid', -0, null] })));
    assert.doesNotThrow(() => validateExtractionRequest(request({ type: 'object', properties: { q: { type: 'enum', enum: [false] } } })));
});

test('replay checks provider, selector and answers independently of current dispatch budgets', async () => {
    const provider = new CloudflareExtractionProvider({ apiKey: 'fixture', accountId: 'account', maxRequestBytes: 16,
        fetchImpl: () => assert.fail('Unexpected dispatch') });
    const old = { fields: { paid: { type: 'text' } }, images: Array(5).fill(image) };
    const meta = { provider: provider.name, requestedModel: 'clairic', resolvedModel: 'clairic', attempts: 1, durationMs: 1 };
    const legacy = { extraction: { ...native, answers: { paid: { type: 'text', value: 'paid' } } }, meta };
    assert.deepEqual(provider.validateResult(legacy, old), legacy);
    const dated = { ...old, reference_date: '2026-02-31' };
    assert.deepEqual(provider.validateResult(legacy, dated), legacy);
    await assert.rejects(provider.extract(old));
    const result = { extraction: { ...native, truncated: true, answers: { ...answers,
        paid: { type: 'boolean', value: null, valid: false, complete: false, failure_reason: 'not_in_source' } } }, meta };
    assert.deepEqual(provider.validateResult(result, input), result);
    for (const wrong of [{ ...meta, provider: 'openrouter-extraction' }, { ...meta, requestedModel: 'clairic-flash' },
        { ...meta, resolvedModel: 'clairic-flash' }]) {
        assert.throws(() => provider.validateResult({ ...result, meta: wrong }, input), { code: 'INVALID_RESPONSE' });
    }
    for (const [key, value] of [['total', '9'], ['status', '9'], ['first', {}], ['rows', ['Service']]]) {
        const wrong = { ...answers, [key]: { ...answers[key], value } };
        assert.throws(() => provider.validateResult({ meta, extraction: { ...native, answers: wrong } }, input), { code: 'INVALID_RESPONSE' });
    }
    const structuredChoice = { state: 'test', fields: { choice: { type: 'enum', enum: [{ a: -0, b: true }, false] } } };
    const response = { meta, extraction: { ...native, answers: { choice: { type: 'enum', value: { b: true, a: 0 } } } } };
    assert.deepEqual(provider.validateResult(response, structuredChoice), response);
});

test('mixed-provider inspection excludes OpenRouter for structured fields and for rotation alone', () => {
    const noDispatch = () => assert.fail('Inspection must be offline');
    const cf = new CloudflareExtractionProvider({ apiKey: 'fixture', accountId: 'account', fetchImpl: noDispatch });
    const or = new OpenRouterExtractionProvider({ apiKey: 'fixture', model: 'cloudflare/clairic', fetchImpl: noDispatch });
    const router = createExtractionRouter({ defaultRoute: 'auto', routes: {
        auto: { policy: 'deterministic', candidates: ['cf', 'or'], rules: [{ effect: 'prefer', when: { fieldTypes: ['compute'] }, routes: ['cf'] }] },
        cf: { operation: 'extraction', provider: cf }, or: { operation: 'extraction', provider: or },
    } });
    const portable = { state: 'invoice', fields: { label: { type: 'text' } } };
    assert.deepEqual(router.inspect(portable).eligible, ['cf', 'or']);
    for (const request of [input, { ...portable, images: [{ ...embedded, rotation: 180 }] }]) {
        assert.deepEqual(router.inspect(request).eligible, ['cf']);
        assert.throws(() => or.validate(request));
    }
});
