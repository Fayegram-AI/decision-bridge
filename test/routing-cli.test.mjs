import { KEY_ENVS } from '../src/cli/credentials.mjs';
import { geminiResponse } from './gemini-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { runCli } from '../src/cli/main.mjs';
import { loadConfig, validateConfig } from '../src/cli/config.mjs';
import { streams, temporaryWorkspace } from './support.mjs';
import { routingRequest as request } from './routing-fixtures.mjs';

const schema = JSON.parse(await readFile(new URL('../schemas/decision.config.schema.json', import.meta.url), 'utf8'));
const schemaValid = new Ajv2020({ strict: false, allErrors: true }).compile(schema);
function config(policy = {}) {
    return { schemaVersion: 2, defaultRoute: 'auto', routes: {
        auto: { policy: 'deterministic', candidates: ['a', 'b'], ...policy },
        a: { model: 'a', config: { provider: 'custom-decision', module: './a.mjs' } },
        b: { model: 'b', config: { provider: 'custom-decision', module: './b.mjs' } },
    } };
}
async function setup(t, value) {
    const cwd = await temporaryWorkspace(t);
    await writeFile(join(cwd, 'config.json'), JSON.stringify(value));
    await writeFile(join(cwd, 'request.json'), JSON.stringify(request));
    for (const id of ['a', 'b']) await writeFile(join(cwd, id + '.mjs'), `export function createProvider(options) {
        if (options.model !== '${id}') throw Error('Missing module model');
        return {
        kind: 'decision', name: '${id}', defaultModel: '${id}', async evaluate(request) { return { model: request.model,
            answers: { yes: { type: 'noul', noul: 0.5 } }, usage: { input_tokens: null, output_tokens: null } }; }
    }; }`);
    return cwd;
}
async function invoke(args, context = {}) {
    const io = streams();
    const code = await runCli(args, { ...io, env: {}, ...context });
    return { code, output: io.output(), error: io.error() };
}

test('v2 schema/runtime shapes match; semantic references reject before execution', () => {
    const valid = [config(), config({ openRouterCatalog: false }), config({ openRouterCatalog: { ttlMs: 7200000 } }),
        config({ policy: 'decision-assisted', selector: { route: 'a', minProbability: 0.7, minMargin: 0.2 } }),
        config({ priority: ['a'], failover: { routes: ['b'], maxAttempts: 2 }, cooldown: { durationMs: 200 } }),
        { schemaVersion: 2, routes: { off: { enabled: false, config: { provider: 'custom-decision' } } } }];
    const invalid = [config({ policy: 'invalid' }), config({ candidates: ['auto'] }), config({ candidates: ['a', 'a'] }),
        ...[null, true, { ttlMs: 0 }, { ttlMs: 1.5 }, { ttlMs: 2147483648 }, { ttl: 5 }].map(openRouterCatalog => config({ openRouterCatalog })),
        config({ selector: { route: 'a' } }), config({ rules: [{ effect: 'prefer', when: { anything: true }, routes: ['a'] }] }),
        config({ policy: 'decision-assisted', selector: { route: 'a', minMargin: -1 } }),
        { ...config(), anything: true }];
    for (const value of valid) { assert(schemaValid(value), JSON.stringify(schemaValid.errors)); assert.doesNotThrow(() => validateConfig(value)); }
    for (const value of invalid) { assert.equal(schemaValid(value), false); assert.throws(() => validateConfig(value), { code: 'CONFIGURATION_ERROR' }); }
    assert.throws(() => validateConfig(config({ candidates: ['unknown'] })), { code: 'CONFIGURATION_ERROR' });
});

