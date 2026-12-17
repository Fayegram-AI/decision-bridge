// Exercise generated files through the CLI without adding a selector to request.json.
import test from 'node:test';
import Ajv from 'ajv/dist/2020.js';
import { validateConfig } from '../src/cli/config-validation.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { KEY_ENVS } from '../src/cli/credentials.mjs';
import { runCli } from '../src/cli/main.mjs';
import { streams, temporaryWorkspace } from './support.mjs';

// The expected outgoing IDs are independent of Core's model resolver.
for (const [provider, environment, saved, defaultId, preset] of [
    ['jev', 'jev-preview', 'jev-latest', 'jev-latest'],
    ['gemini-decisions', 'gemini-decision-1', 'gemini-decision-1', 'gemini-decision-2'],
    ['cloudflare-decisions', 'clef-omni', 'clef-flash', 'clef-2'],
    ['cloudflare-extraction', 'clairic-flash', 'clairic-flash', 'clairic'],
    ['openai-decisions', 'default', 'luna', 'gpt-6-luna'],
    ['openrouter-decisions', 'vendor/a', 'luna'],
    ['openrouter-extraction', 'vendor/a', 'clairic'],
    ...['openai-compatible', 'openrouter', 'anthropic'].map(name =>
        ['custom-generative', 'vendor/a', 'vendor/b', undefined, name]),
]) {
    test(`generated ${preset ?? provider} profiles execute the original sample with the selected model`, async t => {
        const cwd = await temporaryWorkspace(t);
        const credentials = { [KEY_ENVS[preset ?? provider]]: 'fixture', CLOUDFLARE_ACCOUNT_ID: 'account' };
        const env = { ...credentials, DECISION_MODEL: environment };
        const prefix = provider.endsWith('-extraction') ? ['extraction'] : [];
        const modes = ['common', 'routed'];
        if (!preset && provider !== 'cloudflare-extraction') modes.push('native');
        if (provider === 'openrouter-decisions') modes.push('unified');
        const sent = [];
        t.mock.method(globalThis, 'fetch', async (url, init) => {
            const path = new URL(url).pathname;
            sent.push([init.method, path.includes('/ai/run/') ? path.split('/').at(-1) : JSON.parse(init.body).model]);
            // Stop after capturing the outgoing model, independently of response decoding.
            return Response.json({}, { status: 401 });
        });
        for (const mode of modes) for (const bound of [false, true]) {
            const folder = mode + (bound ? '-saved' : '-open');
            const routed = mode === 'routed';
            const format = mode === 'unified' ? ['--native', '--unified'] : mode === 'native' ? ['--native'] : [];
            const io = streams();
            const code = await runCli([...prefix, 'init', folder, '--provider', provider, ...format,
                ...(routed ? ['--route', 'auto'] : []), ...(preset ? ['--preset', preset] : []),
                ...(bound ? ['--model', saved] : [])], { ...io, cwd, env });
            assert.equal(code, 0, io.error());
            const file = join(cwd, folder, 'decision.config.json');
            const request = join(cwd, folder, 'request.json');
            const config = JSON.parse(await readFile(file, 'utf8'));
            assert.equal((routed ? config.routes.primary : config).model, bound ? saved : undefined);
            assert.equal(JSON.parse(await readFile(request, 'utf8')).model, undefined);
            const evaluate = async (runtime, expected, flags = []) => {
                const execution = streams();
                await runCli([...prefix, 'evaluate', request, '--config', file, ...format, ...flags],
                    { ...execution, cwd, env: runtime });
                assert.deepEqual(sent.splice(0), expected ? [['POST', expected]] : [], folder + ' ' + execution.error());
                if (!expected) assert.equal(JSON.parse(execution.error()).error.code,
                    routed ? 'NO_ELIGIBLE_ROUTE' : 'VALIDATION_ERROR');
            };
            const selected = provider === 'openai-decisions' ? 'gpt-6-luna' : saved;
            const fallback = defaultId ?? environment;
            await evaluate(env, bound ? selected : routed ? defaultId : fallback);
            if (bound) {
                await evaluate({ ...credentials, DECISION_MODEL: 'unrelated/model' }, selected);
                await evaluate(credentials, selected);
            } else {
                await evaluate(env, selected, ['--model', saved]);
                if (!routed) await evaluate(credentials, defaultId);
            }
        }
    });
}

