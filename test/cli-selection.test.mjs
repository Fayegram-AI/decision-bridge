// Exercise the public CLI boundary against the serialized network requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import Ajv from 'ajv/dist/2020.js';
import { runCli } from '../src/cli/main.mjs';
import { streams, temporaryWorkspace } from './support.mjs';
import { common, cloudflareResponse, envelope } from './cloudflare-fixtures.mjs';
import { geminiResponse, nativeRequest } from './gemini-fixtures.mjs';
import { jevResponse } from './jev-fixtures.mjs';

const env = { GEMINI_API_KEY: 'google-fixture', CLOUDFLARE_API_TOKEN: 'worker-fixture',
    CLOUDFLARE_ACCOUNT_ID: 'test', JEV_MODEL: 'jev-preview' };
async function invoke(cwd, command, input, ...flags) {
    const io = streams();
    io.stdin.end([input].flat().map(row => JSON.stringify(row)).join('\n'));
    const code = await runCli([command, '-', ...flags], { ...io, env, cwd });
    return { code, stdout: io.output(), stderr: io.error() };
}

test('invalid request models and invalid settings keep their error codes across CLI layers', async t => {
    const cwd = await temporaryWorkspace(t);
    const transport = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
    for (const flags of [[], ['--provider', 'gemini-decisions']]) {
        const batch = await invoke(cwd, 'batch', [null, ' ', 0].map(model => ({ ...common, model })), ...flags);
        for (const row of batch.stdout.trim().split('\n').map(JSON.parse)) {
            assert.equal(row.error.code, 'VALIDATION_ERROR');
        }
    }
    await writeFile(join(cwd, 'active.json'), JSON.stringify({ provider: 'gemini-decisions', model: 'gemini-decision-1' }));
    await writeFile(join(cwd, 'empty.env'), 'DECISION_MODEL=\n');
    const named = await invoke(cwd, 'validate', common, '--provider', 'gemini-decisions', '--env-file', 'empty.env');
    assert.equal(JSON.parse(named.stdout).resolvedModel, 'gemini-decision-2');
    for (const flags of [['--provider', 'openrouter-decisions', '--env-file', 'empty.env'],
        ['--config', 'active.json', '--model', 'clef-flash']]) {
        const result = await invoke(cwd, 'evaluate', common, ...flags);
        assert.equal(JSON.parse(result.stderr).error.code, 'CONFIGURATION_ERROR');
    }
    const saved = await invoke(cwd, 'validate', common, '--config', 'active.json', '--env-file', 'empty.env');
    assert.equal(JSON.parse(saved.stdout).resolvedModel, 'gemini-decision-1');
    assert.equal(transport.mock.callCount(), 0);
});

test('an OpenRouter provider can use an unscoped environment ID or a caller override', async t => {
    const cwd = await temporaryWorkspace(t);
    const flags = ['--env-file', 'settings.env', '--provider', 'openrouter-decisions'];
    for (const provider of ['', 'DECISION_PROVIDER=openrouter-decisions\n']) {
        await writeFile(join(cwd, 'settings.env'), provider + 'DECISION_MODEL=vendor/a\n');
        for (const [input, extra, expected] of [
            [common, [], 'vendor/a'], [common, ['--model', 'vendor/b'], 'vendor/b'],
            [{ ...common, model: 'vendor/c' }, [], 'vendor/c'],
        ]) {
            const result = await invoke(cwd, 'validate', input, ...flags, ...extra);
            assert.equal(result.code, 0, result.stderr);
            assert.equal(JSON.parse(result.stdout).resolvedModel, expected);
        }
    }
});

