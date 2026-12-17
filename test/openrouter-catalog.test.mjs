// Deterministic discovery and inference through both native routers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBridge, createProvider, noul } from '../src/index.mjs';
import { createExtractionProvider } from '../src/extraction/index.mjs';
import { createDecisionRouter, createExtractionRouter, evaluateRoutedBatch, extractRoutedBatch } from '../src/routing/index.mjs';
import { image } from './jev-fixtures.mjs';

const questions = { q: noul('Is there speech?') };
const request = { input: [{ type: 'text', text: 'Listen' }, { type: 'audio', dataUrl: 'data:audio/wav;base64,YQ==' }], questions };
const standard = 'cloudflare/clef';
const omni = 'cloudflare/clef-omni';
const usage = { input_tokens: 1, output_tokens: 0 };
const card = (id, ...inputs) => ({ id, architecture: { input_modalities: inputs } });
const cards = [card(standard, 'text', 'image'), card(omni, 'text', 'audio')];
const reply = model => Response.json({ model, answers: { q: { type: 'noul', noul: 0.75 } }, usage });

function fixture(auto = {}, list = () => Response.json({ data: cards }), infer = reply) {
    const calls = [];
    const fetchImpl = async (url, init) => {
        if (init.method === 'GET') {
            calls.push(new URL(url).searchParams.get('output_modalities'));
            return list(init);
        }
        const { model } = JSON.parse(init.body);
        calls.push(model);
        return infer(model);
    };
    const route = model => ({ model, config: { type: 'openrouter-decisions', apiKey: 'fixture-private', fetchImpl } });
    const routes = {
        auto: { policy: 'deterministic', candidates: ['a', 'b'], priority: ['a', 'b'], ...auto },
        a: route(standard), b: route(omni),
    };
    return { calls, routes, router: () => createDecisionRouter({ defaultRoute: 'auto', routes }) };
}

test('automatic audio routing refreshes at eight hours, while explicit models and routes bypass the catalog', async t => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    let data = cards;
    const f = fixture({}, () => Response.json({ data }));
    const router = f.router();
    const bridge = createBridge({ provider: createProvider(f.routes.a.config) });
    assert.equal(bridge.getCapabilities().capabilityScope, 'adapter');
    assert.equal(router.inspect(request).outcome, 'unresolved');
    await assert.rejects(evaluateRoutedBatch(router, [request, {}]));
    assert.deepEqual(f.calls, []);
    const result = await router.evaluate(request);
    const { candidates, selectedRoute } = result.meta.routing;
    assert.equal(selectedRoute, 'b');
    assert.deepEqual(candidates[0].catalog, { freshness: 'fresh', inputs: 'mismatch' });
    assert.equal(candidates[0].status, 'unsupported');
    assert.equal(candidates[1].modelSupport, 'unverified');
    assert.equal(router.inspect(request).selectedRoute, 'b');
    await router.evaluate(request, { route: 'a' });
    await router.evaluate({ ...request, model: standard });
    data = [card(standard, 'text', 'audio'), cards[1]];
    now += 28800000 - 1;
    await router.evaluate(request);
    now++;
    assert.equal(router.inspect(request).outcome, 'unresolved');
    const rows = await evaluateRoutedBatch(router, [request, request, request]);
    assert(rows.every(row => row.ok && row.result.meta.routing.selectedRoute === 'a'));
    assert.deepEqual(f.calls, ['decisions', omni, standard, standard, omni, 'decisions', standard, standard, standard]);
});