test('standalone module model declarations must agree and routed modules bind only at route.model', async t => {
    const registry = config();
    const cwd = await setup(t, registry);
    const { model, config: module } = registry.routes.a;
    const run = command => invoke([command, 'request.json', '--config', 'config.json'], { cwd });

    // The fixture rejects a factory call unless it receives the selected model.
    for (const binding of [{ options: { model } }, { model, options: { model } }]) {
        await writeFile(join(cwd, 'config.json'), JSON.stringify({ ...module, ...binding }));
        for (const command of ['validate', 'evaluate']) {
            const result = await run(command);
            assert.equal(result.code, 0, result.error);
            const output = JSON.parse(result.output);
            assert.equal(output.model, model);
            assert.equal(command === 'validate' ? output.modelOrigin : output.meta.modelOrigin, 'configuration');
        }
    }
    await writeFile(join(cwd, 'config.json'), JSON.stringify({ ...module, model, options: { model: 'other' } }));
    for (const command of ['validate', 'evaluate']) {
        const result = await run(command);
        assert.equal(result.code, 2);
        assert.equal(JSON.parse(result.error).error.code, 'CONFIGURATION_ERROR');
        assert.match(result.error, /conflict/);
    }

    // Even an identical nested declaration is invalid in a version 2 registry.
    for (const nested of [{ model }, { options: { model } }]) {
        for (const binding of [{}, { model }]) {
            const invalid = config();
            invalid.routes.a = { ...binding, config: { ...module, ...nested } };
            assert.equal(schemaValid(invalid), false);
            assert.throws(() => validateConfig(invalid), { code: 'CONFIGURATION_ERROR', message: /route\.model/ });
        }
    }
    await writeFile(join(cwd, 'config.json'), JSON.stringify(registry));
    const routed = await invoke(['evaluate', 'request.json', '--config', 'config.json', '--route', 'a'], { cwd });
    assert.equal(routed.code, 0, routed.error);
    const { meta } = JSON.parse(routed.output);
    assert.equal(meta.resolvedModel, model);
    assert.equal(meta.modelOrigin, 'route');
});

test('CLI failover permits one dispatch per generative preset and rejects conflicting retries', async t => {
    const cwd = await temporaryWorkspace(t);
    await writeFile(join(cwd, 'request.json'), JSON.stringify(request));
    const env = { GEMINI_API_KEY: 'google-fixture', OPENAI_API_KEY: 'preset-fixture' };
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (_, init) => {
        sent.push(JSON.parse(init.body).model);
        // Gemini classifies 429 as RATE_LIMITED. The backup must not retry its own 429.
        return Response.json({}, { status: 429 });
    });
    for (const maxRetries of [undefined, 0, 1]) {
        sent.length = 0;
        const value = config({ priority: ['a'], failover: { routes: ['b'] } });
        value.routes.a = { config: { provider: 'gemini-decisions' } };
        value.routes.b = { model: 'vendor/backup', allowGenerative: true,
            config: { provider: 'custom-generative', preset: 'openai-compatible', maxRetries } };
        await writeFile(join(cwd, 'config.json'), JSON.stringify(value));
        const result = await invoke(['evaluate', 'request.json', '--config', 'config.json'], { cwd, env });
        assert.equal(result.output, '');
        const { error } = JSON.parse(result.error);
        if (maxRetries === 1) {
            assert.equal(result.code, 2);
            assert.equal(error.code, 'CONFIGURATION_ERROR');
            assert.match(error.message, /maxRetries/);
            assert.deepEqual(sent, []);
        } else {
            assert.equal(result.code, 1, result.error);
            assert.equal(error.code, 'HTTP_ERROR');
            assert.equal(error.status, 429);
            assert.deepEqual(sent, ['gemini-decision-2', 'vendor/backup']);
        }
    }
});

