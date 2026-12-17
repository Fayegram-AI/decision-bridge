/** Verify actual provider payloads independently of route names and result labels. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBridge, createProvider, evaluateBatch, noul } from '../src/index.mjs';
import { createGenerativeProvider } from '../src/custom/generative/index.mjs';
import { createDecisionRouter, createExtractionRouter, evaluateRoutedBatch, extractRoutedBatch } from '../src/routing/index.mjs';
import { geminiResponse } from './gemini-fixtures.mjs';
import { decisionResponse } from './decisions-fixtures.mjs';

const first = 'gemini-decision-1';
const second = 'gemini-decision-2';
const task = { state: 'Evidence', questions: { q: noul('True?') } };
const extraction = { state: '42', fields: { total: { type: 'number' } } };
const auto = (...candidates) => ({ policy: 'deterministic', candidates, priority: candidates });
const omit = ({ model, ...rest }) => rest;

function google(sent, status = 200) {
    return { type: 'gemini-decisions', apiKey: 'fixture', fetchImpl: async (_, init) => {
        const body = JSON.parse(init.body);
        sent.push(body.model);
        return status === 200 ? Response.json(geminiResponse(body)) : Response.json({}, { status });
    } };
}

test('implicit Gemini defaults never restrict an explicit request across constructors or mixed batches', async () => {
    const sent = [];
    const config = google(sent);
    const provider = createProvider(config);
    const inputs = [{ ...task, model: first }, { ...task, model: second }, task];
    const expected = [first, second, second];
    const direct = await evaluateBatch(createBridge({ provider }), inputs, { concurrency: 1 });
    assert.deepEqual(direct.map(row => row.result.meta.resolvedModel), expected);
    assert.deepEqual(direct.map(row => row.result.meta.modelOrigin), ['request', 'request', 'default']);
    const pinned = createBridge({ provider: createProvider({ ...config, model: second }) });
    await assert.rejects(evaluateBatch(pinned, [task, inputs[0]]), /conflict/);
    assert.deepEqual(sent.splice(0), expected);
    for (const target of [{ config }, { provider }, { factory: () => provider, kind: 'decision' }]) {
        const router = createDecisionRouter({ defaultRoute: 'auto', routes: { auto: auto('g'), g: target } });
        const rows = await evaluateRoutedBatch(router, inputs, { concurrency: 1 });
        assert.deepEqual(sent.splice(0), expected);
        assert.deepEqual(rows.map(row => row.result.meta.routing.selectedModel), expected);
        assert.deepEqual(rows.map(row => row.result.meta.routing.modelOrigin), ['request', 'request', 'default']);
        assert.equal(router.inspect(inputs[0], { route: 'g' }).selectedModel, first);
        assert.equal(router.inspect(task).selectedModel, second);
    }
});

test('only explicit route and supplied client bindings restrict selection, irrespective of labels', async () => {
    const sent = [];
    const config = google(sent);
    const provider = createProvider({ ...config, model: second });
    assert.throws(() => createDecisionRouter({ routes: { g: { provider, model: first } } }), { code: 'CONFIGURATION_ERROR' });
    for (const route of [{ model: second, config }, { provider }]) {
        const labeled = createDecisionRouter({ defaultRoute: first, routes: { [first]: route } });
        assert.equal(labeled.inspect(task).selectedModel, second);
        await assert.rejects(labeled.evaluate({ ...task, model: first }), { code: 'NO_ELIGIBLE_ROUTE' });
    }
    const router = createDecisionRouter({ defaultRoute: first, routes: { [first]: { config } } });
    assert.equal(router.inspect(task).selectedModel, second);
    assert.equal(router.inspect({ ...task, model: first }).selectedModel, first);
    const lazy = createDecisionRouter({ defaultRoute: 'g', routes: {
        g: { factory: () => provider, kind: 'decision', model: first },
    } });
    await assert.rejects(lazy.evaluate(task), { code: 'CONFIGURATION_ERROR' });
    assert.deepEqual(sent, []);
});

test('an explicitly unrelated factory cannot block a named model or a prepared batch', async () => {
    const sent = [];
    const router = createDecisionRouter({ defaultRoute: 'auto', prepare: omit, routes: {
        auto: auto('unrelated', 'google'),
        unrelated: { kind: 'decision', model: second, factory() { sent.push('factory'); throw Error(); } },
        google: { config: google(sent) },
    } });
    const rows = await evaluateRoutedBatch(router, [{ ...task, model: first }]);
    assert.deepEqual(sent, [first]);
    assert.equal(rows[0].result.meta.routing.selectedModel, first);
    await assert.rejects(router.evaluate({ ...task, model: second }), { code: 'CONFIGURATION_ERROR' });
    assert.deepEqual(sent, [first, 'factory']);
});

test('Gemini rejects a different generation or an ID owned by another native integration', async () => {
    for (const [selected, reported] of [
        [second, first], [first, 'models/' + second], [second, ' models/' + first + ' '],
        [second, 'clef'], [first, 'jev-latest'], [second, ' luna '],
    ]) {
        const config = { type: 'gemini-decisions', apiKey: 'fixture', fetchImpl: async (_, init) =>
            Response.json({ ...geminiResponse(JSON.parse(init.body)), model: reported }) };
        const router = createDecisionRouter({ defaultRoute: 'g', routes: { g: { config } } });
        await assert.rejects(router.evaluate({ ...task, model: selected }), error =>
            error.code === 'INVALID_RESPONSE' && error.routing.attempts[0].resolvedModel === selected);
    }
});

test('optional Gemini service identifiers stay separate from the selected generation', async () => {
    for (const reported of ['models/' + second, ' models/' + second + ' ', 'opaque-build']) {
        const config = { type: 'gemini-decisions', apiKey: 'fixture', fetchImpl: async (_, init) =>
            Response.json({ ...geminiResponse(JSON.parse(init.body)), model: reported }) };
        const result = await createDecisionRouter({ defaultRoute: 'g', routes: { g: { config } } }).evaluate(task);
        assert.equal(result.model, second);
        assert.equal(result.meta.modelSource, 'requested');
        assert.equal(result.meta.geminiDecisions.reportedModel, reported);
    }
});

test('recognized model mismatches fail after dispatch, while a moving Jev alias can report a build', async () => {
    const usage = { input_tokens: 1, output_tokens: 0 };
    for (const [type, model, reported] of [
        ['jev', 'jev-1.13.0', 'jev-1.14.0'], ['jev', 'jev-latest', 'jev-1.14.0'],
        ['jev', 'jev-1.16.0', ' jev-1.14.0 '], ['jev', 'jev-latest', ' jev-1.16.0 '],
        ['jev', 'jev-preview', first], ['openai-decisions', 'luna', first],
    ]) {
        const config = { type, apiKey: 'fixture', fetchImpl: async (_, init) => {
            const answers = { q: { type: 'noul', noul: 0.8 } };
            const data = type === 'openai-decisions' ? decisionResponse(JSON.parse(init.body)) : { answers, usage };
            return Response.json({ ...data, model: reported });
        } };
        const options = { defaultRoute: 'p', routes: { p: { config, model } } };
        const call = createDecisionRouter(options).evaluate(task);
        if (model === 'jev-latest') assert.equal((await call).model, reported);
        else await assert.rejects(call, error => error.code === 'INVALID_RESPONSE' &&
            /different model/.test(error.message) && error.routing.attempts[0].requestedModel === model);
    }
});

test('preparation preserves each original model even with opposite priority, or fails before array dispatch', async () => {
    const sent = [];
    const config = google(sent);
    const inputs = [second, first, second].map(model => ({ ...task, model }));
    for (const priority of [['one', 'two'], ['two', 'one']]) {
        const routes = { auto: auto(...priority), one: { model: first, config }, two: { model: second, config } };
        const router = createDecisionRouter({ defaultRoute: 'auto', routes, prepare: omit });
        const rows = await evaluateRoutedBatch(router, inputs);
        assert.deepEqual(rows.map(row => row.result.meta.requestedModel), [second, first, second]);
        assert.deepEqual(rows.map(row => row.result.meta.routing.requestedModel), [second, first, second]);
        assert.deepEqual(sent.splice(0).sort(), [first, second, second]);
        const replaced = createDecisionRouter({ defaultRoute: 'auto', routes,
            prepare: request => ({ ...request, model: second }) });
        await assert.rejects(evaluateRoutedBatch(replaced, inputs), { code: 'EXTENSION_ERROR' });
        await assert.rejects(replaced.evaluate(task), { code: 'EXTENSION_ERROR' });
        assert.deepEqual(sent, []);
    }
});

test('auto, explicit and prepared recovery keep the original model and skip incompatible backups', async () => {
    for (const allowBackup of [false, true]) {
        const sent = [];
        const router = createDecisionRouter({ defaultRoute: 'auto', prepare: omit, routes: {
            auto: { ...auto('primary', 'wrong', 'backup'), failover: { routes: ['wrong', 'backup'] } },
            primary: { config: google(sent, 429) },
            wrong: { model: first, config: google(sent) },
            backup: { enabled: allowBackup, model: second, config: google(sent) },
        } });
        const request = { ...task, model: second };
        if (allowBackup) {
            const result = await router.evaluate(request);
            assert.deepEqual(result.meta.routing.attempts.map(a => [a.route, a.resolvedModel]),
                [['primary', second], ['backup', second]]);
            assert.equal(result.meta.routing.selectedModel, second);
        } else await assert.rejects(router.evaluate(request), error =>
            error.code === 'RATE_LIMITED' && error.routing.selectedModel === second);
        assert.deepEqual(sent, allowBackup ? [second, second] : [second]);
    }
});

test('a configured client binds recovery even when the request omits the model', async () => {
    for (const lazy of [false, true]) {
        const sent = [];
        const provider = createProvider({ ...google(sent, 429), model: first });
        const primary = lazy ? { factory: () => provider, kind: 'decision', model: first } : { provider };
        const router = createDecisionRouter({ defaultRoute: 'auto', routes: {
            auto: { ...auto('primary', 'other', 'backup'), failover: { routes: ['other', 'backup'] } },
            primary: { ...primary, singleDispatch: true },
            other: { config: google(sent), model: second },
            backup: { config: google(sent) },
        } });
        await assert.rejects(router.evaluate(task, { candidates: ['primary', 'other'] }), { code: 'RATE_LIMITED' });
        assert.deepEqual(sent.splice(0), [first]);
        const result = await router.evaluate(task);
        assert.deepEqual(sent, [first, first]);
        assert.equal(result.meta.routing.requestedModel, undefined);
        assert.equal(result.meta.routing.selectedRoute, 'backup');
        assert.equal(result.meta.modelOrigin, 'configuration');
        assert.equal(router.inspect(task, { route: 'backup' }).selectedModel, second);
    }
});

test('a flexible backup receives the requested model even when its own default differs', async () => {
    const sent = [];
    const router = createDecisionRouter({ defaultRoute: 'auto', routes: {
        auto: { ...auto('primary', 'backup'), failover: { routes: ['backup'] } },
        primary: { model: first, config: google(sent, 429) }, backup: { config: google(sent) },
    } });
    assert.equal(router.inspect(task, { route: 'backup' }).selectedModel, second);
    const result = await router.evaluate({ ...task, model: first });
    assert.deepEqual(sent, [first, first]);
    assert.equal(result.meta.routing.selectedModel, first);
    assert.deepEqual(result.meta.routing.attempts.map(item => item.modelOrigin), ['request', 'request']);
    assert.equal(router.inspect(task, { route: 'backup' }).selectedModel, second);

    const shared = google(sent, 429);
    const duplicate = createDecisionRouter({ defaultRoute: 'auto', routes: {
        auto: { ...auto('primary', 'backup'), failover: { routes: ['backup'] } },
        primary: { model: first, config: shared }, backup: { config: shared },
    } });
    sent.length = 0;
    await assert.rejects(duplicate.evaluate({ ...task, model: first }), { code: 'RATE_LIMITED' });
    assert.deepEqual(sent, [first]);
});

test('native routes use type defaults and reject nested models even when the IDs agree', () => {
    for (const [type, expected] of [
        ['gemini-decisions', second], ['openai-decisions', 'gpt-6-luna'], ['jev', 'jev-latest'],
        ['cloudflare-decisions', 'clef-2'], ['cloudflare-extraction', 'clairic'],
        ['openrouter-decisions', undefined], ['openrouter-extraction', undefined],
    ]) {
        const extracting = type.endsWith('-extraction');
        const create = extracting ? createExtractionRouter : createDecisionRouter;
        const config = { type, apiKey: 'fixture', ...(type.startsWith('cloudflare-') && { accountId: 'fixture' }) };
        const router = create({ defaultRoute: 'p', routes: { p: { config } } });
        const report = router.inspect(extracting ? extraction : task);
        if (expected === undefined) assert.equal(report.routes[0].modelIssue, 'missing', type);
        else {
            assert.equal(report.selectedModel, expected, type);
            assert.equal(report.routes[0].modelOrigin, 'default', type);
        }
        const model = expected ?? 'vendor/model';
        for (const p of [{ config: { ...config, model } }, { model, config: { ...config, model } }]) {
            assert.throws(() => create({ routes: { p } }), { code: 'CONFIGURATION_ERROR', message: /Move config\.model to route\.model/ });
        }
    }
});

test('a custom default cannot claim a native ID or prevent an explicit custom selection', async () => {
    const sent = [];
    const provider = { name: 'custom', kind: 'decision', defaultModel: first,
        async evaluate({ model }) {
            sent.push(model);
            return { model, answers: { q: { type: 'noul', noul: 0.8 } }, usage: { input_tokens: null, output_tokens: null } };
        } };
    for (const target of [{ provider }, { kind: 'decision', factory: () => provider }]) {
        const router = createDecisionRouter({ defaultRoute: 'custom', routes: { custom: target } });
        await assert.rejects(router.evaluate(task), { code: 'NO_ELIGIBLE_ROUTE' });
        assert.equal(router.inspect(task).routes[0].modelIssue, 'incompatible');
        await assert.rejects(router.evaluate({ ...task, model: first }), { code: 'NO_ELIGIBLE_ROUTE' });
        await router.evaluate({ ...task, model: 'project/model' });
    }
    const mixed = createDecisionRouter({ defaultRoute: 'auto', routes: {
        auto: auto('custom', 'native'), custom: { provider }, native: { config: google(sent) },
    } });
    await mixed.evaluate({ ...task, model: first });
    await mixed.evaluate(task);
    assert.deepEqual(sent, ['project/model', 'project/model', first, second]);
});

test('open catalogs and custom providers cannot capture native selectors with higher priority', async () => {
    const proxy = { apiKey: 'fixture', fetchImpl: async () => assert.fail('Unexpected proxy call') };
    const generic = { kind: 'decision', name: 'generic', async evaluate() { assert.fail('Unexpected custom call'); } };
    const matrix = [
        ['gemini-decisions', [first, second]],
        ['openai-decisions', ['default', 'luna', 'gpt-6-luna']],
        ['jev', ['jev-preview', 'jev-latest', 'jev-1.14.0']],
        ['cloudflare-decisions', ['clef', 'clef-2', 'clef-flash', 'clef-omni', '@cf/cloudflare/clef-2']],
        ['cloudflare-extraction', ['clairic', 'clairic-flash', '@cf/cloudflare/clairic-flash']],
    ];
    for (const [type, models] of matrix) {
        const extracting = type.endsWith('-extraction');
        const config = { type, ...proxy, ...(type.startsWith('cloudflare-') && { accountId: 'fixture' }) };
        const router = (extracting ? createExtractionRouter : createDecisionRouter)({ defaultRoute: 'auto', routes: {
            auto: auto('proxy', 'generic', 'native'),
            proxy: { config: { type: extracting ? 'openrouter-extraction' : 'openrouter-decisions', ...proxy } },
            generic: { provider: generic }, native: { config },
        } });
        for (const model of models) {
            const report = router.inspect({ ...extracting ? extraction : task, model });
            assert.deepEqual(report.eligible, ['native'], model);
            assert.equal(report.selectedRoute, 'native');
        }
    }
    const wrong = { type: 'jev', ...proxy, model: second };
    assert.throws(() => createDecisionRouter({ routes: { wrong: { model: second, config: omit(wrong) } } }), { code: 'CONFIGURATION_ERROR' });
    assert.throws(() => createProvider(wrong), { code: 'CONFIGURATION_ERROR' });
    await assert.rejects(createBridge({ jev: proxy }).evaluate({ ...task, model: second }), { code: 'UNSUPPORTED_CAPABILITY' });
    assert.throws(() => createDecisionRouter({ routes: { x: { provider: generic, model: second } } }), { code: 'CONFIGURATION_ERROR' });
    for (const type of ['openai-compatible', 'anthropic']) {
        const provider = createGenerativeProvider({ ...proxy, type });
        await assert.rejects(provider.evaluate({ ...task, model: first }), { code: 'UNSUPPORTED_CAPABILITY' });
    }
    assert.throws(() => createGenerativeProvider({ ...proxy, type: 'openrouter', model: 'vendor/a',
        parameters: { models: ['vendor/b'] } }), { code: 'CONFIGURATION_ERROR' });
});

test('explicit OpenRouter selection and mixed auto routing resolve the same spelling within their own APIs', async () => {
    const sent = [];
    const config = { type: 'openrouter-decisions', apiKey: 'fixture', fetchImpl: async (_, init) => {
        sent.push(['proxy', JSON.parse(init.body).model]);
        return Response.json({ model: 'vendor/build', answers: { q: { type: 'noul', noul: 0.8 } },
            usage: { input_tokens: 1, output_tokens: 0 } });
    } };
    const input = { ...task, model: first };
    const routes = { auto: auto('proxy', 'google'), proxy: { model: first, config }, google: { config: google(sent) } };
    const router = createDecisionRouter({ defaultRoute: 'auto', routes });
    assert.deepEqual(router.inspect(input).eligible, ['google']);
    await router.evaluate(input);
    await router.evaluate(input, { route: 'proxy' });
    await assert.rejects(router.evaluate(input, { candidates: ['proxy'] }), { code: 'NO_ELIGIBLE_ROUTE' });
    const unavailable = createDecisionRouter({ defaultRoute: 'auto', routes: {
        ...routes, google: { ...routes.google, ready: false },
    } });
    await assert.rejects(unavailable.evaluate(input), { code: 'NO_ELIGIBLE_ROUTE' });
    assert.deepEqual(sent, [first, ['proxy', first]]);
});

test('a request-only OpenRouter ID is explicit during clarification and needs a binding in mixed auto routing', async () => {
    const model = 'vendor/target';
    const input = { ...task, model };
    const sent = [];
    const proxy = () => ({ config: { type: 'openrouter-decisions', apiKey: 'fixture', fetchImpl: async (_, init) => {
        sent.push(JSON.parse(init.body).model);
        return Response.json({ model: 'vendor/build', answers: { q: { type: 'noul', noul: 0.8 } },
            usage: { input_tokens: 1, output_tokens: 0 } });
    } } });
    const router = createDecisionRouter({ defaultRoute: 'auto', routes: {
        auto: { policy: 'deterministic', candidates: ['a', 'b'] }, a: proxy(), b: proxy(),
    }, onAmbiguity: ({ candidates }) => {
        assert.deepEqual(candidates.map(item => item.resolvedModel), [model, model]);
        return { action: 'select', route: 'b' };
    } });
    const result = await router.evaluate(input);
    assert.equal(result.meta.routing.selectedModel, model);
    assert.equal(result.model, 'vendor/build');
    const mixed = createDecisionRouter({ defaultRoute: 'auto', routes: {
        auto: auto('proxy', 'g'), proxy: proxy(), g: { config: google(sent) },
    } });
    assert.equal(mixed.inspect(input).routes[0].modelIssue, 'unbound');
    await assert.rejects(mixed.evaluate(input), { code: 'NO_ELIGIBLE_ROUTE' });
    await mixed.evaluate(input, { route: 'proxy' });
    assert.deepEqual(sent, [model, model]);
});

test('Luna can recover through an equivalent selector without forwarding its alias to a proxy', async () => {
    const sent = [];
    const target = (model, busy) => ({ model, config: { type: 'openai-decisions', apiKey: 'fixture',
        fetchImpl: async (_, init) => {
            const request = JSON.parse(init.body);
            sent.push(request.model);
            return busy ? Response.json({}, { status: 429 }) : Response.json(decisionResponse(request));
        } } });
    const router = createDecisionRouter({ defaultRoute: 'auto', prepare: input => ({ ...input, model: 'gpt-6-luna' }), routes: {
        auto: { ...auto('a', 'proxy', 'b'), failover: { routes: ['proxy', 'b'] } },
        a: target('default', true), b: target('gpt-6-luna', false),
        proxy: { config: { type: 'openrouter-decisions', apiKey: 'fixture', fetchImpl: async () => assert.fail() } },
    } });
    const result = await router.evaluate({ ...task, model: 'luna' });
    assert.equal(result.meta.requestedModel, 'luna');
    assert.equal(result.meta.routing.requestedModel, 'luna');
    assert.equal(result.meta.routing.selectedModel, 'gpt-6-luna');
    assert.deepEqual(sent, ['gpt-6-luna', 'gpt-6-luna']);
});

test('extraction dispatch retains each alias and refuses a validator that changes identity', async () => {
    const sent = [];
    const ai = { async run(id, body) {
        sent.push([id, body.model]);
        return Response.json({ model: body.model, answers: { total: { type: 'number', value: 42 } },
            truncated: false, usage: { input_tokens: 1, output_tokens: 0 } });
    } };
    const router = createExtractionRouter({ defaultRoute: 'cf', prepare: omit, routes: {
        cf: { config: { type: 'cloudflare-extraction', transport: 'binding', ai } },
    } });
    const rows = await extractRoutedBatch(router, [{ ...extraction, model: '@cf/cloudflare/clairic-flash' }, extraction], { concurrency: 1 });
    assert.deepEqual(rows.map(row => row.result.meta.requestedModel), ['@cf/cloudflare/clairic-flash', 'clairic']);
    assert.deepEqual(sent, [['@cf/cloudflare/clairic-flash', 'clairic-flash'], ['@cf/cloudflare/clairic', 'clairic']]);
    const custom = createExtractionRouter({ defaultRoute: 'x', routes: { x: { operation: 'extraction', provider: {
        kind: 'extraction', name: 'x', validate: input => ({ ...input, model: 'wrong' }),
        validateResult: value => value, async extract() { assert.fail('Unexpected extraction'); },
    } } } });
    await assert.rejects(custom.extract({ ...extraction, model: 'right' }), { code: 'NO_ELIGIBLE_ROUTE' });
    await assert.rejects(custom.extract(extraction), { code: 'NO_ELIGIBLE_ROUTE' });
});

test('an implicit factory pin yields to the same automatic policy before and after initialization', async () => {
    const sent = [];
    const router = createDecisionRouter({ defaultRoute: 'pinned', routes: {
        auto: auto('pinned', 'flexible'),
        pinned: { kind: 'decision', factory: () => createProvider({ ...google(sent), model: first }) },
        flexible: { config: google(sent) },
    } });
    const input = { ...task, model: second };
    assert.equal(router.inspect(input).outcome, 'unresolved');
    for (let i = 0; i < 2; i++) assert.equal((await router.evaluate(input)).meta.routing.selectedRoute, 'flexible');
    await assert.rejects(router.evaluate(input, { route: 'pinned' }), { code: 'NO_ELIGIBLE_ROUTE' });
    assert.deepEqual(sent, [second, second]);
});
