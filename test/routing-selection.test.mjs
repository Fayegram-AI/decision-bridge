// Observe the serialized endpoint and body independently of routing diagnostics.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecisionRouter, evaluateRoutedBatch } from '../src/routing/index.mjs';
import { cloudflareResponse, common, envelope, json } from './cloudflare-fixtures.mjs';
import { createProvider } from '../src/index.mjs';

const flash = { ...common, model: '@cf/cloudflare/clef-flash' };
const auto = (...candidates) => ({ policy: 'deterministic', candidates, priority: candidates });
function connection(sent, status = 200) {
    return { type: 'cloudflare-decisions', accountId: 'test', apiKey: 'test', fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        assert.ok(String(url).endsWith('/' + body.model));
        sent.push(body.model);
        return status === 200 ? json(envelope(cloudflareResponse(body))) : json({}, status);
    } };
}

test('implicit default conflicts can enter configured auto, explicit routes cannot, including array admission', async () => {
    const sent = [];
    const { type, ...config } = connection(sent);
    const routes = { auto: auto('normal', 'clef'), normal: { model: 'clef', config },
        clef: { model: 'clef-flash', config }, flexible: { config: { ...config, type } } };
    const router = createDecisionRouter({ defaultRoute: 'normal', routes });
    assert.equal(router.inspect(flash, { candidates: ['clef'] }).selectedRoute, 'clef');
    const prepared = createDecisionRouter({ defaultRoute: 'normal', routes, prepare: () => common });
    assert.equal(prepared.inspect(flash, { route: 'normal' }).outcome, 'impossible');
    assert.equal(prepared.inspect(flash).outcome, 'unresolved');
    assert.equal(router.inspect(flash, { route: 'normal' }).outcome, 'impossible');
    await assert.rejects(router.evaluate(flash, { route: 'normal' }));
    await assert.rejects(evaluateRoutedBatch(router, [common, flash], { route: 'normal' }));
    assert.deepEqual(sent, []);
    const result = await evaluateRoutedBatch(router, [common, flash], { concurrency: 1 });
    assert.deepEqual(result.map(row => row.result.meta.routing.selectedModel), ['clef', 'clef-flash']);
    assert.deepEqual(result.map(row => row.result.meta.modelOrigin), ['route', 'request']);
    const { meta } = await router.evaluate(flash, { route: 'flexible' });
    assert.equal(meta.requestedModel, flash.model);
    assert.equal(meta.resolvedModel, 'clef-flash');
    assert.equal(meta.reportedModel, 'clef-flash');
    assert.deepEqual(sent, ['clef', 'clef-flash', 'clef-flash']);
    const unavailable = createDecisionRouter({ defaultRoute: 'flexible', routes: {
        ...routes, flexible: { ...routes.flexible, ready: false } } });
    await assert.rejects(unavailable.evaluate(flash), { code: 'CONFIGURATION_ERROR' });
});

test('preparation and transient failover preserve explicit IDs while unbound auto can use a different model', async () => {
    const sent = [];
    const routes = { auto: { ...auto('first', 'other', 'last'), failover: { routes: ['other', 'last'] } },
        first: { model: 'clef-flash', config: connection(sent, 429) },
        other: { model: 'clef', config: connection(sent) }, last: { config: connection(sent) } };
    const router = createDecisionRouter({ defaultRoute: 'auto', routes, prepare: () => common });
    for (const input of [flash, common]) {
        const result = await router.evaluate(input);
        assert.deepEqual(result.meta.routing.attempts.map(attempt => attempt.resolvedModel), sent.splice(0));
        assert.equal(result.meta.routing.selectedModel, input.model ? 'clef-flash' : 'clef');
    }
    const bad = createDecisionRouter({ defaultRoute: 'auto', routes, prepare: () => flash });
    await assert.rejects(bad.evaluate(common), { code: 'EXTENSION_ERROR' });
    assert.deepEqual(sent, []);
});

test('mixed registration stays stable through lazy initialization and unavailable native destinations', async () => {
    const sent = [];
    let calls = 0;
    const routes = { auto: auto('proxy', 'other', 'native'),
        proxy: { config: { type: 'openrouter-decisions', apiKey: 'test', fetchImpl: assert.fail } },
        other: { model: 'clef', kind: 'decision', factory() { calls++; return createProvider(connection(sent)); } },
        native: { config: connection(sent) } };
    const router = createDecisionRouter({ defaultRoute: 'auto', routes });
    for (let i = 0; i < 2; i++) {
        assert.deepEqual(router.inspect(flash).eligible, ['native']);
        await router.evaluate(flash);
        assert.equal(calls, i);
        await assert.rejects(router.evaluate({ ...common, model: 'external-id' }), { code: 'NO_ELIGIBLE_ROUTE' });
        if (!i) await router.evaluate(common, { route: 'other' });
    }
    const down = createDecisionRouter({ defaultRoute: 'auto', routes: { ...routes, native: { ...routes.native, enabled: false } } });
    await assert.rejects(down.evaluate(flash), { code: 'NO_ELIGIBLE_ROUTE' });
    assert.deepEqual(sent, ['clef-flash', 'clef', 'clef-flash']);
});

test('an unrelated opaque factory cannot turn an automatic registry into an OpenRouter-only destination', async () => {
    const sent = [];
    const proxy = { type: 'openrouter-decisions', apiKey: 'fixture', fetchImpl: async (_, init) => {
        sent.push(JSON.parse(init.body).model);
        return Response.json({ model: 'served', answers: { q: { type: 'noul', noul: 0.8 } },
            usage: { input_tokens: 1, output_tokens: 0 } });
    } };
    const request = { state: 'OK', questions: { q: { type: 'noul', instructions: 'OK?' } } };
    for (const [other, pin] of [[connection(sent), 'clef'], [proxy, 'clef'], [proxy, undefined]]) {
        const options = pin ? {} : { candidates: ['external'] };
        let initialized = 0;
        const router = createDecisionRouter({ defaultRoute: 'auto', routes: {
            auto: auto('external', 'other'),
            external: { config: proxy },
            other: { model: pin, kind: 'decision', factory() { initialized++; return createProvider(other); } },
        } });
        for (let pass = 0; pass < 2; pass++) {
            for (const model of ['clef-flash', 'vendor/unbound']) {
                const input = { ...request, model };
                assert.equal(router.inspect(input, options).outcome, 'impossible');
                await assert.rejects(router.evaluate(input, options), { code: 'NO_ELIGIBLE_ROUTE' });
            }
            assert.equal(initialized, pass);
            assert.deepEqual(sent, []);
            if (!pass) {
                await router.evaluate({ ...request, model: 'clef' }, { route: 'other' });
                assert.deepEqual(sent.splice(0), ['clef']);
            }
        }
        await router.evaluate({ ...request, model: 'clef-flash' }, { route: 'external' });
        assert.deepEqual(sent.splice(0), ['clef-flash']);
    }
});