test('CLI extraction validation stays offline and a JSONL batch shares its filtered catalog', async t => {
    const cwd = await temporaryWorkspace(t);
    const value = config({ priority: ['a', 'b'], openRouterCatalog: { ttlMs: 7200000 } });
    for (const id of ['a', 'b']) value.routes[id] = { model: 'vendor/' + id, config: { provider: 'openrouter-extraction' } };
    const input = JSON.stringify({ state: 'Total: 42', fields: { total: { type: 'number' } } });
    await writeFile(join(cwd, 'config.json'), JSON.stringify(value));
    await writeFile(join(cwd, 'input.json'), input);
    await writeFile(join(cwd, 'batch.jsonl'), input + '\n' + input);
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        if (init.method === 'GET') {
            calls.push(new URL(url).searchParams.get('endpoints'));
            return Response.json({ data: [{ id: 'vendor/b', architecture: { input_modalities: ['text'] } }] });
        }
        const { model } = JSON.parse(init.body);
        calls.push(model);
        return Response.json({ model, answers: { total: { type: 'extract_number', value: 42 } },
            usage: { input_tokens: 1, output_tokens: 0 } });
    });
    const execute = (command, file) => invoke(['extraction', command, file, '--config', 'config.json'],
        { cwd, env: { OPENROUTER_API_KEY: 'fixture' } });
    const validation = await execute('validate', 'input.json');
    assert.equal(validation.code, 0, validation.error);
    assert.equal(JSON.parse(validation.output).outcome, 'unresolved');
    assert.deepEqual(calls, []);
    const batch = await execute('batch', 'batch.jsonl');
    assert.equal(batch.code, 0, batch.error);
    assert.deepEqual(calls, ['/api/alpha/extractions', 'vendor/b', 'vendor/b']);
});

test('inspect/validate never import custom modules or require credentials, and report provisional validation', async t => {
    const cwd = await setup(t, config());
    await writeFile(join(cwd, 'a.mjs'), 'throw Error("must not execute");');
    for (const command of ['inspect', 'validate']) {
        const result = await invoke([command, 'request.json', '--config', 'config.json'], { cwd });
        assert.equal(result.code, 0, result.error);
        const report = JSON.parse(result.output);
        assert.equal(report.validationScope, 'structure'); assert.deepEqual(report.provisional, ['a', 'b']);
    }
});

test('v2 ignores legacy selection environment, rejects registry-rewriting flags and supports direct override', async t => {
    const cwd = await setup(t, config({ priority: ['b'] }));
    const loaded = await loadConfig({ cwd, configPath: 'config.json', env: { DECISION_PROVIDER: 'jev', DECISION_MODEL: 'other', DECISION_TIMEOUT_MS: 'invalid' } });
    assert.equal(loaded.config.schemaVersion, 2);
    const result = await invoke(['evaluate', 'request.json', '--config', 'config.json', '--route', 'a'], { cwd });
    assert.equal(result.code, 0, result.error); assert.equal(JSON.parse(result.output).meta.routing.selectedRoute, 'a');
    const wrong = await invoke(['evaluate', 'request.json', '--config', 'config.json', '--model', 'other'], { cwd });
    assert.equal(wrong.code, 1); assert.equal(JSON.parse(wrong.error).error.code, 'NO_ELIGIBLE_ROUTE');
});

test('terminal ambiguity, suppressed prompts, EOF, and ordered batch blanks/errors stay off stdout', async t => {
    const cwd = await setup(t, config());
    await writeFile(join(cwd, 'input.jsonl'), JSON.stringify(request) + '\n\ninvalid\n' + JSON.stringify(request) + '\n');
    const io = streams(); io.stdin.isTTY = true; io.stderr.isTTY = true;
    let prompts = 0;
    io.stderr.on('data', buffer => { if (buffer.toString().includes('Selection:')) { prompts++; setTimeout(() => io.stdin.write('2\n'), 5); } });
    const code = await runCli(['batch', 'input.jsonl', '--config', 'config.json', '--interactive'], { ...io, cwd, env: {} });
    assert.equal(code, 1, io.error()); assert.equal(prompts, 2);
    const rows = io.output().trim().split('\n').map(JSON.parse);
    assert.deepEqual(rows.map(row => row.line), [1, 3, 4]);
    assert.equal(rows[0].result.meta.routing.selectedRoute, 'b'); assert.equal(rows[2].result.meta.routing.selectedRoute, 'b');
    const suppressed = await invoke(['evaluate', 'request.json', '--config', 'config.json', '--no-routing-prompt'], { cwd });
    assert.equal(JSON.parse(suppressed.error).error.code, 'ROUTING_AMBIGUOUS');
    const eof = streams(); eof.stdin.isTTY = true; eof.stderr.isTTY = true;
    eof.stderr.on('data', () => eof.stdin.end());
    assert.equal(await runCli(['evaluate', 'request.json', '--config', 'config.json', '--interactive'], { ...eof, cwd, env: {} }), 130);
});