test('the first provider keeps an unassigned endpoint and requires its selected credential', async t => {
    const cwd = await temporaryWorkspace(t);
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        sent.push([new URL(url).origin, new Headers(init.headers).get('authorization'), JSON.parse(init.body).model]);
        return Response.json({}, { status: 401 });
    });
    const provider = ['--provider', 'openrouter-decisions'];
    const settings = { baseURL: 'https://proxy.invalid', apiKeyEnv: 'PROXY_KEY', model: 'vendor/item' };
    await writeFile(join(cwd, 'proxy.json'), JSON.stringify(settings));
    const origin = 'DECISION_BASE_URL=' + settings.baseURL + '\n';
    await writeFile(join(cwd, 'proxy.env'), origin + 'DECISION_API_KEY_ENV=PROXY_KEY\nDECISION_MODEL=vendor/item\n');
    await writeFile(join(cwd, 'incomplete.env'), origin);
    const inactive = { DECISION_MODEL: 'gemini-decision-1', DECISION_API_KEY_ENV: 'GEMINI_API_KEY',
        DECISION_BASE_URL: 'https://inactive.invalid', GEMINI_API_KEY: 'inactive-fixture' };
    for (const [source, extra] of [
        [['--config', 'proxy.json']], [['--env-file', 'proxy.env']],
        [['--config', 'proxy.json'], inactive],
        [['--config', 'proxy.json', '--model', settings.model], inactive],
    ]) {
        const io = streams();
        io.stdin.end(JSON.stringify(common));
        await runCli(['evaluate', '-', ...provider, ...source], { ...io, cwd,
            env: { OPENROUTER_API_KEY: 'default-fixture', PROXY_KEY: 'proxy-fixture', ...extra } });
        assert.deepEqual(sent.splice(0), [[settings.baseURL, 'Bearer proxy-fixture', settings.model]]);
    }
    const missing = await invoke(cwd, 'validate', common, ...provider, '--model', settings.model, '--env-file', 'incomplete.env');
    assert.match(JSON.parse(missing.stderr).error.message, /apiKeyEnv/);
});

test('provider selection completes an environment model without guessing another API from its spelling', async t => {
    const cwd = await temporaryWorkspace(t);
    for (const [provider, extra, id] of [
        ['openrouter-decisions', [], 'luna'],
        ['custom-generative', ['--preset', 'openrouter'], 'luna'],
        ['custom-generative', ['--preset', 'anthropic'], 'vendor/a'],
        ['custom-decision', ['--provider-module', 'example.mjs'], 'vendor/a'],
    ]) {
        for (const owner of ['', 'DECISION_PROVIDER=' + provider + '\n']) {
            await writeFile(join(cwd, 'settings.env'), owner + 'DECISION_MODEL=' + id + '\n');
            const flags = ['--env-file', 'settings.env', '--provider', provider, ...extra];
            const result = await invoke(cwd, 'validate', common, ...flags);
            assert.equal(result.code, 0, result.stderr);
            assert.equal(JSON.parse(result.stdout).resolvedModel, provider === 'custom-decision' ? undefined : id);
        }
    }
});

test('CLI selectors retain their spelling and use the same normalized ID in validation and dispatch', async t => {
    const cwd = await temporaryWorkspace(t);
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const body = JSON.parse(init.body);
        sent.push(body.model);
        if (String(url).endsWith('/systemone')) return Response.json(jevResponse(body));
        if (String(url).endsWith('/decisions')) return Response.json(geminiResponse(body));
        const text = JSON.stringify({ answers: { q: { noul: 0.7 } } });
        if (String(url).endsWith('/messages')) {
            assert.equal(body.output_config.format.type, 'json_schema');
            return Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });
        }
        return Response.json({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
    });
    for (const [provider, id, extra, request] of [
        ['jev', 'jev-latest', ['--native'], common],
        ['gemini-decisions', 'gemini-decision-1', ['--native'], nativeRequest],
        ['custom-generative', 'vendor/a', ['--preset', 'openai-compatible'], common],
        ['custom-generative', 'claude-opus-5-5', ['--preset', 'anthropic'], common],
    ]) {
        const model = ' ' + id + ' ';
        const flags = ['--provider', provider, ...extra, '--api-key-env', 'GEMINI_API_KEY'];
        for (const [row, selector] of [[request, ['--model', model]], [{ ...request, model }, ['--model', id]]]) {
            const validation = await invoke(cwd, 'validate', row, ...flags, ...selector);
            assert.equal(validation.code, 0, validation.stderr);
            assert.equal(JSON.parse(validation.stdout).resolvedModel, id);
            const result = await invoke(cwd, 'evaluate', row, ...flags, ...selector);
            assert.equal(result.code, 0, result.stderr);
            const { meta } = JSON.parse(result.stdout);
            assert.equal(meta.requestedModel, model);
            assert.equal(meta.resolvedModel, id);
            assert.deepEqual(sent.splice(0), [id]);
        }
    }
});

