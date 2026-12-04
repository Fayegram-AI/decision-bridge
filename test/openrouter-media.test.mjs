// Offline endpoint-contract fixtures; media payloads are never fetched by the SDK.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProvider, createBridge, validateResult, noul } from '../src/index.mjs';
import { createDecisionRouter, evaluateRoutedBatch } from '../src/routing/index.mjs';
import { taskContext } from '../src/routing/context.mjs';
import { providerCapabilities } from '../src/capabilities.mjs';
import { image, asset } from './jev-fixtures.mjs';
import { runCli } from '../src/cli/main.mjs';
import { streams } from './support.mjs';

const questions = { q: noul('Present?') };
const usage = { input_tokens: 3, output_tokens: 0, cost: 0.123456 };
const reply = { model: 'served', answers: { q: { type: 'noul', noul: 0.876543, confidence: 0.765432 } }, usage };
const make = (model, fetchImpl = async () => Response.json(reply), extra = {}) => createProvider({
    type: 'openrouter-decisions', model, apiKey: 'fixture', fetchImpl, ...extra,
});
const input = [{ type: 'image', dataUrl: image }];
test('model IDs share the same encoder and do not require discovery', async () => {
    for (const model of ['heygen/heygen-decision-1', 'vendor/new-model']) {
        const parts = [...input, { type: 'audio', url: 'https://media.example/a.wav', mimeType: 'audio/wav' },
            { type: 'video', url: 'https://media.example/v.mp4', mimeType: 'video/mp4' }];
        const provider = make(model, async (url, init) => {
            assert.equal(new URL(url).pathname, '/api/alpha/decisions');
            const body = JSON.parse(init.body);
            assert.equal(body.model, model);
            assert.deepEqual(body.state, [{ type: 'image_url', image_url: { url: image } },
                { type: 'input_audio', input_audio: { data: parts[1].url, format: 'wav' } },
                { type: 'video_url', video_url: { url: parts[2].url } }]);
            return Response.json(reply);
        });
        assert.equal(providerCapabilities(provider, model).remoteAudio, true);
        assert.equal((await createBridge({ provider }).evaluate({ input: parts, questions })).answers.q.noul, 0.876543);
    }
});

test('inline media and documents retain order and signed HTTPS references', async () => {
    const remote = 'https://media.example/invoice.PDF?signature=secret%2Bvalue';
    const parts = [{ type: 'image', dataUrl: 'data:image/heic;base64,YQ==', detail: 'high' },
        { type: 'image', url: 'https://media.example/p.png?signed=secret' },
        { type: 'audio', dataUrl: 'data:audio/x-wav;base64,YQ==' },
        { type: 'video', dataUrl: 'data:video/mp4;base64,YQ==' },
        { type: 'video', url: 'https://media.example/p.mp4?signed=secret', mimeType: 'video/mp4' },
        ...['text/csv', 'application/pdf', 'application/vnd.oasis.opendocument.text', 'text/plain'].map(mime => ({ type: 'document', dataUrl: `data:${mime};base64,YQ==` })),
        { type: 'document', url: remote }];
    const original = structuredClone(parts);
    const provider = make('google/gemini-decision-1', async (_url, init) => {
        const state = JSON.parse(init.body).state;
        assert.deepEqual(state.slice(0, 5), [
            { type: 'image_url', image_url: { url: parts[0].dataUrl, detail: 'high' } },
            { type: 'image_url', image_url: { url: parts[1].url } },
            { type: 'input_audio', input_audio: { data: 'YQ==', format: 'wav' } },
            { type: 'video_url', video_url: { url: parts[3].dataUrl } },
            { type: 'video_url', video_url: { url: parts[4].url } },
        ]);
        assert.equal(state.at(-1).file.file_data, remote);
        return Response.json(reply);
    });
    const result = await createBridge({ provider }).evaluate({ input: parts, questions });
    assert.equal(result.meta.schemaVersion, 7);
    assert.equal(result.meta.openRouter.answers.q.confidence, 0.765432);
    assert.equal(result.meta.openRouter.usage.cost, 0.123456);
    assert.equal(validateResult(JSON.parse(JSON.stringify(result)), questions).answers.q.noul, 0.876543);
    assert.deepEqual(parts, original);
});