test('unattended assisted preconditions apply with one candidate and piped input; interactive mode permits local resolution', async t => {
    const cwd = await setup(t, config({ policy: 'decision-assisted', candidates: ['a'] }));
    const unattended = await invoke(['evaluate', 'request.json', '--config', 'config.json'], { cwd });
    assert.equal(JSON.parse(unattended.error).error.code, 'CONFIGURATION_ERROR');
    const io = streams(); io.stdin.isTTY = true; io.stderr.isTTY = true;
    assert.equal(await runCli(['evaluate', 'request.json', '--config', 'config.json'], { ...io, cwd, env: {} }), 0);
    assert.equal(io.error(), '');
    const invalid = await invoke(['evaluate', '-', '--config', 'config.json', '--interactive'], { cwd });
    assert.equal(JSON.parse(invalid.error).error.code, 'USAGE_ERROR');
});

test('terminal EOF cancels later batch clarifications without reopening an ended input stream', async t => {
    const cwd = await setup(t, { ...config(), clarificationTimeoutMs: 50 });
    await writeFile(join(cwd, 'input.jsonl'), (JSON.stringify(request) + '\n').repeat(3));
    for (const endedBeforeStart of [false, true]) {
        const io = streams(); io.stdin.isTTY = true; io.stderr.isTTY = true;
        let prompts = 0;
        io.stderr.on('data', buffer => {
            if (buffer.toString().includes('Selection:')) { prompts++; io.stdin.end(); }
        });
        if (endedBeforeStart) await new Promise(resolve => {
            io.stdin.once('end', resolve); io.stdin.end(); io.stdin.resume();
        });
        const code = await runCli(['batch', 'input.jsonl', '--config', 'config.json', '--interactive'], { ...io, cwd, env: {} });
        assert.equal(code, 1, io.error());
        const rows = io.output().trim().split('\n').map(JSON.parse);
        assert.deepEqual(rows.map(row => [row.line, row.ok, row.error?.code]),
            [[1, false, 'ABORTED'], [2, false, 'ABORTED'], [3, false, 'ABORTED']]);
        assert.equal(prompts, endedBeforeStart ? 0 : 1);
    }
});

test('routing initialization creates a schema-valid registry without overwrite', async t => {
    const cwd = await temporaryWorkspace(t);
    const result = await invoke(['init', 'project', '--route', 'auto'], { cwd });
    assert.equal(result.code, 0, result.error);
    const value = JSON.parse(await readFile(join(cwd, 'project/decision.config.json'), 'utf8'));
    assert(schemaValid(value), JSON.stringify(schemaValid.errors)); assert.equal(value.defaultRoute, 'auto');
    assert.equal((await invoke(['init', 'project', '--route', 'auto'], { cwd })).code, 2);
});