test('offline validation and dispatch reject invalid endpoint settings before network access', async t => {
    const cwd = await temporaryWorkspace(t);
    const compatible = ['--provider', 'custom-generative', '--preset', 'openai-compatible', '--no-auth'];
    const remote = ['--base-url', 'https://remote.invalid'];
    const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
    for (const route of [[], ['--route', 'auto']]) {
        const io = streams();
        const code = await runCli(['init', route.length ? 'routed' : 'direct', '--provider', 'gemini-decisions', ...remote, ...route],
            { ...io, cwd, env: { GEMINI_API_KEY: 'fixture' } });
        assert.equal(code, 2);
        assert.match(JSON.parse(io.error()).error.message, /apiKeyEnv/);
    }
    for (const flags of [compatible, [...compatible, ...remote], ['--provider', 'openrouter-decisions', ...remote],
        ['--provider', 'openrouter-decisions', '--base-url', 'https://remote.invalid/v1', '--api-key-env', 'API_KEY']]) {
        for (const command of ['validate', 'evaluate']) {
            const result = await invoke(cwd, command, common, ...flags, '--model', 'vendor/a');
            assert.equal(result.code, 2, JSON.stringify(flags));
            assert.equal(JSON.parse(result.stderr).error.code, 'CONFIGURATION_ERROR');
        }
    }
    const local = await invoke(cwd, 'validate', common, ...compatible, '--base-url', 'http://localhost:8080/v1', '--model', 'vendor/a');
    assert.equal(local.code, 0, local.stderr);
    const profile = { provider: 'custom-generative', preset: 'openai-compatible', baseURL: 'https://remote.invalid/v1' };
    await writeFile(join(cwd, 'profile.json'), JSON.stringify(profile));
    const supplied = await invoke(cwd, 'validate', common, '--config', 'profile.json', '--api-key-env', 'API_KEY', '--model', 'vendor/a');
    assert.equal(supplied.code, 0, supplied.stderr);
    const route = { model: 'vendor/a', allowGenerative: true, config: { ...profile, noAuth: true } };
    await writeFile(join(cwd, 'routes.json'), JSON.stringify({ schemaVersion: 2, defaultRoute: 'p', routes: { p: route } }));
    for (const command of ['inspect', 'validate', 'evaluate']) {
        const result = await invoke(cwd, command, common, '--config', 'routes.json');
        assert.equal(JSON.parse(result.stderr).error.code, 'CONFIGURATION_ERROR');
    }
    assert.equal(calls.mock.callCount(), 0);
});

test('standalone JSONL selects the provider and credential per row without carrying a model across rows', async t => {
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const body = JSON.parse(init.body);
        const google = new URL(url).hostname === 'generativelanguage.googleapis.com';
        sent.push([body.model, google ? init.headers['x-goog-api-key'] : init.headers.authorization]);
        return Response.json(google ? geminiResponse(body) : envelope(cloudflareResponse(body)));
    });
    const cwd = await temporaryWorkspace(t);
    const rows = ['gemini-decision-1', 'unknown', '@cf/cloudflare/clef-flash', 'gemini-decision-1', 'clef-flash']
        .map(model => ({ ...common, model }));
    const result = await invoke(cwd, 'batch', rows, '--concurrency', '3');
    assert.equal(result.code, 1, result.stderr);
    assert.deepEqual(result.stdout.trim().split('\n').map(JSON.parse).map(row => row.result?.meta.resolvedModel ?? row.error.code),
        ['gemini-decision-1', 'CONFIGURATION_ERROR', 'clef-flash', 'gemini-decision-1', 'clef-flash']);
    assert.deepEqual(sent.sort(), [['clef-flash', 'Bearer worker-fixture'], ['clef-flash', 'Bearer worker-fixture'],
        ['gemini-decision-1', 'google-fixture'], ['gemini-decision-1', 'google-fixture']]);
    for (const flags of [['--model', 'gemini-decision-1'], ['--provider', 'gemini-decisions']]) {
        const validated = await invoke(cwd, 'validate', common, ...flags);
        assert.equal(JSON.parse(validated.stdout).model, flags[0] === '--model' ? flags[1] : 'gemini-decision-2');
    }
});

test('an inferred provider respects explicit endpoints without sharing unscoped batch credentials', async t => {
    const cwd = await temporaryWorkspace(t);
    const row = { ...common, model: 'gemini-decision-1' };
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        calls++;
        assert.equal(new URL(url).origin, 'https://fixture.example');
        assert.equal(init.headers['x-goog-api-key'], env.GEMINI_API_KEY);
        return Response.json(geminiResponse(JSON.parse(init.body)));
    });
    const flags = ['--base-url', 'https://fixture.example', '--api-key-env', 'GEMINI_API_KEY'];
    assert.equal((await invoke(cwd, 'evaluate', row, ...flags)).code, 0);
    assert.equal((await invoke(cwd, 'batch', [row], ...flags, '--model', row.model)).code, 0);
    const mixed = await invoke(cwd, 'batch', [row, { ...row, model: 'clef' }], ...flags);
    const [first, second] = mixed.stdout.trim().split('\n').map(JSON.parse);
    assert.equal(first.ok, true);
    assert.equal(second.error.code, 'CONFIGURATION_ERROR');
    assert.equal(calls, 3);
});