test('failed discovery backs off, preserves stale positive hints and never excludes on stale omissions', async t => {
    let now = Date.now(), failed = true;
    t.mock.method(Date, 'now', () => now);
    const f = fixture({ openRouterCatalog: { ttlMs: 10 } }, () => failed
        ? Response.json({ error: 'private' }, { status: 503 }) : Response.json({ data: cards }));
    const router = f.router();
    assert.equal((await router.evaluate(request)).meta.routing.selectedRoute, 'a');
    failed = false;
    now += 29999;
    assert.equal(router.inspect(request).routes[0].catalog.freshness, 'missing');
    await router.evaluate(request);
    now++;
    await router.evaluate(request);
    now += 10;
    failed = true;
    const result = await router.evaluate(request);
    assert.deepEqual(result.meta.routing.candidates.map(c => c.catalog),
        [{ freshness: 'stale', inputs: 'unknown' }, { freshness: 'stale', inputs: 'match' }]);
    await router.evaluate(request, { candidates: ['a'] });
    assert.deepEqual(f.calls, ['decisions', standard, standard, 'decisions', omni, 'decisions', omni, standard]);
    assert(!JSON.stringify(result.meta.routing).includes('private'));
});

test('missing, conflicting and unusable cards yield unknown; all fresh mismatches prevent dispatch', async () => {
    for (const data of [[], [card(standard)], [card(standard, 'future-input')], [card(standard, 'text'), card(standard, 'audio')],
        [{ ...card(standard, 'text'), endpoints: ['/api/alpha/extractions'] }]]) {
        const f = fixture({}, () => Response.json({ data: [...data, cards[1]] }));
        const result = await f.router().evaluate(request);
        assert.equal(result.meta.routing.candidates[0].catalog.inputs, 'unknown');
        assert.deepEqual(f.calls, ['decisions', omni]);
    }
    const f = fixture({}, () => Response.json({ data: [cards[0], card(omni, 'audio')] }));
    await assert.rejects(f.router().evaluate(request), { code: 'NO_ELIGIBLE_ROUTE' });
    assert.deepEqual(f.calls, ['decisions']);
});

test('disabled discovery, opaque state and System One remain local until inference', async () => {
    for (const mode of ['disabled', 'opaque', 'systemone']) {
        const f = fixture(mode === 'disabled' ? { openRouterCatalog: false } : {});
        if (mode === 'systemone') f.routes.a.config.api = f.routes.b.config.api = 'systemone';
        const input = mode === 'opaque' ? { state: { evidence: [1, 2] }, questions } : request;
        const result = await f.router().evaluate(input);
        assert.equal(result.meta.routing.selectedRoute, 'a');
        assert.deepEqual(f.calls, [standard]);
    }
});

test('credentials, origin, transport and router lifetime isolate discovery', async () => {
    for (const setting of ['apiKey', 'baseURL', 'fetchImpl']) {
        const f = fixture();
        const config = f.routes.b.config;
        const fetch = config.fetchImpl;
        config[setting] = { apiKey: 'different-key', baseURL: 'https://other.example', fetchImpl: (...args) => fetch(...args) }[setting];
        await f.router().evaluate(request);
        assert.deepEqual(f.calls, ['decisions', 'decisions', omni]);
    }
    const f = fixture();
    Object.assign(f.routes.b.config, { timeoutMs: 30000, maxResponseBytes: 8 * 1024 * 1024 });
    await f.router().evaluate(request);
    await f.router().evaluate(request);
    assert.deepEqual(f.calls, ['decisions', omni, 'decisions', omni]);
});

test('automatic discovery keeps identifiable cards and a wholly malformed refresh retains stale evidence', async t => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    let data = [null, { id: ' ' }, ...cards];
    const f = fixture({ openRouterCatalog: { ttlMs: 10 } }, () => Response.json({ data }));
    await assert.rejects(createProvider(f.routes.a.config).listModels(), { code: 'INVALID_RESPONSE' });
    const router = f.router();
    assert.equal((await router.evaluate(request)).meta.routing.selectedRoute, 'b');
    now += 10;
    data = [{ id: 42 }];
    const result = await router.evaluate(request);
    assert.deepEqual(result.meta.routing.candidates[1].catalog, { freshness: 'stale', inputs: 'match' });
    assert.equal(result.meta.routing.selectedRoute, 'b');
});