test('all explicitly named credential values are scrubbed, including nonstandard variable names', async t => {
    const value = config({ priority: ['a'] }); value.routes.a.config.apiKeyEnv = 'ODD_NAME';
    const cwd = await setup(t, value);
    await writeFile(join(cwd, 'a.mjs'), `export function createProvider(options) { return { kind:'decision',name:'a',defaultModel:'a',
        async evaluate() { const error = new Error(); error.code='unused'; throw error; } }; }`);
    const result = await invoke(['evaluate', 'request.json', '--config', 'config.json'], { cwd, env: { ODD_NAME: 'private-credential' } });
    assert(!result.error.includes('private-credential'));
    // The credential can also occur in an otherwise valid route diagnostic identifier.
    value.routes['private-credential'] = value.routes.a; delete value.routes.a;
    value.routes.auto.candidates = ['private-credential']; value.routes.auto.priority = ['private-credential'];
    await writeFile(join(cwd, 'config.json'), JSON.stringify(value));
    const again = await invoke(['evaluate', 'request.json', '--config', 'config.json'], { cwd, env: { ODD_NAME: 'private-credential' } });
    assert(!again.error.includes('private-credential'));
});

test('registry initialization honors the selected default only in the new copy', async t => {
    const source = config();
    source.routes.disabled = { ...source.routes.a, enabled: false };
    source.routes.extract = { config: { provider: 'cloudflare-extraction' } };
    const cwd = await setup(t, source);
    const copy = (...flags) => invoke(['init', 'copy', '--config', 'config.json', ...flags], { cwd });
    for (const id of ['missing', 'disabled', 'extract']) {
        const invalid = await copy('--route', id);
        assert.equal(JSON.parse(invalid.error).error.code, 'CONFIGURATION_ERROR');
    }
    assert.equal(JSON.parse((await copy('--interactive')).error).error.code, 'USAGE_ERROR');
    const created = await copy('--route', 'b');
    assert.equal(created.code, 0, created.error);
    assert.deepEqual(JSON.parse(await readFile(join(cwd, 'config.json'), 'utf8')), source);
    const result = await invoke(['evaluate', 'request.json', '--config', 'copy/decision.config.json'], { cwd });
    assert.equal(result.code, 0, result.error);
    assert.equal(JSON.parse(result.output).meta.routing.selectedRoute, 'b');
});

test('a CLI module returning a native client cannot claim its native default by omission', async t => {
    const module = { provider: 'custom-decision', module: './wrapped.mjs' };
    const cwd = await setup(t, { schemaVersion: 2, defaultRoute: 'wrapper', routes: { wrapper: { config: module } } });
    const entry = new URL('../src/index.mjs', import.meta.url).href;
    await writeFile(join(cwd, 'wrapped.mjs'), `import { JevProvider } from ${JSON.stringify(entry)};
        export function createProvider() {
            return new JevProvider({ apiKey: 'fixture', maxRetries: 0, fetchImpl() { throw Error('Unexpected dispatch'); } });
        }`);
    await writeFile(join(cwd, 'single.json'), JSON.stringify(module));
    for (const [file, code] of [['single.json', 'CONFIGURATION_ERROR'], ['config.json', 'NO_ELIGIBLE_ROUTE']]) {
        const result = await invoke(['evaluate', 'request.json', '--config', file], { cwd });
        assert.equal(JSON.parse(result.error).error.code, code);
    }
});

test('CLI skips an unrelated module before import for an explicit model', async t => {
    const value = config({ priority: ['b', 'a'] });
    value.routes.b.config.module = './missing.mjs';
    const cwd = await setup(t, value);
    await writeFile(join(cwd, 'request.json'), JSON.stringify({ ...request, model: 'a' }));
    const result = await invoke(['evaluate', 'request.json', '--config', 'config.json'], { cwd });
    assert.equal(result.code, 0, result.error);
    assert.equal(JSON.parse(result.output).meta.routing.selectedModel, 'a');

    // An unbound CLI module cannot take a native ID or block its native API.
    delete value.routes.b.model;
    value.routes.a = { config: { provider: 'gemini-decisions' } };
    await writeFile(join(cwd, 'config.json'), JSON.stringify(value));
    const model = 'gemini-decision-1';
    await writeFile(join(cwd, 'request.json'), JSON.stringify({ ...request, model }));
    const transport = t.mock.method(globalThis, 'fetch', async (_, init) => {
        const body = JSON.parse(init.body);
        assert.equal(body.model, model);
        return Response.json(geminiResponse(body));
    });
    for (const command of ['inspect', 'validate', 'evaluate', 'batch']) {
        const run = await invoke([command, 'request.json', '--config', 'config.json'], { cwd, env: { GEMINI_API_KEY: 'fixture' } });
        assert.equal(run.code, 0, run.error);
        const output = JSON.parse(run.output);
        assert.equal(((output.result ?? output).meta?.routing ?? output).selectedRoute, 'a');
    }
    assert.equal(transport.mock.callCount(), 2);
});