test('invalid wire parts and unencodable controls fail before dispatch', async () => {
    let calls = 0;
    const provider = make('vendor/new-model', async () => { calls++; return Response.json(reply); });
    for (const part of [{ type: 'image', dataUrl: image, resolution: 'high' },
        { type: 'video', dataUrl: 'data:video/mp4;base64,YQ==', resolution: 'low' },
        { type: 'audio', url: 'https://media.example/a', mimeType: 'audio/unknown' },
        { type: 'image', url: 'http://media.example/a.png' },
        { type: 'image', url: 'https://user:password@media.example/a.png' }]) {
        await assert.rejects(provider.evaluate({ input: [part], questions }));
    }
    for (const part of [{ type: 'input_audio', input_audio: { data: 'broken', format: 'wav' } },
        { type: 'file', file: { file_data: 'http://media.example/a' } },
        { type: 'image_url', image_url: { url: image, resolution: 'high' } },
        { type: 'video_url', video_url: { url: 'data:video/mp4;base64,YQ==', resolution: 'high' } }]) {
        await assert.rejects(provider.createDecision({ state: [part], questions }), { code: 'VALIDATION_ERROR' });
    }
    assert.equal(calls, 0);
});

test('the encoder preserves inline documents and whole-state files', async () => {
    for (const mime of ['application/pdf', 'image/png', 'image/jpeg', 'image/tiff']) {
        const file = 'data:' + mime + ';base64,YQ==';
        const provider = make('scaledown/classify-1', async (_url, init) => {
            assert.equal(JSON.parse(init.body).state[0].file.file_data, file);
            return Response.json(reply);
        });
        await provider.evaluate({ input: [{ type: 'document', dataUrl: file }], questions });
    }
    await make('google/gemini-decision-1').createDecision({ state: { type: 'file', file: { file_data: 'https://media.example/a.docx?signed=secret', filename: 'ignored' } }, questions });
});

test('native image placement, references and HTTPS URLs reach the selected upstream', async () => {
    const reference = 'photo'.repeat(300);
    const state = { nested: { type: 'image_url', image_url: { url: 'https://media.example/download?sig=token' } },
        caption: `Inspect ${reference} here` };
    const assets = { [reference]: asset };
    for (const model of ['typesafe/jev-1.14', 'vendor/new-model']) {
        const provider = make(model, async (_url, init) => {
            const body = JSON.parse(init.body);
            assert.deepEqual(body.state, state);
            assert.deepEqual(body.assets, assets);
            return Response.json(reply);
        });
        await provider.createDecision({ state, assets, questions });
    }
});

test('document MIME capabilities default custom providers to PDF and validate declarations', async () => {
    const provider = { name: 'custom', kind: 'decision', defaultModel: 'custom', evaluate() {},
        getCapabilities: () => ({ orderedInput: true, documents: true, maxDocuments: null }) };
    assert.deepEqual(providerCapabilities(provider).documentMimeTypes, ['application/pdf']);
    const bridge = createBridge({ provider });
    assert.doesNotThrow(() => bridge.validate({ input: [{ type: 'document', dataUrl: 'data:application/pdf;base64,YQ==' }], questions }));
    assert.throws(() => bridge.validate({ input: [{ type: 'document', dataUrl: 'data:text/csv;base64,YQ==' }], questions }), { code: 'UNSUPPORTED_CAPABILITY' });
    for (const value of [null, ['invalid'], ['text/csv', 'text/csv']]) {
        assert.throws(() => providerCapabilities({ getCapabilities: () => ({ documentMimeTypes: value }) }), { code: 'CONFIGURATION_ERROR' });
    }
});

test('routing document eligibility, batches and context preserve MIME while redacting media', async () => {
    let calls = 0;
    const request = { input: [{ type: 'document', dataUrl: 'data:text/csv;base64,YQ==' },
        { type: 'document', url: 'https://media.example/a.csv?signature=secret' }], questions };
    const router = createDecisionRouter({ defaultRoute: 'auto', routes: {
        auto: { policy: 'deterministic', candidates: ['direct', 'proxy'] },
        direct: { config: { type: 'gemini-decisions', apiKey: 'fixture', fetchImpl: async () => { throw Error('Invalid target'); } } },
        proxy: { provider: make('google/gemini-decision-1', async (_url, init) => {
            calls++;
            return init.method === 'GET'
                ? Response.json({ data: [{ id: 'google/gemini-decision-1', architecture: { input_modalities: ['file'] } }] })
                : Response.json(reply);
        }) },
    } });
    const inspection = router.inspect(request);
    assert.equal(inspection.outcome, 'unresolved');
    assert.equal(inspection.routes.find(route => route.id === 'proxy').modelSupport, 'unverified');
    assert.equal(calls, 0);
    assert((await evaluateRoutedBatch(router, [request, request])).every(row => row.ok));
    assert.equal(calls, 3);
    assert.equal(router.inspect(request).selectedRoute, 'proxy');
    assert.equal(router.inspect(request).routes[1].catalog.inputs, 'match');
    const context = JSON.stringify(taskContext(request, 'decision'));
    assert(context.includes('text/csv'));
    assert(!context.includes('secret') && !context.includes('media.example') && !context.includes('YQ=='));
});

