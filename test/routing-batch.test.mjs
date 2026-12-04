// Batch invariants across asynchronous preparation and per-request selection.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecisionRouter, evaluateRoutedBatch } from '../src/routing/index.mjs';
import { DecisionError } from '../src/errors.mjs';
import { registry, worker, selector, routingRequest as request } from './routing-fixtures.mjs';

test('routed batches give each row its own node and nesting budgets before preparation', async () => {
    let prepared = 0;
    const router = createDecisionRouter({ defaultRoute: 'a', routes: { a: { provider: worker('a') } },
        prepare() { prepared++; return request; } });
    let deepState = 'leaf';
    for (let level = 0; level < 99; level++) deepState = [deepState];
    const wide = { ...request, state: Array(100000).fill(0) };
    const rows = await evaluateRoutedBatch(router, [{ ...request, state: deepState }, wide, wide]);
    assert.deepEqual(rows.map(row => row.ok), [true, true, true]);
    assert.equal(prepared, 3);
    await assert.rejects(evaluateRoutedBatch(router, [{ ...request, state: [deepState] }]), { code: 'VALIDATION_ERROR' });
    assert.equal(prepared, 3);
});

test('inspection, single and batch routing preserve provider-sized requests through dispatch', async () => {
    const received = [];
    const provider = worker('wide', input => {
        received.push(input.state);
        return { model: input.model, answers: { yes: { type: 'noul', noul: 0.5 } },
            usage: { input_tokens: 1, output_tokens: 1 } };
    }, { maxJsonNodes: 1000000 });
    const router = createDecisionRouter({ defaultRoute: 'wide', routes: { wide: { provider } }, workTimeoutMs: 120000 });
    const wide = Array(200001).fill(0);
    wide[0] = 'first';
    wide[wide.length - 1] = 'last';
    let deep = 'leaf';
    for (let i = 0; i < 99; i++) deep = [deep];

    for (const state of [wide, deep]) {
        const input = { ...request, state };
        assert.equal(router.inspect(input).selectedRoute, 'wide');
        assert.equal(received.length, 0);
        assert.equal((await router.evaluate(input)).answers.yes.noul, 0.5);
        const records = await evaluateRoutedBatch(router, [input]);
        assert.equal(records.length, 1);
        assert.equal(records[0].result.answers.yes.noul, 0.5);
        assert.deepEqual(received, [state, state]);
        received.length = 0;
    }
    const invalid = { ...request, state: [deep] };
    assert.throws(() => router.inspect(invalid), { code: 'VALIDATION_ERROR' });
    await assert.rejects(router.evaluate(invalid), { code: 'VALIDATION_ERROR' });
    await assert.rejects(evaluateRoutedBatch(router, [request, invalid]), { code: 'VALIDATION_ERROR' });
    assert.equal(received.length, 0);
});

test('routed batch snapshots reject malformed array containers without reading getters', async () => {
    let reads = 0;
    const accessor = Object.defineProperty([request], 0, { get() { reads++; return request; } });
    const router = createDecisionRouter(registry());
    for (const inputs of [accessor, new Array(1), Object.assign([request], { extra: 1 }), Object.assign([request], { [Symbol()]: 1 })]) {
        await assert.rejects(evaluateRoutedBatch(router, inputs), { code: 'VALIDATION_ERROR' });
    }
    assert.equal(reads, 0);
});

test('omitted and undefined routing options use the same defaults for inspection, single calls and batches', async () => {
    const router = createDecisionRouter(registry({ priority: ['a'] }));
    const options = { route: undefined, labels: undefined, candidates: undefined, timeoutMs: undefined };
    assert.deepEqual(router.inspect(request, options), router.inspect(request));
    assert.equal((await router.evaluate(request, options)).meta.routing.selectedRoute, 'a');
    assert.equal((await evaluateRoutedBatch(router, [request], options))[0].result.meta.routing.selectedRoute, 'a');
    assert.throws(() => router.inspect(request, { unrelated: undefined }), { code: 'CONFIGURATION_ERROR' });
    assert.throws(() => router.inspect(request, { labels: [undefined] }), { code: 'CONFIGURATION_ERROR' });
    const invalid = { signal: { aborted: false } };
    assert.throws(() => router.inspect(request, invalid), { code: 'CONFIGURATION_ERROR' });
    await assert.rejects(router.evaluate(request, invalid), { code: 'CONFIGURATION_ERROR' });
    await assert.rejects(evaluateRoutedBatch(router, [], invalid), { code: 'CONFIGURATION_ERROR' });
});

test('routed batches snapshot candidate and label constraints before asynchronous preparation', async () => {
    const router = createDecisionRouter(registry({ priority: ['a'], rules: [
        { effect: 'require', when: { labels: ['restricted'] }, routes: ['b'] },
    ] }));
    const candidates = ['a'];
    const first = evaluateRoutedBatch(router, [request, request], { candidates });
    candidates[0] = 'b';
    assert.deepEqual((await first).map(row => row.result?.meta.routing.selectedRoute), ['a', 'a']);

    const labels = ['restricted'];
    const second = evaluateRoutedBatch(router, [request, request], { labels });
    labels.length = 0;
    assert.deepEqual((await second).map(row => row.result?.meta.routing.selectedRoute), ['b', 'b']);
});