test('permission applies only below provider defaults and cannot be enabled by a fallback ID', async t => {
    const cwd = await temporaryWorkspace(t);
    const run = async (settings, variables, flags, expected, input = common) => {
        await writeFile(join(cwd, 'policy.json'), JSON.stringify(settings));
        const io = streams();
        io.stdin.end(JSON.stringify(input));
        await runCli(['validate', '-', '--config', 'policy.json', ...flags], { ...io, cwd, env: variables });
        const result = JSON.parse(io.output() || io.error());
        assert.deepEqual(result.error?.code ?? [result.resolvedModel, result.modelOrigin], expected);
    };
    const disabled = { DECISION_ALLOW_MODEL_FALLBACK: 'false', DECISION_MODEL: 'vendor/e' };
    const malformed = { ...disabled, DECISION_ALLOW_MODEL_FALLBACK: 'yes' };
    const configured = { provider: 'openrouter-decisions', fallbackModel: 'vendor/u' };
    await run(configured, disabled, ['--fallback-model', 'vendor/f'], 'VALIDATION_ERROR');
    await run(configured, disabled, [], ['vendor/request', 'request'], { ...common, model: 'vendor/request' });
    await run(configured, disabled, ['--allow-model-fallback'], ['vendor/u', 'user-fallback']);
    await run(configured, malformed, [], 'CONFIGURATION_ERROR');
    await run(configured, malformed, ['--no-model-fallback'], 'VALIDATION_ERROR');
    await run({ ...configured, allowModelFallback: true }, malformed, ['--fallback-model', 'vendor/f'], ['vendor/f', 'user-fallback']);
    await run({ ...configured, allowModelFallback: true }, {}, ['--no-model-fallback'], 'VALIDATION_ERROR');
    await run({ ...configured, allowModelFallback: false }, {}, ['--allow-model-fallback'], ['vendor/u', 'user-fallback']);
    await run(configured, {}, ['--allow-model-fallback', '--no-model-fallback'], 'USAGE_ERROR');
    await run({ provider: 'openrouter-decisions' }, { DECISION_MODEL: 'vendor/e' }, [], ['vendor/e', 'environment']);
    await run({ provider: 'gemini-decisions' }, disabled, [], ['gemini-decision-2', 'default']);
    await run({ provider: 'cloudflare-decisions' }, disabled, [], ['clef-2', 'default']);
    await run({ provider: 'openai-decisions' }, disabled, [], ['gpt-6-luna', 'default']);
    await run({ provider: 'jev' }, { JEV_MODEL: 'jev-preview' }, [], ['jev-latest', 'default']);
    await run({}, { JEV_MODEL: 'jev-preview' }, [], ['jev-preview', 'environment']);
    await run({}, { JEV_MODEL: '   ' }, [], 'CONFIGURATION_ERROR');
    await run({}, { JEV_MODEL: 'opaque-build' }, [], ['opaque-build', 'environment']);
    await run({}, { JEV_MODEL: 'gemini-decision-1' }, [], 'CONFIGURATION_ERROR');
    await run({}, disabled, [], 'VALIDATION_ERROR');
    await run({}, {}, ['--fallback-model', 'vendor/opaque'], 'CONFIGURATION_ERROR');
    await run({}, { DECISION_MODEL: 'clef-flash' }, ['--fallback-model', 'gemini-decision-1'], ['gemini-decision-1', 'user-fallback']);
    await run({ provider: 'custom-generative', preset: 'anthropic', fallbackModel: 'gemini-decision-1' },
        { DECISION_MODEL: 'vendor/e' }, [], 'CONFIGURATION_ERROR');
    await run({ provider: 'custom-generative', preset: 'openrouter' }, disabled, [], [undefined, undefined]);
});