test('opaque instructions and rubric values prevent a match without hiding a known mismatch', async () => {
    const router = fixture().router();
    const embedded = [{ type: 'image_url', image_url: { url: image } }];
    for (const q of [noul(embedded), noul('Compare', { true: embedded })]) {
        const input = { ...request, questions: { q } };
        const result = await router.evaluate(input);
        assert.deepEqual(result.meta.routing.candidates.map(item => item.catalog.inputs), ['mismatch', 'unknown']);
        assert.equal(router.inspect(input).routes[1].catalog.inputs, 'unknown');
    }
});

test('a guaranteed System One winner needs no Decisions lookup, even with a cold cache', async () => {
    const f = fixture();
    f.routes.a.config.api = 'systemone';
    const router = f.router();
    assert.equal(router.inspect(request).selectedRoute, 'a');
    assert.equal((await router.evaluate(request)).meta.routing.selectedRoute, 'a');
    assert.deepEqual(f.calls, [standard]);
    assert.equal(router.inspect(request, { candidates: ['b'] }).outcome, 'unresolved');
    await router.evaluate(request, { candidates: ['b'] });
    assert.deepEqual(f.calls, [standard, 'decisions', omni]);
});

test('cancelling the last waiter aborts discovery without delaying the next refresh', async () => {
    const started = Promise.withResolvers();
    const controller = new AbortController();
    let heldSignal;
    const f = fixture({}, ({ signal }) => {
        if (heldSignal) return Response.json({ data: cards });
        heldSignal = signal;
        started.resolve();
        return new Promise(() => {});
    });
    const router = f.router();
    const pending = router.evaluate(request, { signal: controller.signal });
    await started.promise;
    controller.abort();
    await assert.rejects(pending, { code: 'ABORTED' });
    assert.equal(heldSignal.aborted, true);
    await router.evaluate(request);
    assert.deepEqual(f.calls, ['decisions', 'decisions', omni]);
});

test('selection and failover pin the same evidence across expiry, retaining unknown alternates', async t => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const f = fixture({ openRouterCatalog: { ttlMs: 100 }, failover: { routes: ['a'], maxAttempts: 2 } },
        () => Response.json({ data: [cards[1]] }), model => {
            now += 100;
            return model === omni ? Response.json({}, { status: 503 }) : reply(model);
        });
    const result = await f.router().evaluate(request);
    assert.equal(result.meta.routing.method, 'failover');
    assert.deepEqual(f.calls, ['decisions', omni, standard]);
});

test('extraction discovery retains cards; automatic batches check inputs independently of field support', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
        if (init.method === 'GET') {
            calls.push(new URL(url).searchParams.get('endpoints'));
            return Response.json({ data: [card('vendor/a', 'text'), card('vendor/b', 'image')], total_count: 2 });
        }
        const { model, questions } = JSON.parse(init.body);
        calls.push(model);
        assert.equal(questions.value.criteria.unit, 'USD');
        return Response.json({ model, answers: { value: { type: 'extract_number', value: 42 } }, usage });
    };
    const config = { type: 'openrouter-extraction', apiKey: 'fixture', fetchImpl };
    const provider = createExtractionProvider({ ...config, model: 'vendor/a' });
    const list = await provider.listModels();
    assert.equal(list.total_count, 2);
    assert(Object.isFrozen(list.models[1].architecture.input_modalities));
    const router = createExtractionRouter({ defaultRoute: 'auto', routes: {
        auto: { policy: 'deterministic', candidates: ['a', 'b'], priority: ['a'] },
        a: { provider, operation: 'extraction' }, b: { model: 'vendor/b', config },
    } });
    const input = { images: [image], fields: { value: { type: 'number', unit: 'USD' } } };
    const rows = await extractRoutedBatch(router, [input, input]);
    assert(rows.every(row => row.ok && row.result.meta.routing.selectedRoute === 'b'));
    assert.deepEqual(calls, ['/api/alpha/extractions', '/api/alpha/extractions', 'vendor/b', 'vendor/b']);
});

test('different protocols have independent catalog evidence even on the same origin and account', async () => {
    const f = fixture();
    f.routes.b.config.protocol = 'alpha';
    const router = f.router();
    await router.evaluate(request);
    await router.evaluate(request);
    assert.deepEqual(f.calls, ['decisions', 'decisions', omni, omni]);
});
