import test from 'node:test';
import assert from 'node:assert/strict';
import { selectModel, inferType, canonical } from '../src/model-selection.mjs';

test('model recognition respects operation, aliases and literal external IDs', () => {
    assert.equal(inferType('clairic-flash', 'extraction'), 'cloudflare-extraction');
    assert.throws(() => inferType('clairic', 'decision'), { code: 'CONFIGURATION_ERROR' });
    assert.throws(() => inferType('models/gemini-decision-2', 'decision'), { code: 'CONFIGURATION_ERROR' });
    assert.equal(canonical('openai-decisions', 'luna'), 'gpt-6-luna');
    assert.throws(() => canonical('openai-decisions', ' luna '));
    assert.equal(canonical('openrouter-decisions', ' luna '), 'luna');
    assert.throws(() => canonical('jev', 'gemini-decision-1'));
    for (const type of ['jev', 'openai-compatible', 'anthropic']) {
        for (const id of [' luna ', ' clairic ']) assert.throws(() => canonical(type, id), { code: 'UNSUPPORTED_CAPABILITY' });
    }
    assert.equal(canonical('cloudflare-decisions', '@cf/cloudflare/clef-flash'), 'clef-flash');
});

test('an explicit default remains a binding and only a missing selector advances fallback', () => {
    const base = { type: 'cloudflare-decisions', fallbackModel: 'invalid', env: { DECISION_ALLOW_MODEL_FALLBACK: 'bad' } };
    const choice = selectModel(base);
    assert.equal(choice.modelOrigin, 'default');
    assert.equal(selectModel({ ...base, requested: 'clef-flash' }).modelOrigin, 'request');
    assert.throws(() => selectModel({ ...base, binding: choice.model, requested: 'clef-flash' }));
    const custom = { type: 'custom', defaultModel: 'jev-latest', requested: 'mine' };
    assert.equal(selectModel(custom).model, 'mine');
    assert.throws(() => selectModel({ type: 'custom', fallbackModel: 'gemini-decision-1', environmentModel: () => 'mine' }));
    assert.equal(selectModel({ type: 'custom', deferred: true, fallbackModel: 'mine' }).state, 'deferred');
    assert.equal(selectModel({ type: 'custom', allowModelFallback: false, fallbackModel: 'mine' }).state, 'missing');
});