test('a deferred provider supplies its own default or policy before the CLI resolves lower sources', async t => {
    const cwd = await temporaryWorkspace(t);
    await writeFile(join(cwd, 'factory.mjs'), `export function createProvider(options) {
        if ('model' in options || 'fallbackModel' in options) throw new Error('Unexpected binding');
        return { kind: 'decision', name: 'factory', defaultModel: options.defaultModel,
            get allowModelFallback() { return options.enabled; },
            get fallbackModel() { return options.alternative; },
            async evaluate(request) { return { model: request.model, answers: { q: { type: 'noul', noul: 0.8 } },
                usage: { input_tokens: null, output_tokens: null } }; } };
    }`);
    for (const [options, flags, expected] of [
        [{ defaultModel: 'factory-default' }, ['--no-model-fallback'], ['factory-default', 'default']],
        [{ defaultModel: 'jev-latest' }, ['--fallback-model', 'vendor/u'], 'CONFIGURATION_ERROR'],
        [{}, [], ['vendor/e', 'environment']],
        [{}, ['--fallback-model', 'vendor/u'], ['vendor/u', 'user-fallback']],
        [{ enabled: false }, [], 'VALIDATION_ERROR'],
        [{ alternative: 'vendor/class' }, [], ['vendor/class', 'user-fallback']],
        [{ enabled: false }, ['--allow-model-fallback'], ['vendor/e', 'environment']],
    ]) {
        const file = { provider: 'custom-decision', module: './factory.mjs', options };
        await writeFile(join(cwd, 'factory.json'), JSON.stringify(file));
        for (const command of ['validate', 'evaluate']) {
            const io = streams();
            io.stdin.end(JSON.stringify({ state: 'value', questions: { q: { type: 'noul', instructions: 'Check' } } }));
            await runCli([command, '-', '--config', 'factory.json', ...flags], { ...io, cwd, env: { DECISION_MODEL: 'vendor/e' } });
            const result = JSON.parse(io.output() || io.error());
            if (command === 'validate') assert.deepEqual([result.validationScope, result.model], ['structure', null]);
            else assert.deepEqual(result.error?.code ?? [result.model, result.meta.modelOrigin], expected);
        }
    }
});

test('model-only configurations and registry filters agree across schema, inspect, validation and execution', async t => {
    const cwd = await temporaryWorkspace(t);
    const valid = new Ajv({ strict: false }).compile(JSON.parse(await readFile(
        new URL('../schemas/decision.config.schema.json', import.meta.url), 'utf8')));
    const registry = { schemaVersion: 2, defaultRoute: 'p', routes: {
        p: { model: 'clef-flash', config: { accountId: 'test' } },
    } };
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async (_, init) => {
        const body = JSON.parse(init.body);
        assert.equal(body.model, 'clef-flash');
        calls++;
        return Response.json(envelope(cloudflareResponse(body)));
    });
    const file = join(cwd, 'file.json');
    const input = { ...common, model: 'clef-flash' };
    for (const config of [registry, { model: 'clef-flash', accountId: 'test' }]) {
        assert.equal(valid(config), true, JSON.stringify(valid.errors));
        await writeFile(file, JSON.stringify(config));
        const flags = ['--config', file, '--model', '@cf/cloudflare/clef-flash'];
        for (const command of config === registry ? ['inspect', 'validate', 'evaluate'] : ['validate', 'evaluate']) {
            const result = await invoke(cwd, command, input, ...flags);
            assert.equal(result.code, 0, result.stderr);
            const body = JSON.parse(result.stdout);
            assert.equal(body.selectedModel ?? body.resolvedModel ?? body.meta.resolvedModel, 'clef-flash');
            if (command === 'evaluate') assert.equal(body.meta.requestedModel, input.model);
        }
        const batch = await invoke(cwd, 'batch', [input, common, { ...input, model: 'clef' }], ...flags);
        assert.equal(batch.code, 1, batch.stderr);
        const rows = batch.stdout.trim().split('\n').map(JSON.parse);
        assert.deepEqual(rows.map(row => row.ok), [true, true, false]);
        assert.deepEqual(rows.slice(0, 2).map(row => row.result.meta.requestedModel), [input.model, flags.at(-1)]);
        assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), config);
    }
    assert.equal(calls, 6);
});


test('provider-specific budgets follow model-only inference in standalone and routed profiles', async t => {
    const cwd = await temporaryWorkspace(t);
    const wide = { maxRequestBytes: 80 * 1024 * 1024 };
    const model = 'gemini-decision-1';
    for (const profile of [{ model, ...wide }, { provider: 'gemini-decisions', ...wide },
        { schemaVersion: 2, defaultRoute: 'p', routes: { p: { model, config: wide } } }]) {
        await writeFile(join(cwd, 'profile.json'), JSON.stringify(profile));
        const reply = await invoke(cwd, 'validate', common, '--config', 'profile.json');
        assert.equal(reply.code, 0, reply.stderr);
    }
    await writeFile(join(cwd, 'profile.json'), JSON.stringify({ ...wide, model: 'clef' }));
    const other = await invoke(cwd, 'validate', common, '--config', 'profile.json');
    assert.equal(other.code, 2);
});

