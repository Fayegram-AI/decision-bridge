import test from 'node:test';
import assert from 'node:assert/strict';
import { createBridge, createProvider } from '../src/index.mjs';
import { createExtractionProvider } from '../src/extraction/index.mjs';

const request = { state: 'A', questions: { ok: { type: 'noul', instructions: 'Valid?' } } };
const connection = { apiKey: 'fixture', accountId: 'account', fetchImpl: async () => assert.fail('unexpected inference') };

test('implicit and explicit selections with the same value have different binding behavior', async () => {
    const flexible = createProvider({ ...connection, type: 'cloudflare-decisions' });
    const fixed = createProvider({ ...connection, model: flexible.defaultModel });
    const other = { ...request, model: 'clef-flash' };
    assert.equal(createBridge({ provider: flexible }).validate(other).model, other.model);
    assert.throws(() => createBridge({ provider: fixed }).validate(other), /conflict/);
    await assert.rejects(fixed.evaluate(other), /conflict/);
    await assert.rejects(fixed.createDecision(other), /conflict/);
    fixed.validateRequest({ ...request, model: '@cf/cloudflare/' + flexible.defaultModel });
    assert.equal(createExtractionProvider({ ...connection, model: 'clairic-flash' }).name, 'cloudflare-extraction');
    assert.throws(() => createExtractionProvider({ ...connection, model: 'clef' }), { code: 'CONFIGURATION_ERROR' });
    assert.throws(() => createProvider({ ...connection, model: 'unknown' }), { code: 'CONFIGURATION_ERROR' });
});

test('bridge policies remain per invocation on a shared custom implementation', async () => {
    class Client {
        kind = 'decision';
        name = 'private';
        get allowModelFallback() { return false; }
        get fallbackModel() { return 'private/A'; }
        async evaluate(input) {
            return { model: input.model, answers: { ok: { type: 'noul', noul: 0.75 } },
                usage: { input_tokens: null, output_tokens: null } };
        }
    }
    const provider = new Client();
    const enabled = createBridge({ provider, allowModelFallback: true,
        extensions: [{ name: 'normalize', prepareState: state => state + '!' }] });
    const disabled = createBridge({ provider });
    assert.throws(() => disabled.validate(request), /model/);
    const results = await Promise.all([enabled.evaluate(request), disabled.evaluate({ ...request, model: 'private/B' }),
        enabled.evaluate(request)]);
    assert.deepEqual(results.map(({ model, meta }) => [model, meta.modelOrigin]), [
        ['private/A', 'user-fallback'], ['private/B', 'request'], ['private/A', 'user-fallback'],
    ]);
    assert.throws(() => disabled.validate(request), /model/);
    assert.equal(Object.hasOwn(request, 'model'), false);
});

test('capability inspection uses active fallback only', async () => {
    const { AnthropicProvider } = await import('../src/custom/generative/anthropic.mjs');
    const options = { apiKey: 'fixture', responseFormat: 'tool', fallbackModel: 'claude-opus-5-5' };
    const provider = new AnthropicProvider({ ...options, allowModelFallback: false });
    provider.getCapabilities();
    assert.throws(() => provider.getCapabilities(' claude-opus-5-5 '), { code: 'UNSUPPORTED_CAPABILITY' });
    createBridge({ provider }).getCapabilities();
    assert.throws(() => createBridge({ provider, allowModelFallback: true }).getCapabilities(), { code: 'UNSUPPORTED_CAPABILITY' });
    createBridge({ provider: new AnthropicProvider(options), allowModelFallback: false }).getCapabilities();
    assert.throws(() => new AnthropicProvider(options).getCapabilities(), { code: 'UNSUPPORTED_CAPABILITY' });
});
