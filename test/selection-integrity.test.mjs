// Independent numerical and identity boundaries for dispatch and recovery.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProbabilitySum } from '../src/probabilities.mjs';
import { validateDecisionResponse } from '../src/providers/decisions-validation.mjs';
import { decisionResponse } from './decisions-fixtures.mjs';
import { createDecisionRouter } from '../src/routing/index.mjs';
import { createProvider, noul } from '../src/index.mjs';

const task = { state: 'Evidence', questions: { q: noul('True?') } };

test('both probability validators include the exact tolerance endpoints and preserve the distribution', () => {
    const input = { model: 'fixture', questions: [{ type: 'choice', choices: [{ value: true }, { value: false }] }] };
    for (const total of [0.999, 1.001, 0.999 - Number.EPSILON, 1.001 + Number.EPSILON]) {
        const values = [0.5, total - 0.5];
        const response = decisionResponse(input);
        response.answers[0].probabilities.forEach((item, i) => item.probability = values[i]);
        if (total === 0.999 || total === 1.001) {
            validateProbabilitySum(values);
            assert.deepEqual(validateDecisionResponse(response, input), response);
        } else {
            assert.throws(() => validateProbabilitySum(values), { code: 'INVALID_RESPONSE' });
            assert.throws(() => validateDecisionResponse(response, input), { code: 'INVALID_RESPONSE' });
        }
    }
});

test('equivalent attempts on a shared connection are skipped, separate connections remain eligible', async () => {
    const attempts = [];
    const config = { type: 'cloudflare-decisions', accountId: 'account', apiKey: 'fixture',
        fetchImpl: async (_, init) => {
            attempts.push(JSON.parse(init.body).model);
            return Response.json({}, { status: 429 });
        } };
    const candidates = ['a', 'b', 'c'];
    const router = createDecisionRouter({ defaultRoute: 'auto', routes: {
        auto: { candidates, priority: candidates, policy: 'deterministic', failover: { routes: ['b', 'c'] } },
        a: { model: 'clef-flash', config }, b: { config }, c: { config: { ...config, accountId: 'second' } },
    } });
    await assert.rejects(router.evaluate({ ...task, model: '@cf/cloudflare/clef-flash' }),
        error => error.code === 'RATE_LIMITED' && error.routing.attempts[1].route === 'c');
    assert.deepEqual(attempts, ['clef-flash', 'clef-flash']);
});

test('Jev aliases may move while pinned versions reject contradictory reports', async () => {
    const provider = createProvider({ type: 'jev', apiKey: 'fixture',
        fetchImpl: async () => Response.json({ model: 'jev-1.14.0', answers: { q: { type: 'noul', noul: 0.8 } },
            usage: { input_tokens: 1, output_tokens: 0 } }) });
    assert.equal((await provider.evaluate(task)).model, 'jev-1.14.0');
    await assert.rejects(provider.evaluate({ ...task, model: 'jev-1.16.0' }), { code: 'INVALID_RESPONSE' });
});