test('a caller can override an environment model per row without changing an explicit provider', async t => {
    const cwd = await temporaryWorkspace(t);
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const body = JSON.parse(init.body);
        sent.push(body.model);
        return Response.json(new URL(url).hostname === 'generativelanguage.googleapis.com'
            ? geminiResponse(body) : envelope(cloudflareResponse(body)));
    });
    const flags = ['--env-file', 'settings.env'];
    await writeFile(join(cwd, 'settings.env'), 'DECISION_MODEL=gemini-decision-1\n');
    const explicit = { ...common, model: 'gemini-decision-2' };
    const other = { ...common, model: 'clef-2' };
    const rows = [common, explicit, other, common];
    for (const provider of [[], ['--provider', 'gemini-decisions']]) {
        const batch = await invoke(cwd, 'batch', rows, ...flags, ...provider, '--concurrency', '2');
        const results = batch.stdout.trim().split('\n').map(JSON.parse);
        const expected = provider.length ? ['gemini-decision-2', 'gemini-decision-2', undefined, 'gemini-decision-2']
            : ['gemini-decision-1', 'gemini-decision-2', 'clef-2', 'gemini-decision-1'];
        assert.deepEqual(results.map(row => row.result?.meta.resolvedModel), expected);
        assert.deepEqual(sent.splice(0).sort(), expected.filter(Boolean).sort());
    }
    const conflict = await invoke(cwd, 'evaluate', explicit, ...flags, '--model', 'gemini-decision-1');
    assert.equal(JSON.parse(conflict.stderr).error.code, 'VALIDATION_ERROR');
    assert.equal((await invoke(cwd, 'schema', explicit, ...flags)).code, 0);
    const switched = await invoke(cwd, 'validate', common, ...flags, '--provider', 'cloudflare-decisions');
    assert.equal(JSON.parse(switched.stdout).model, 'clef-2');
    await writeFile(join(cwd, 'saved.json'), JSON.stringify({ provider: 'gemini-decisions', model: explicit.model }));
    const saved = [...flags, '--config', 'saved.json'];
    assert.equal((await invoke(cwd, 'validate', explicit, ...saved)).code, 0);
    const batch = await invoke(cwd, 'batch', [common, { ...common, model: 'gemini-decision-1' }, explicit], ...saved);
    assert.deepEqual(batch.stdout.trim().split('\n').map(line => {
        const row = JSON.parse(line);
        return row.ok ? row.result.meta.resolvedModel : row.error.code;
    }), [explicit.model, 'VALIDATION_ERROR', explicit.model]);
    assert.deepEqual(sent.splice(0), [explicit.model, explicit.model]);
    assert.equal((await invoke(cwd, 'evaluate', common, ...saved, '--model', 'gemini-decision-1')).code, 2);
    const jev = await invoke(cwd, 'validate', { ...common, model: 'jev-latest' }, '--provider', 'jev');
    assert.equal(JSON.parse(jev.stdout).model, 'jev-latest');
    assert.deepEqual(sent, []);
});

test('init keeps runtime fallbacks out of profiles and preserves explicit bindings', async t => {
    const cwd = await temporaryWorkspace(t);
    const model = 'gemini-decision-2';
    await writeFile(join(cwd, 'active.json'), JSON.stringify({ provider: 'gemini-decisions', model }));
    for (const [folder, flags, fallback, requested, binding] of [
        ['inferred', [], 'gemini-decision-1', model],
        ['routed', ['--provider', 'gemini-decisions', '--route', 'auto'], 'gemini-decision-1', model],
        ['saved', ['--config', 'active.json'], 'gemini-decision-1', model, model],
        ['flag', ['--model', model, '--route', 'auto'], 'gemini-decision-1', model, model],
        ['legacy', ['--provider', 'jev'], undefined, 'jev-latest'],
        ['native', ['--provider', 'openrouter-decisions', '--native'], 'vendor/a', 'vendor/b'],
    ]) {
        const io = streams();
        const code = await runCli(['init', folder, ...flags], { ...io, cwd, env: { ...env, DECISION_MODEL: fallback } });
        assert.equal(code, 0, io.error());
        const path = join(cwd, folder, 'decision.config.json');
        const config = JSON.parse(await readFile(path, 'utf8'));
        const sample = JSON.parse(await readFile(join(cwd, folder, 'request.json'), 'utf8'));
        if (folder === 'inferred') assert.equal(config.provider, 'gemini-decisions');
        assert.equal((config.routes?.primary ?? config).model, binding, folder);
        assert.equal(sample.model, undefined);
        const result = await invoke(cwd, 'validate', { ...sample, model: requested }, '--config', path,
            ...(flags.includes('--native') ? ['--native'] : []));
        assert.equal(result.code, 0, result.stderr);
        const output = JSON.parse(result.stdout);
        assert.equal(output.selectedModel ?? output.resolvedModel, requested);
    }
});