test('OpenRouter presets and Decisions share literal IDs without claiming mixed-registry requests', async t => {
    const value = config({ priority: ['a', 'b'] });
    for (const id of ['a', 'b']) value.routes[id] = { allowGenerative: true,
        config: { provider: 'custom-generative', preset: 'openrouter', apiKeyEnv: 'KEY_' + id } };
    const cwd = await temporaryWorkspace(t);
    const env = { KEY_a: 'first-fixture', KEY_b: 'second-fixture' };
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (_, init) => {
        sent.push([init.headers.authorization, JSON.parse(init.body).model]);
        return Response.json({}, { status: 401 });
    });
    const run = (command, model) => invoke([command, 'request.json', '--config', 'config.json', '--model', model], { cwd, env });
    await writeFile(join(cwd, 'request.json'), JSON.stringify(request));
    await writeFile(join(cwd, 'config.json'), JSON.stringify(value));
    for (const model of ['vendor/new', 'luna']) {
        assert.equal((await run('validate', model)).code, 0);
        await run('evaluate', model);
        assert.deepEqual(sent.splice(0), [['Bearer first-fixture', model]]);
    }
    value.routes.b = { config: { provider: 'openrouter-decisions', apiKeyEnv: 'KEY_b' } };
    await writeFile(join(cwd, 'config.json'), JSON.stringify(value));
    for (const model of ['vendor/new', 'luna']) {
        const result = await run('validate', model);
        assert.equal(result.code, 0);
        assert.match((await run('evaluate', model)).error, /ROUTING_AMBIGUOUS/);
        assert.deepEqual(sent, []);
    }
    value.routes.b.model = 'luna';
    await writeFile(join(cwd, 'config.json'), JSON.stringify(value));
    await run('evaluate', 'luna');
    assert.deepEqual(sent.splice(0), [['Bearer second-fixture', 'luna']]);
    value.routes.b = { config: { provider: 'openai-decisions' }, enabled: false };
    await writeFile(join(cwd, 'config.json'), JSON.stringify(value));
    for (const model of ['vendor/new', 'luna']) assert.match((await run('evaluate', model)).error, /NO_ELIGIBLE_ROUTE/);
    assert.deepEqual(sent, []);
});