test('profile generation preserves authored fallback and permission independently of inference', async t => {
    const cwd = await temporaryWorkspace(t);
    const validate = new Ajv({ strict: false }).compile(JSON.parse(await readFile(
        new URL('../schemas/decision.config.schema.json', import.meta.url), 'utf8')));
    const posted = [];
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
        posted.push(JSON.parse(init.body).model);
        return Response.json({}, { status: 401 });
    });
    for (const [id, prefix, flags, provider, expected] of [
        ['gemini-decision-1', [], [], undefined, 'gemini-decision-1'],
        ['clef-flash', [], ['--account-id', 'account'], undefined, 'clef-flash'],
        ['clairic-flash', ['extraction'], ['--account-id', 'account'], undefined, 'clairic-flash'],
        ['gemini-decision-1', [], ['--no-model-fallback'], 'gemini-decisions', 'gemini-decision-2'],
        ['vendor/a', [], ['--route', 'auto', '--allow-model-fallback'], 'openrouter-decisions', 'vendor/a'],
    ]) {
        const dir = id + (provider ?? '');
        const io = streams();
        const args = [...prefix, 'init', dir, '--fallback-model', id, ...flags, ...(provider ? ['--provider', provider] : [])];
        assert.equal(await runCli(args, { ...io, cwd, env: { DECISION_MODEL: 'unused' } }), 0, io.error());
        const configPath = join(cwd, dir, 'decision.config.json');
        const config = JSON.parse(await readFile(configPath, 'utf8'));
        const target = config.routes?.primary ?? config;
        assert.equal(target.model, undefined);
        assert.equal(target.fallbackModel, id);
        assert.equal((target.config ?? target).provider, provider);
        assert.equal(config.allowModelFallback, provider ? !!config.routes : undefined);
        assert.equal(validate(config), true, JSON.stringify(validate.errors));
        const requestPath = join(cwd, dir, 'request.json');
        assert.equal(JSON.parse(await readFile(requestPath, 'utf8')).model, undefined);
        const execution = streams();
        await runCli([...prefix, 'evaluate', requestPath, '--config', configPath], { ...execution, cwd,
            env: { GEMINI_API_KEY: 'fixture', CLOUDFLARE_API_TOKEN: 'fixture', OPENROUTER_API_KEY: 'fixture' } });
        assert.deepEqual(posted.splice(0), [expected], execution.error());
    }
    const io = streams();
    assert.equal(await runCli(['init', 'ambient', '--provider', 'jev'], { ...io, cwd,
        env: { DECISION_ALLOW_MODEL_FALLBACK: 'false' } }), 0);
    assert.equal(JSON.parse(await readFile(join(cwd, 'ambient', 'decision.config.json'))).allowModelFallback, undefined);
    for (const [flags, env] of [[['--fallback-model', 'clef-2'], {}], [[], { DECISION_MODEL: 'clef-2' }]]) {
        const output = streams();
        assert.equal(await runCli(['init', 'unbound', '--route', 'auto', ...flags], { ...output, env, cwd }), 2);
        assert.equal(JSON.parse(output.error()).error.code, 'CONFIGURATION_ERROR');
    }
    const route = value => ({ schemaVersion: 2, routes: { p: { config: { provider: 'jev', ...value } } } });
    for (const value of [route({ fallbackModel: 'a' }), route({ allowModelFallback: true }),
        { provider: 'jev', fallbackModel: ' ' }, { provider: 'jev', allowModelFallback: 1 },
        { provider: 'custom-decision', module: 'a.mjs', options: { fallbackModel: 'bad' } },
        { ...route({}), fallbackModel: 'invalid' }]) {
        assert.equal(validate(value), false, JSON.stringify(value));
        assert.throws(() => validateConfig(value), { code: 'CONFIGURATION_ERROR' });
    }
});