test('an inferred provider cannot erase a saved model or transfer its connection settings', async t => {
    const cwd = await temporaryWorkspace(t);
    const file = join(cwd, 'model.json');
    const owner = { model: 'gemini-decision-1', baseURL: 'https://original.invalid', apiKeyEnv: 'ORIGINAL' };
    await writeFile(file, JSON.stringify(owner));
    const transport = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
    for (const command of ['validate', 'evaluate']) {
        const result = await invoke(cwd, command, common, '--config', file, '--provider', 'cloudflare-decisions');
        assert.equal(result.code, 2, result.stdout);
        assert.match(JSON.parse(result.stderr).error.message, /model is incompatible with the selected provider/i);
    }
    assert.equal(transport.mock.callCount(), 0);
    const literal = await invoke(cwd, 'validate', common, '--config', file, '--provider', 'openrouter-decisions');
    assert.equal(literal.code, 0, literal.stderr);
    assert.equal(JSON.parse(literal.stdout).resolvedModel, owner.model);
    await writeFile(file, JSON.stringify({ ...owner, provider: 'gemini-decisions' }));
    const switched = await invoke(cwd, 'validate', common, '--config', file, '--provider', 'cloudflare-decisions');
    assert.equal(JSON.parse(switched.stdout).resolvedModel, 'clef-2');
});

test('providerless fallback profiles keep each inferred connection with its own provider', async t => {
    const cwd = await temporaryWorkspace(t);
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const body = JSON.parse(init.body);
        const key = init.headers['x-goog-api-key'];
        sent.push([new URL(url).origin, key ?? init.headers.authorization, body.model]);
        return Response.json(key ? geminiResponse(body) : envelope(cloudflareResponse(body)));
    });
    const google = 'https://google-proxy.invalid';
    const cloud = 'https://cloud-proxy.invalid';
    const init = streams();
    assert.equal(await runCli(['init', 'profile', '--fallback-model', 'gemini-decision-1',
        '--base-url', google, '--api-key-env', 'GEMINI_API_KEY'], { ...init, env, cwd }), 0, init.error());
    const flags = ['--config', 'profile/decision.config.json'];
    await writeFile(join(cwd, 'cloud.env'), 'DECISION_MODEL=clef-2\nDECISION_BASE_URL=' + cloud +
        '\nDECISION_API_KEY_ENV=CLOUDFLARE_API_TOKEN\nDECISION_ACCOUNT_ID=proxy-account\n');
    const layered = [...flags, '--env-file', 'cloud.env'];
    const cloudRow = { ...common, model: 'clef-2' };
    const googleRow = { ...common, model: 'gemini-decision-2' };
    const batch = await invoke(cwd, 'batch', [common, cloudRow, googleRow], ...layered, '--concurrency', '1');
    assert.equal(batch.code, 0, batch.stdout);
    assert.deepEqual(sent.splice(0), [
        [google, 'google-fixture', 'gemini-decision-1'],
        [cloud, 'Bearer worker-fixture', 'clef-2'],
        [google, 'google-fixture', 'gemini-decision-2'],
    ]);
    for (const args of [['--provider', 'gemini-decisions'], ['--model', googleRow.model]]) {
        const result = await invoke(cwd, 'evaluate', common, ...layered, ...args, '--no-model-fallback');
        assert.equal(result.code, 0, result.stderr);
        assert.deepEqual(sent.splice(0), [[google, 'google-fixture', googleRow.model]]);
    }
    for (const args of [[], ['--provider', 'cloudflare-decisions']]) {
        const result = await invoke(cwd, 'evaluate', cloudRow, ...flags, ...args);
        assert.equal(result.code, 0, result.stderr);
        assert.deepEqual(sent.splice(0), [['https://api.cloudflare.com', 'Bearer worker-fixture', cloudRow.model]]);
    }
});