test('mixed automatic routing compares both CLI selectors within the matching API', async t => {
    const value = config();
    value.routes.a = { model: 'vendor/new', config: { provider: 'openrouter-decisions' } };
    value.routes.b = { config: { provider: 'gemini-decisions' } };
    const cwd = await setup(t, value);
    const model = ' vendor/new ';
    await writeFile(join(cwd, 'request.json'), JSON.stringify({ ...request, model }));
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (_, init) => {
        sent.push([init.method, JSON.parse(init.body).model]);
        return Response.json({ model: 'vendor/new', answers: { yes: { type: 'noul', noul: 0.5 } },
            usage: { input_tokens: 1, output_tokens: 0 } });
    });
    const run = (command, flag) => invoke([command, 'request.json', '--config', 'config.json', '--model', flag],
        { cwd, env: { OPENROUTER_API_KEY: 'fixture', GEMINI_API_KEY: 'fixture' } });
    for (const command of ['inspect', 'validate', 'evaluate', 'batch']) {
        const result = await run(command, 'vendor/new');
        assert.equal(result.code, 0, result.error);
        const output = JSON.parse(result.output);
        const meta = (output.result ?? output).meta;
        assert.equal((meta?.routing ?? output).selectedModel, 'vendor/new');
        if (meta) assert.equal(meta.routing.requestedModel, model);
    }
    assert.equal((await run('evaluate', 'vendor/other')).code, 2);
    assert.deepEqual(sent, [['POST', 'vendor/new'], ['POST', 'vendor/new']]);
    // The module treats spaces as significant. It cannot inherit OpenRouter's comparison.
    value.defaultRoute = 'b';
    value.routes.b = { model, config: { provider: 'custom-decision', module: './b.mjs' } };
    await writeFile(join(cwd, 'config.json'), JSON.stringify(value));
    const implicit = await run('evaluate', 'vendor/new');
    assert.equal(implicit.code, 0, implicit.error);
    assert.equal(JSON.parse(implicit.output).meta.routing.selectedRoute, 'a');
    const direct = await invoke(['evaluate', 'request.json', '--config', 'config.json', '--route', 'b', '--model', 'vendor/new'], { cwd });
    assert.equal(JSON.parse(direct.error).error.code, 'VALIDATION_ERROR');
});

test('CLI templates dispatch the type default or route model and never send an unspecified model', async t => {
    const cwd = await temporaryWorkspace(t);
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const path = new URL(url).pathname;
        sent.push(path.includes('/ai/run/') ? path.split('/').at(-1) : JSON.parse(init.body).model);
        return Response.json({}, { status: 401 });
    });
    for (const [provider, fallback, preset] of [
        ['jev', 'jev-latest'], ['gemini-decisions', 'gemini-decision-2'], ['openai-decisions', 'gpt-6-luna'],
        ['cloudflare-decisions', 'clef-2'], ['cloudflare-extraction', 'clairic'],
        ['openrouter-decisions'], ['openrouter-extraction'],
        ...['openai-compatible', 'openrouter', 'anthropic'].map(id => ['custom-generative', undefined, id]),
    ]) {
        const name = preset ?? provider;
        const prefix = provider.endsWith('-extraction') ? ['extraction'] : [];
        const env = { [KEY_ENVS[name]]: 'fixture', CLOUDFLARE_ACCOUNT_ID: 'account', JEV_MODEL: 'jev-preview' };
        // Exercise literal catalog IDs that have alias meanings on other APIs.
        const catalogId = { 'openrouter-decisions': 'clef', 'openrouter-extraction': 'clairic', openrouter: 'luna' };
        const model = fallback ? undefined : catalogId[name] ?? 'vendor/model';
        const created = await invoke([...prefix, 'init', name, '--route', 'auto', '--provider', provider,
            ...(preset ? ['--preset', preset] : []), ...(model ? ['--model', model] : [])], { cwd });
        assert.equal(created.code, 0, created.error);
        const file = join(cwd, name, 'decision.config.json');
        const registry = JSON.parse(await readFile(file, 'utf8'));
        assert(schemaValid(registry), JSON.stringify(schemaValid.errors));
        assert.equal(registry.routes.primary.model, model, name);
        const evaluate = () => invoke([...prefix, 'evaluate', join(name, 'request.json'), '--config', file], { cwd, env });
        // Stop at the first HTTP boundary, independently of response decoding.
        const attempt = await evaluate();
        assert.deepEqual(sent.splice(0), [fallback ?? model], name + ' ' + attempt.error);
        if (!fallback) {
            delete registry.routes.primary.model;
            await writeFile(file, JSON.stringify(registry));
            const missing = await evaluate();
            assert.match(missing.error, /NO_ELIGIBLE_ROUTE/, name);
            assert.deepEqual(sent, [], name);
        }
    }
});