test('Decisions discovery retains catalogue and model metadata through the SDK and CLI', async t => {
    const card = { id: 'vendor/model', endpoints: ['/api/alpha/decisions'], architecture: { input_modalities: ['text'] }, pricing: { prompt: '1' } };
    const metadata = { has_more: true, last_id: card.id, catalog_details: { region: 'fixture' } };
    const fetchCatalogue = async url => {
        const params = new URL(url).searchParams;
        assert.equal(params.get('endpoints'), '/api/alpha/decisions');
        assert.equal(params.has('output_modalities'), false);
        return Response.json({ data: [card], ...metadata });
    };
    const provider = make(card.id, fetchCatalogue, { api: 'decisions' });
    const expected = { ...metadata, models: [{ ...card, name: card.id }] };
    const list = await provider.listModels();
    assert.deepEqual(list, expected);
    assert(Object.isFrozen(list.catalog_details));
    assert.deepEqual(await createBridge({ provider }).listModels(), expected);

    t.mock.method(globalThis, 'fetch', fetchCatalogue);
    const io = streams();
    const code = await runCli(['models', '--provider', 'openrouter-decisions'], { ...io, env: { OPENROUTER_API_KEY: 'fixture' } });
    assert.equal(code, 0, io.error());
    assert.deepEqual(JSON.parse(io.output()), expected);
});

test('OpenRouter trims model IDs at dispatch and rejects invalid selectors without coercion', async () => {
    const padded = ' google/gemini-decision-1 ';
    let calls = 0, coerced = 0;
    const provider = make('google/gemini-decision-1', async (_url, init) => {
        calls++;
        assert.equal(JSON.parse(init.body).model, 'google/gemini-decision-1');
        return Response.json(reply);
    });
    assert.equal(provider.getCapabilities(padded).documents, true);
    const bridge = createBridge({ provider });
    const models = [{ toString() { coerced++; return 'synthetic'; } },
        { [Symbol.toPrimitive]() { coerced++; return 'synthetic'; } }, Symbol('invalid-model')];
    for (const model of models) assert.throws(() => bridge.validate({ model, state: 'Evidence', questions }), { code: 'VALIDATION_ERROR' });
    assert.equal(coerced, 0);
    const request = { model: padded, input: [{ type: 'document', dataUrl: 'data:text/csv;base64,YQ==' }], questions };
    bridge.validate(request);
    assert.equal(calls, 0);
    const result = await bridge.evaluate(request);
    assert.equal(result.meta.requestedModel, padded);
    assert.equal(result.meta.resolvedModel, 'google/gemini-decision-1');
    assert.equal(calls, 1);
});

test('OpenRouter CLI validates wire shapes offline and leaves model support unverified', async () => {
    const invoke = async (args, request) => {
        const io = streams(); io.stdin.end(JSON.stringify(request));
        const code = await runCli(args, { ...io, env: {} });
        return { code, output: io.output(), error: io.error() };
    };
    const args = ['validate', '-', '--provider', 'openrouter-decisions', '--model', 'google/gemini-decision-1'];
    const request = { input: [{ type: 'document', dataUrl: 'data:text/csv;base64,YQ==' }], questions };
    const validated = await invoke(args, request);
    assert.equal(validated.code, 0);
    assert.equal(JSON.parse(validated.output).modelSupport, 'unverified');
    assert.equal((await invoke([...args.slice(0, -1), 'cloudflare/clef'], request)).code, 0);
    const extraction = await invoke(['extraction', 'validate', '-', '--native', '--provider', 'openrouter-extraction', '--model', 'cloudflare/clairic'],
        { fields: { q: { type: 'text', unit: 'label' } }, assets: { photo: asset } });
    assert.equal(extraction.code, 0, extraction.error);
    assert.equal(JSON.parse(extraction.output).modelSupport, 'unverified');
});

test('Noul confidence metadata preserves reserved question names without changing probabilities', async () => {
    const provider = make('google/gemini-decision-1', async () => Response.json({ model: 'served', usage,
        answers: Object.fromEntries([['__proto__', { type: 'noul', noul: 0.123456, confidence: 0.654321 }]]) }));
    const result = await provider.evaluate({ state: 'Evidence', questions: Object.fromEntries([['__proto__', noul('Present?')]]) });
    assert.equal(result.answers.__proto__.noul, 0.123456);
    assert.equal(result.meta.openRouter.answers.__proto__.confidence, 0.654321);
});