test('selecting a provider in the environment isolates credentials from a model-only profile', async t => {
    const cwd = await temporaryWorkspace(t);
    await writeFile(join(cwd, 'google.json'), JSON.stringify({ model: 'gemini-decision-2',
        baseURL: 'https://other.invalid', apiKeyEnv: 'GOOGLE_PROXY_KEY' }));
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        sent.push([new URL(url).origin, new Headers(init.headers).get('authorization'), JSON.parse(init.body).model]);
        return Response.json({}, { status: 401 });
    });
    const io = streams();
    io.stdin.end(JSON.stringify(common));
    await runCli(['evaluate', '-', '--config', 'google.json'], { ...io, cwd, env: {
        DECISION_PROVIDER: 'openrouter-decisions', OPENROUTER_API_KEY: 'fixture', GOOGLE_PROXY_KEY: 'other-fixture',
    } });
    assert.deepEqual(sent, [['https://openrouter.ai', 'Bearer fixture', 'gemini-decision-2']]);
});

test('a model in another layer never authorizes sharing one connection across a stream', async t => {
    const cwd = await temporaryWorkspace(t);
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const body = JSON.parse(init.body);
        const key = init.headers['x-goog-api-key'];
        sent.push([body.model, key ?? init.headers.authorization]);
        return Response.json(key ? geminiResponse(body) : envelope(cloudflareResponse(body)));
    });
    const google = 'gemini-decision-2';
    const cloud = 'clef-2';
    const environment = { DECISION_MODEL: google };
    const unscoped = { apiKeyEnv: 'APP_KEY' };
    const fallback = { fallbackModel: google };
    for (const [profile, variables, flags] of [
        [{}, environment, ['--api-key-env', 'APP_KEY']],
        [unscoped, environment, ['--no-model-fallback']],
        [fallback, { DECISION_API_KEY_ENV: 'APP_KEY' }, []],
    ]) {
        await writeFile(join(cwd, 'config.json'), JSON.stringify(profile));
        for (const order of [[google, cloud], [cloud, google]]) {
            const io = streams();
            io.stdin.end(order.map(model => JSON.stringify({ ...common, model })).join('\n'));
            await runCli(['batch', '-', '--config', 'config.json', ...flags], {
                ...io, cwd, env: { ...env, APP_KEY: 'stream-fixture', ...variables },
            });
            const [first, second] = io.output().trim().split('\n').map(JSON.parse);
            assert.equal(first.ok, true);
            assert.equal(second.error?.code, 'CONFIGURATION_ERROR');
            assert.deepEqual(sent.splice(0), [[order[0], order[0] === cloud ? 'Bearer stream-fixture' : 'stream-fixture']]);
        }
    }
    // A same-layer selector scopes these flags. Other providers use their own credentials.
    const result = await invoke(cwd, 'batch', [cloud, google].map(model => ({ ...common, model })),
        '--concurrency', '1', '--fallback-model', google, '--api-key-env', 'GEMINI_API_KEY');
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(sent, [[cloud, 'Bearer worker-fixture'], [google, 'google-fixture']]);
});

test('native request overrides follow the provider selected by their own configuration layer', async t => {
    const cwd = await temporaryWorkspace(t);
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (_, init) => {
        const body = JSON.parse(init.body);
        sent.push(body.model);
        return Response.json(init.headers['x-goog-api-key'] ? geminiResponse(body) : envelope(cloudflareResponse(body)));
    });
    const gemini = { ...nativeRequest, model: 'gemini-decision-2' };
    const cloud = { ...common, options: { rejectIfBusy: true } };
    const args = ['--native', '--fallback-model', 'clef-2'];
    for (const flag of ['--reject-if-busy', '--no-reject-if-busy']) {
        const valid = await invoke(cwd, 'validate', gemini, ...args, flag);
        assert.equal(valid.code, 0, valid.stderr);
        const batch = await invoke(cwd, 'batch', [cloud, gemini], ...args, flag, '--concurrency', '1');
        const results = batch.stdout.trim().split('\n').map(JSON.parse);
        const enabled = flag === '--reject-if-busy';
        assert.equal(batch.code, enabled ? 1 : 0, batch.stderr);
        assert.deepEqual(results.map(row => row.result?.meta.resolvedModel ?? row.error.code),
            [enabled ? 'UNSUPPORTED_CAPABILITY' : 'clef-2', gemini.model]);
        assert.deepEqual(sent.splice(0), enabled ? [gemini.model] : ['clef-2', gemini.model]);
    }
});
