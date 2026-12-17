/** OpenRouter model IDs and service reports belong to the upstream catalog. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createExtractionProvider, extractBatch } from '../src/extraction/index.mjs';
import { createBridge, evaluateBatch, createProvider, noul } from '../src/index.mjs';
import { createGenerativeProvider } from '../src/custom/generative/index.mjs';
import { createDecisionRouter, createExtractionRouter } from '../src/routing/index.mjs';
import { runCli } from '../src/cli/main.mjs';
import { streams, temporaryWorkspace } from './support.mjs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const task = { state: 'Evidence', questions: { q: noul('True?') } };
const extraction = { state: '42', fields: { total: { type: 'number' } } };

function openRouterPair(fetchImpl, policy = {}) {
    const config = { apiKey: 'fixture', fetchImpl, maxRetries: 0 };
    return {
        auto: { policy: 'deterministic', candidates: ['chat', 'native'], priority: ['chat', 'native'], ...policy },
        chat: { allowGenerative: true, singleDispatch: true,
            provider: createGenerativeProvider({ ...config, type: 'openrouter' }) },
        native: { config: { ...config, type: 'openrouter-decisions' } },
    };
}

function capture(sent, reported, extracting = false) {
    return async (url, init) => {
        assert.equal(init.method, 'POST');
        sent.push(JSON.parse(init.body).model);
        if (String(url).endsWith('/chat/completions')) {
            const content = JSON.stringify({ answers: { q: { noul: 0.5 } } });
            return Response.json({ model: reported, choices: [{ message: { content }, finish_reason: 'stop' }] });
        }
        const answers = extracting ? { total: { type: 'extract_number', value: 42 } } : { q: { type: 'noul', noul: 0.5 } };
        return Response.json({ model: reported, answers, usage: { input_tokens: 1, output_tokens: 0 } });
    };
}

test('OpenRouter sends the selected ID and retains the service report independently of spelling', async () => {
    for (const [model, reported, extracting] of [
        ['google/gemini-decision-1', 'google/gemini-decision-2', false],
        ['cloudflare/clairic', 'cloudflare/clairic-flash', true],
        ['vendor/new', 'vendor/build', false], ['clairic', 'build', true], ['default', 'build', false],
    ]) {
        const sent = [];
        const config = { type: extracting ? 'openrouter-extraction' : 'openrouter-decisions',
            apiKey: 'fixture', fetchImpl: capture(sent, reported, extracting) };
        const options = { defaultRoute: 'p', routes: { p: { config, model } } };
        const result = extracting ? await createExtractionRouter(options).extract(extraction)
            : await createDecisionRouter(options).evaluate(task);
        assert.deepEqual(sent, [model]);
        assert.equal(result.meta.routing.selectedModel, model);
        assert.equal(result.meta.requestedModel, model);
        assert.equal(result.meta.resolvedModel, model);
        assert.equal(result.meta.reportedModel, reported);
        assert.equal(extracting ? result.extraction.model : result.model, reported);
    }
});

test('OpenRouter-only auto checks each API against the request before applying priority', async () => {
    const sent = [];
    const routes = openRouterPair(capture(sent, 'vendor/build'));
    const router = createDecisionRouter({ defaultRoute: 'auto', routes });
    for (const model of ['vendor/new', 'luna', 'gemini-decision-1']) {
        const input = { ...task, model };
        const report = router.inspect(input);
        assert.deepEqual(report.eligible, ['chat', 'native']);
        assert.ok(report.routes.every(item => item.modelSupport === 'unverified'));
        assert.equal(report.outcome, 'ambiguous');
        await assert.rejects(router.evaluate(input), { code: 'ROUTING_AMBIGUOUS' });
        assert.deepEqual(sent, []);
        const result = await router.evaluate(input, { onAmbiguity: () => ({ action: 'select', route: 'chat' }) });
        assert.equal(result.meta.routing.selectedRoute, 'chat');
        assert.equal(result.meta.reportedModel, 'vendor/build');
        // Ordered input is supported by Decisions, but not by the chat preset.
        const ordered = { model, input: [{ type: 'text', text: 'Evidence' }], questions: task.questions };
        assert.deepEqual(router.inspect(ordered).eligible, ['native']);
        assert.equal((await router.evaluate(ordered)).meta.routing.selectedRoute, 'native');
        assert.deepEqual(sent.splice(0), [model, model]);
    }
    const restricted = createDecisionRouter({ defaultRoute: 'auto', routes: { ...routes,
        chat: { ...routes.chat, model: 'other' }, native: { ...routes.native, model: 'luna' } } });
    assert.deepEqual(restricted.inspect({ ...task, model: 'luna' }).eligible, ['native']);
    await assert.rejects(restricted.evaluate({ ...task, model: 'gpt-6-luna' }), { code: 'NO_ELIGIBLE_ROUTE' });
    assert.deepEqual(sent, []);
    const bound = createDecisionRouter({ defaultRoute: 'auto', routes: { ...routes,
        native: { ...routes.native, model: 'luna' } } });
    assert.equal(bound.inspect({ ...task, model: 'luna' }).selectedRoute, 'native');
    assert.equal((await bound.evaluate({ ...task, model: 'luna' })).meta.routing.selectedRoute, 'native');
    await assert.rejects(bound.evaluate({ ...task, model: 'luna' }, { candidates: ['chat'] }), { code: 'NO_ELIGIBLE_ROUTE' });
    const unavailable = createDecisionRouter({ defaultRoute: 'auto', routes: { ...routes,
        native: { ...routes.native, ready: false, model: 'luna' } } });
    await assert.rejects(unavailable.evaluate({ ...task, model: 'luna' }), { code: 'NO_ELIGIBLE_ROUTE' });
    assert.deepEqual(sent, ['luna']);
});

test('System One and Decisions require a distinct API choice for explicit IDs, including during failover', async () => {
    const input = { ...task, model: 'vendor/a' };
    const paths = [];
    const configuration = api => ({ type: 'openrouter-decisions', api, apiKey: 'fixture',
        fetchImpl: async (url, init) => {
            paths.push(new URL(url).pathname);
            if (api === 'decisions') return Response.json({}, { status: 429 });
            return capture([], input.model)(url, init);
        } });
    const priority = ['native', 'system'];
    const auto = { policy: 'deterministic', candidates: priority, priority, failover: { routes: ['system'] } };
    const native = { config: configuration('decisions') };
    const router = system => createDecisionRouter({ defaultRoute: 'auto', routes: { auto, native, system } });
    const unbound = router({ config: configuration('systemone') });
    assert.equal(unbound.inspect(input).outcome, 'ambiguous');
    await assert.rejects(unbound.evaluate(input), { code: 'ROUTING_AMBIGUOUS' });
    assert.deepEqual(paths, []);
    await assert.rejects(unbound.evaluate(input, { onAmbiguity: () => ({ action: 'select', route: 'native' }) }),
        { code: 'RATE_LIMITED' });
    assert.deepEqual(paths.splice(0), ['/api/v1/decisions']);
    for (const system of [
        { config: configuration('systemone'), model: input.model },
        { provider: createProvider({ ...configuration('systemone'), model: input.model }), singleDispatch: true },
    ]) {
        const bound = router(system);
        assert.deepEqual(bound.inspect(input).eligible, ['system']);
        await assert.rejects(bound.evaluate(input, { candidates: ['native'] }), { code: 'NO_ELIGIBLE_ROUTE' });
        assert.equal((await bound.evaluate(input)).meta.routing.selectedRoute, 'system');
        assert.deepEqual(paths.splice(0), ['/api/v1/systemone']);
    }
});

test('automatic choice checks configured model evidence and keeps explicit recovery on the selected API', async () => {
    const calls = [];
    const routes = openRouterPair(async (url, init) => {
        calls.push([init.method, new URL(url).pathname]);
        if (init.method === 'GET') return Response.json({ data: [
            { id: 'vendor/a', architecture: { input_modalities: ['audio'] } },
        ] });
        if (String(url).endsWith('/decisions')) return Response.json({}, { status: 429 });
        return capture([], 'vendor/build')(url, init);
    }, { priority: ['native', 'chat'], failover: { routes: ['chat'] } });
    routes.native.model = 'vendor/a';
    routes.chat.model = 'vendor/a';
    const router = createDecisionRouter({ defaultRoute: 'auto', routes });
    const result = await router.evaluate(task);
    assert.equal(result.meta.routing.selectedRoute, 'chat');
    assert.equal(result.meta.routing.candidates.find(item => item.id === 'native').catalog.inputs, 'mismatch');
    assert.deepEqual(calls.splice(0), [['GET', '/api/v1/models'], ['POST', '/api/v1/chat/completions']]);
    // Two declarations for the same ID still leave its API ambiguous.
    // Even a warm catalog must not decide which API receives an explicit ID.
    const input = { ...task, model: 'vendor/a' };
    assert.equal(router.inspect(input).outcome, 'ambiguous');
    await assert.rejects(router.evaluate(input), { code: 'ROUTING_AMBIGUOUS' });
    assert.deepEqual(calls, []);
    await assert.rejects(router.evaluate(input, { onAmbiguity: question => {
        assert.equal(question.selectorAvailable, false);
        return { action: 'select', route: 'native' };
    } }), { code: 'RATE_LIMITED' });
    assert.deepEqual(calls, [['POST', '/api/v1/decisions']]);
});

test('a configured OpenRouter client reached during recovery keeps its literal ID and API', async () => {
    const sent = [];
    const busy = async (_, init) => {
        sent.push(JSON.parse(init.body).model);
        return Response.json({}, { status: 429 });
    };
    const config = { type: 'openrouter-decisions', apiKey: 'fixture' };
    const candidates = ['first', 'pinned', 'native', 'backup'];
    const router = createDecisionRouter({ defaultRoute: 'auto', routes: {
        auto: { policy: 'deterministic', candidates, priority: candidates, openRouterCatalog: false,
            failover: { routes: candidates.slice(1), maxAttempts: 3 } },
        first: { config: { type: 'gemini-decisions', apiKey: 'fixture', fetchImpl: busy } },
        pinned: { singleDispatch: true, provider: createProvider({ ...config, model: 'luna', fetchImpl: busy }) },
        native: { config: { type: 'openai-decisions', apiKey: 'fixture', fetchImpl: assert.fail } },
        backup: { config: { ...config, fetchImpl: capture(sent, 'vendor/build') } },
    } });
    const result = await router.evaluate(task);
    assert.deepEqual(sent, ['gemini-decision-2', 'luna', 'luna']);
    assert.deepEqual(result.meta.routing.attempts.map(a => a.route), ['first', 'pinned', 'backup']);
    assert.equal(result.meta.routing.requestedModel, undefined);
    assert.equal(result.meta.modelOrigin, 'configuration');
    assert.equal(result.meta.reportedModel, 'vendor/build');
});

test('preparation can trim literal OpenRouter IDs without applying native aliases', async () => {
    const sent = [];
    const config = { type: 'openrouter-decisions', apiKey: 'fixture', fetchImpl: capture(sent, 'vendor/build') };
    for (const p of [{ config }, { kind: 'decision', factory: () => createProvider(config) }]) {
        const router = createDecisionRouter({ defaultRoute: 'p', routes: { p },
            prepare: request => ({ ...request, model: request.model.trim() }) });
        for (const model of [' vendor/new ', ' luna ']) {
            const result = await router.evaluate({ ...task, model });
            assert.equal(result.meta.routing.requestedModel, model);
            assert.equal(result.meta.routing.selectedModel, model.trim());
        }
        assert.deepEqual(sent.splice(0), ['vendor/new', 'luna']);
    }
});

test('OpenRouter chat trims at dispatch and retains the original selector across direct, routed and CLI requests', async t => {
    const sent = [];
    const fetchImpl = capture(sent, undefined);
    const model = ' vendor/new ';
    const input = { ...task, model };
    const provider = createGenerativeProvider({ type: 'openrouter', apiKey: 'fixture', fetchImpl });
    assert.equal(provider.getCapabilities(model).capabilityScope, 'adapter');
    const direct = await provider.evaluate(input);
    assert.equal(direct.meta.requestedModel, model);
    assert.equal(direct.meta.resolvedModel, 'vendor/new');
    assert.equal(direct.model, 'vendor/new');
    assert.equal(direct.meta.modelSource, 'requested');
    assert.equal(direct.meta.reportedModel, undefined);
    const settings = { defaultRoute: 'p', routes: {
        p: { provider, allowGenerative: true, model: 'vendor/new' },
    } };
    assert.equal(createDecisionRouter(settings).inspect(input).selectedModel, 'vendor/new');
    const router = createDecisionRouter({ ...settings, prepare: request => ({ ...request, model: request.model.trim() }) });
    const result = await router.evaluate(input);
    assert.equal(result.meta.routing.requestedModel, model);
    assert.equal(result.meta.routing.selectedModel, 'vendor/new');
    t.mock.method(globalThis, 'fetch', fetchImpl);
    for (const command of ['validate', 'evaluate']) {
        const io = streams();
        io.stdin.end(JSON.stringify(input));
        const code = await runCli([command, '-', '--provider', 'custom-generative', '--preset', 'openrouter',
            '--model', 'vendor/new'], { ...io, env: { OPENROUTER_API_KEY: 'fixture' } });
        assert.equal(code, 0, io.error());
        const output = JSON.parse(io.output());
        assert.equal((output.meta ?? output).resolvedModel, 'vendor/new');
        assert.equal(output.meta?.requestedModel ?? output.model, model);
        if (command === 'validate') assert.equal(output.modelSupport, 'unverified');
    }
    assert.deepEqual(sent, ['vendor/new', 'vendor/new', 'vendor/new']);
});

test('a native alias cannot replace an OpenRouter request during preparation or route matching', async () => {
    const config = { type: 'openrouter-decisions', apiKey: 'fixture', fetchImpl: async () => assert.fail() };
    const input = { ...task, model: 'luna' };
    for (const p of [{ config }, { kind: 'decision', factory: () => createProvider(config) }]) {
        const router = createDecisionRouter({ defaultRoute: 'p', routes: { p },
            prepare: request => ({ ...request, model: 'gpt-6-luna' }) });
        await assert.rejects(router.evaluate(input), { code: 'EXTENSION_ERROR' });
    }
    const pinned = createDecisionRouter({ defaultRoute: 'p', routes: { p: { config, model: 'gpt-6-luna' } } });
    await assert.rejects(pinned.evaluate(input), { code: 'NO_ELIGIBLE_ROUTE' });
});

test('a fallback is local to each bridge even when sharing a provider, prepared snapshot or batch', async () => {
    const sent = [];
    const provider = createProvider({ type: 'openrouter-decisions', apiKey: 'fixture', fallbackModel: ' vendor/a ',
        allowModelFallback: false, fetchImpl: capture(sent, 'build') });
    const enabled = createBridge({ provider, allowModelFallback: true, extensions: [
        { name: 'prepare', prepareState: state => state + '!' },
    ] });
    const disabled = createBridge({ provider });
    const snapshot = enabled.validate(task);
    assert.equal(provider.defaultModel, undefined);
    assert.throws(() => disabled.validate(snapshot), { code: 'VALIDATION_ERROR' });
    await assert.rejects(provider.evaluate(task), { code: 'VALIDATION_ERROR' });
    await assert.rejects(provider.evaluate(snapshot), { code: 'VALIDATION_ERROR' });
    const strictRouter = createDecisionRouter({ defaultRoute: 'p', routes: { p: { provider } } });
    assert.equal(strictRouter.inspect(snapshot).outcome, 'impossible');
    await assert.rejects(strictRouter.evaluate(snapshot), { code: 'NO_ELIGIBLE_ROUTE' });
    const [a, b] = await Promise.all([enabled.evaluate(snapshot), disabled.evaluate({ ...task, model: 'vendor/b' })]);
    assert.deepEqual([a.meta.modelOrigin, b.meta.modelOrigin], ['user-fallback', 'request']);
    assert.deepEqual(sent.splice(0).sort(), ['vendor/a', 'vendor/b']);
    const rows = [task, { ...task, model: 'luna' }, task];
    const results = await evaluateBatch(enabled, rows, { concurrency: 1 });
    assert.deepEqual(results.map(x => x.result.meta.modelOrigin), ['user-fallback', 'request', 'user-fallback']);
    assert.deepEqual(sent, ['vendor/a', 'luna', 'vendor/a']);
    assert.throws(() => disabled.validate(task), { code: 'VALIDATION_ERROR' });
});

test('extraction preflight keeps the selected model and provenance through dispatch and replay', async () => {
    const sent = [];
    const provider = createExtractionProvider({ type: 'openrouter-extraction', apiKey: 'fixture',
        fallbackModel: 'vendor/a', allowModelFallback: true, fetchImpl: capture(sent, 'build', true) });
    const snapshot = provider.validate(extraction);
    const strict = createExtractionProvider({ type: 'openrouter-extraction', apiKey: 'fixture',
        allowModelFallback: false, fetchImpl: capture(sent, 'build', true) });
    await assert.rejects(strict.extract(snapshot), { code: 'VALIDATION_ERROR' });
    await assert.rejects(extractBatch(strict, [snapshot]), { code: 'VALIDATION_ERROR' });
    assert.equal((await provider.extract(snapshot)).meta.modelOrigin, 'user-fallback');
    assert.deepEqual(sent.splice(0), ['vendor/a']);
    const rows = [snapshot, { ...extraction, model: ' vendor/b ' }, extraction];
    const results = await extractBatch(provider, rows, { concurrency: 1 });
    assert.deepEqual(sent, ['vendor/a', 'vendor/b', 'vendor/a']);
    assert.deepEqual(results.map(x => x.result.meta.modelOrigin), ['user-fallback', 'request', 'user-fallback']);
    for (const { result, index } of results) {
        assert.deepEqual(provider.validateResult(result, rows[index]), result);
        const legacy = structuredClone(result);
        delete legacy.meta.modelOrigin;
        assert.deepEqual(provider.validateResult(legacy, rows[index]), legacy);
    }
});

test('target-local fallback can change between routes without binding a client or resolving API ambiguity', async () => {
    const sent = [];
    const client = createProvider({ type: 'openrouter-decisions', apiKey: 'fixture', fallbackModel: 'client',
        allowModelFallback: false, fetchImpl: capture(sent, 'build') });
    for (const target of [{ provider: client }, { kind: 'decision', factory: () => client }]) {
        const options = { defaultRoute: 'p', routes: { p: { ...target, fallbackModel: 'route-choice' } } };
        const router = createDecisionRouter({ ...options, allowModelFallback: true });
        if (target.factory) assert.equal(router.inspect(task).outcome, 'unresolved');
        for (const model of [undefined, 'other', undefined]) {
            const result = await router.evaluate(model ? { ...task, model } : task);
            const origin = model ? 'request' : 'user-fallback';
            assert.equal(result.meta.modelOrigin, origin);
            assert.equal(result.meta.routing.attempts[0].modelOrigin, origin);
            assert.equal(router.inspect(task).selectedModel, 'route-choice');
        }
        assert.deepEqual(sent.splice(0), ['route-choice', 'other', 'route-choice']);
        await assert.rejects(createDecisionRouter(options).evaluate(task), { code: 'NO_ELIGIBLE_ROUTE' });
    }
    await assert.rejects(client.evaluate(task), { code: 'VALIDATION_ERROR' });
    const routes = openRouterPair(capture(sent, 'build'));
    routes.native.fallbackModel = 'luna';
    const router = createDecisionRouter({ defaultRoute: 'auto', routes, allowModelFallback: true });
    await assert.rejects(router.evaluate({ ...task, model: 'luna' }), { code: 'ROUTING_AMBIGUOUS' });
    assert.deepEqual(sent, []);
});

test('CLI OpenRouter decisions, unified, extraction and chat preserve literal IDs and reject conflicting flags', async t => {
    const sent = [];
    for (const [model, args, extracting] of [
        ['clef', ['--provider', 'openrouter-decisions'], false],
        ['gemini-decision-1', ['--provider', 'openrouter-decisions', '--native', '--unified'], false],
        ['clairic', ['--provider', 'openrouter-extraction'], true],
        ['luna', ['--provider', 'custom-generative', '--preset', 'openrouter'], false],
    ]) {
        const mock = t.mock.method(globalThis, 'fetch', capture(sent, 'google/gemini-decision-2', extracting));
        const invoke = async (command, id, ...flags) => {
            const io = streams();
            io.stdin.end(JSON.stringify({ ...extracting ? extraction : task, model: id }));
            const code = await runCli([...(extracting ? ['extraction'] : []), command, '-', ...args, ...flags],
                { ...io, env: { OPENROUTER_API_KEY: 'fixture' } });
            return { code, error: io.error() };
        };
        for (const command of ['validate', 'evaluate']) {
            const result = await invoke(command, model);
            assert.equal(result.code, 0, result.error);
        }
        const conflict = await invoke('evaluate', 'luna', '--model', 'gpt-6-luna');
        assert.notEqual(conflict.code, 0);
        assert.match(conflict.error, /model selections conflict/i);
        assert.deepEqual(sent.splice(0), [model]);
        mock.mock.restore();
    }
});

test('registry permission governs route fallback and ignores standalone environment model IDs', async t => {
    const cwd = await temporaryWorkspace(t);
    const sent = [];
    t.mock.method(globalThis, 'fetch', capture(sent, 'build'));
    const env = { OPENROUTER_API_KEY: 'fixture', DECISION_MODEL: 'legacy', DECISION_ALLOW_MODEL_FALLBACK: 'false' };
    const call = async (command, flags, fallbackModel) => {
        const config = { schemaVersion: 2, defaultRoute: 'a', routes: { a: { fallbackModel, config: { provider: 'openrouter-decisions' } } } };
        await writeFile(join(cwd, 'registry.json'), JSON.stringify(config));
        const io = streams();
        io.stdin.end(JSON.stringify(task));
        await runCli([command, '-', '--config', 'registry.json', ...flags], { ...io, env, cwd });
        return JSON.parse(io.output() || io.error());
    };
    assert.equal((await call('inspect', [], 'vendor/a')).routes[0].modelIssue, 'missing');
    assert.equal((await call('evaluate', [], 'vendor/a')).error.code, 'NO_ELIGIBLE_ROUTE');
    const enabled = ['--allow-model-fallback'];
    assert.equal((await call('inspect', enabled, 'vendor/a')).selectedModel, 'vendor/a');
    assert.equal((await call('evaluate', enabled, 'vendor/a')).meta.modelOrigin, 'user-fallback');
    assert.equal((await call('evaluate', enabled)).error.code, 'NO_ELIGIBLE_ROUTE');
    assert.equal((await call('evaluate', ['--fallback-model', 'vendor/e'])).error.code, 'CONFIGURATION_ERROR');
    assert.deepEqual(sent, ['vendor/a']);
});

test('CLI extraction retains environment provenance, ignores later environment mutation and replays the saved record', async t => {
    const sent = [];
    const env = { OPENROUTER_API_KEY: 'fixture', DECISION_MODEL: 'vendor/a' };
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        env.DECISION_ALLOW_MODEL_FALLBACK = 'false';
        env.DECISION_MODEL = 'vendor/changed';
        return capture(sent, 'served', true)(url, init);
    });
    const io = streams();
    io.stdin.end([extraction, extraction].map(row => JSON.stringify(row)).join('\n'));
    assert.equal(await runCli(['extraction', 'batch', '-', '--provider', 'openrouter-extraction',
        '--concurrency', '1'], { ...io, env }), 0, io.error());
    const provider = createExtractionProvider({ type: 'openrouter-extraction', apiKey: 'fixture' });
    for (const { result } of io.output().trim().split('\n').map(JSON.parse)) {
        assert.equal(result.meta.modelOrigin, 'environment');
        assert.deepEqual(provider.validateResult(result, { ...extraction, model: 'vendor/a' }), result);
    }
    assert.deepEqual(sent, ['vendor/a', 'vendor/a']);
});