test('queued batch rows select from current cooldown eligibility before local or model selection', async () => {
    for (const candidates of [['a'], ['a', 'b']]) for (const policy of ['deterministic', 'decision-assisted']) {
        let selectorCalls = 0;
        const calls = [];
        const router = createDecisionRouter(registry({ policy, candidates, priority: ['a'], cooldown: { durationMs: 60000 },
            ...(policy === 'decision-assisted' ? { selector: {
                route: 'judge', when: 'multiple', minProbability: 0.6, minMargin: 0.1,
            } } : {}),
        }, {
            a: { provider: worker('a', () => {
                calls.push('a'); throw new DecisionError('busy', { code: 'RATE_LIMITED' });
            }) },
            b: { provider: worker('b', input => { calls.push('b'); return worker('b').evaluate(input); }) },
            judge: { provider: selector(input => { selectorCalls++; return selector().evaluate(input); }) },
        }));
        const rows = await evaluateRoutedBatch(router, [request, request], { concurrency: 1 });
        assert.equal(rows[0].ok, false); assert.equal(rows[0].error.code, 'RATE_LIMITED');
        if (candidates.length === 1) {
            assert.equal(rows[1].ok, false); assert.equal(rows[1].error.code, 'ROUTE_UNAVAILABLE');
            assert(rows[1].error.retryAfterMs > 0);
            assert.deepEqual(rows[1].error.routing.attempts, []);
            assert.deepEqual(calls, ['a']); assert.equal(selectorCalls, 0);
            continue;
        }
        assert.equal(rows[1].ok, true);
        assert.equal(rows[1].result.meta.routing.selectedRoute, 'b');
        assert.equal(rows[1].result.meta.routing.method, 'single');
        assert.equal(rows[1].result.meta.routing.selector, undefined);
        assert.deepEqual(rows[1].result.meta.routing.candidates,
            [{ id: 'a', status: 'cooldown' }, { id: 'b', status: 'eligible' }]);
        assert.deepEqual(calls, ['a', 'b']);
        assert.equal(selectorCalls, policy === 'decision-assisted' ? 1 : 0);
    }
});

test('clarification admission reapplies local policy while preserving explicit multiple-candidate selection', async t => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    for (const scenario of [
        { policy: 'deterministic', method: 'priority' },
        { policy: 'deterministic', method: 'rule' },
        { policy: 'decision-assisted', when: 'ambiguous', method: 'priority' },
        { policy: 'decision-assisted', when: 'multiple', method: 'selector' },
    ]) {
        let firstA = true;
        let prompts = 0;
        let selectorCalls = 0;
        const calls = [];
        const router = createDecisionRouter({ ...registry({ policy: scenario.policy, candidates: ['a', 'b', 'c'],
            ...(scenario.method === 'rule' ? { rules: [{ effect: 'prefer', when: { operation: 'decision' }, routes: ['a'] }] }
                : { priority: ['a'] }),
            cooldown: { durationMs: 10 },
            ...(scenario.when ? { selector: { route: 'judge', when: scenario.when, minProbability: 0.6, minMargin: 0.1 } } : {}),
        }, {
            a: { provider: worker('a', input => {
                if (firstA) { firstA = false; throw new DecisionError('busy', { code: 'RATE_LIMITED' }); }
                calls.push('a'); return worker('a').evaluate(input);
            }) },
            b: { provider: worker('b', input => { calls.push('b'); return worker('b').evaluate(input); }) },
            c: { provider: worker('c') },
            judge: { provider: selector(input => { selectorCalls++; return selector().evaluate(input); }) },
        }), onAmbiguity: async () => {
            prompts++;
            if (prompts === 1) {
                // Let the other worker join admission before the preferred route recovers.
                await new Promise(resolve => setImmediate(resolve));
                now += 100;
                return { action: 'select', route: 'b' };
            }
            return scenario.when === 'multiple' ? { action: 'use-selector' } : { action: 'select', route: 'b' };
        } });
        await assert.rejects(router.evaluate(request, { candidates: ['a'] }), { code: 'RATE_LIMITED' });
        const rows = await evaluateRoutedBatch(router, [request, request], { concurrency: 2 });
        assert(rows.every(row => row.ok));
        assert.deepEqual(rows.map(row => row.result.meta.routing.selectedRoute), ['b', 'a']);
        assert.deepEqual(rows.map(row => row.result.meta.routing.method), ['clarification', scenario.method]);
        assert.deepEqual(calls.sort(), ['a', 'b']);
        assert.equal(prompts, scenario.when === 'multiple' ? 2 : 1);
        assert.equal(selectorCalls, scenario.when === 'multiple' ? 1 : 0);
    }
});
