// Extraction requests retain upstream fields and assets across common and native calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExtractionProvider, extractBatch } from '../src/extraction/index.mjs';
import { prepareOpenRouterExtraction } from '../src/extraction/openrouter.mjs';
import { image, asset } from './jev-fixtures.mjs';

const fields = { name: { type: 'text' } };
const webpBytes = Buffer.alloc(30);
webpBytes.write('RIFF'); webpBytes.writeUInt32LE(22, 4); webpBytes.write('WEBPVP8X', 8); webpBytes.writeUInt32LE(10, 16);
const webp = { type: 'image', format: 'webp', data_base64: webpBytes.toString('base64') };
const pdf = { type: 'document', format: 'pdf', data_base64: btoa('%PDF-1.7\nfixture') };
const native = (request, model = 'cloudflare/clairic') => prepareOpenRouterExtraction({ model, fields, ...request });

test('asset-only extraction accepts omitted/empty state and does not require references', () => {
    for (const state of [undefined, '']) {
        const request = { ...(state === undefined ? {} : { state }), assets: { photo: asset, second: webp } };
        const snapshot = structuredClone(request);
        const prepared = native(request);
        assert.equal(prepared.state, state);
        assert.equal(Object.keys(prepared.assets).length, 2);
        assert.deepEqual(request, snapshot);
    }
    assert.throws(() => native({}), { code: 'VALIDATION_ERROR' });
    assert.throws(() => native({ state: null, assets: { photo: asset } }));
    native({ state: 'Read the invoice', assets: { photo: asset } });
});

test('field, asset and reference support is decided upstream for existing and unfamiliar IDs', async () => {
    for (const model of ['scaledown/extract', 'vendor/future']) {
        const request = { state: 'Read file', assets: { file: pdf, photo: webp },
            fields: { date: { type: 'date', unit: 'label', null_threshold: 0 } }, reference_date: '2026-11-13' };
        let calls = 0;
        const provider = createExtractionProvider({ type: 'openrouter-extraction', protocol: 'alpha', model, apiKey: 'fixture',
            fetchImpl: async (_url, init) => {
                calls++;
                const body = JSON.parse(init.body);
                assert.deepEqual(body, { ...request, model, provider: { allow_fallbacks: false } });
                return Response.json({}, { status: 400 });
            } });
        await assert.rejects(provider.createExtraction(request), { code: 'HTTP_ERROR', status: 400, source: 'provider' });
        assert.equal(calls, 1);
    }
});

test('endpoint-wide field grammar applies to every extraction ID', () => {
    for (const model of ['cloudflare/clairic', 'vendor/future']) {
        native({ state: 'Evidence', fields: { q: { type: 'list', items: 'number', integer: true, unit: 'USD', null_threshold: 0 } } }, model);
        for (const q of [{ type: 'list', items: 'text', integer: true }, { type: 'text', integer: true },
            { type: 'number', decimals: 7 }, { type: 'forecast', min: 0, max: 1, horizon: 65, interval: 'day' }]) {
            assert.throws(() => native({ state: 'Evidence', fields: { q } }, model), { code: 'VALIDATION_ERROR' });
        }
    }
});

test('common image-only extraction, WebP and optional spans survive batches and saved validation', async () => {
    const bodies = [];
    const provider = createExtractionProvider({ type: 'openrouter-extraction', model: 'cloudflare/clairic', apiKey: 'fixture',
        fetchImpl: async (_url, init) => {
            bodies.push(JSON.parse(init.body));
            return Response.json({ model: 'served', answers: { names: { type: 'multi_extract_text', value: ['Ada', 'Lin'], spans: [null, [0, 3]], source: 'image', spell_confidence: 0.93751 } },
                usage: { input_tokens: 1, output_tokens: 0 }, state_text: null });
        } });
    const request = { images: [image, 'data:image/webp;base64,' + webp.data_base64], fields: { names: { type: 'list', items: 'text', unit: 'label' } } };
    const snapshot = structuredClone(request);
    const validated = provider.validate(request);
    const result = await provider.extract(validated);
    assert.equal(bodies[0].state, undefined);
    assert.equal(Object.keys(bodies[0].assets).length, 2);
    assert.equal(result.extraction.answers.names.spell_confidence, 0.93751);
    assert.deepEqual(provider.validateResult(JSON.parse(JSON.stringify(result)), validated), result);
    assert.equal((await extractBatch(provider, [validated]))[0].ok, true);
    assert.deepEqual(request, snapshot);
    const withText = { ...request, state: 'Read the receipts' };
    await provider.extract(withText);
    assert(bodies.at(-1).state.includes('__decision_bridge_image_0__'));
    assert.deepEqual(provider.validate(validated), validated);
});
