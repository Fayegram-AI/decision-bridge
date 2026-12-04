// Installed routing consumers verify the exported API, browser graph and CLI registry.
export function routingScenario(name) {
    return `import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as routing from ${JSON.stringify(name + '/routing')};
assert.deepEqual(Object.keys(routing).sort(), ['createDecisionRouter', 'createExtractionRouter', 'evaluateRoutedBatch', 'extractRoutedBatch'].sort());
const provider = { kind: 'decision', name: 'installed', defaultModel: 'fixture', async evaluate(request) {
    return { model: request.model, answers: { yes: { type: 'noul', noul: 0.5 } }, usage: { input_tokens: null, output_tokens: null } };
} };
const request = { state: 'installed routing fixture', questions: { yes: { type: 'noul', instructions: 'True?' } } };
const router = routing.createDecisionRouter({ defaultRoute: 'auto', routes: {
    auto: { policy: 'deterministic', candidates: ['primary'] }, primary: { provider },
} });
assert.equal(router.inspect(request).selectedRoute, 'primary');
assert.equal((await router.evaluate(request)).meta.routing.method, 'single');
assert((await routing.evaluateRoutedBatch(router, [request]))[0].ok);
writeFileSync('routing-provider.mjs', 'export function createProvider() { return ' +
    '{ kind: "decision", name: "installed", defaultModel: "fixture", evaluate: ' + provider.evaluate.toString().replace('async evaluate(', 'async function(') + ' }; }');
writeFileSync('routing-config.json', JSON.stringify({ schemaVersion: 2, defaultRoute: 'auto', routes: {
    auto: { policy: 'deterministic', candidates: ['primary'] },
    primary: { config: { provider: 'custom-decision', module: './routing-provider.mjs', model: 'fixture' } },
} }));
writeFileSync('routing-request.json', JSON.stringify(request));
const cli = command => JSON.parse(execFileSync(process.execPath, ['node_modules/' + ${JSON.stringify(name)} + '/bin/decision.mjs',
    command, 'routing-request.json', '--config', 'routing-config.json'], { encoding: 'utf8' }));
assert.equal(cli('inspect').validationScope, 'structure');
assert.equal(cli('evaluate').meta.routing.selectedRoute, 'primary');
const auto = { policy: 'deterministic', candidates: ['first', 'second'], priority: ['first', 'second'],
    openRouterCatalog: { ttlMs: 7200000 } };
const catalog = { data: ['first', 'second'].map(id => ({ id: 'vendor/' + id,
    architecture: { input_modalities: id === 'first' ? ['text'] : ['text', 'audio'] } })) };
const audio = { input: [{ type: 'audio', dataUrl: 'data:audio/wav;base64,YQ==' }], questions: request.questions };
const calls = [];
const fetchImpl = async (url, init) => {
    calls.push(init.method);
    if (init.method === 'GET') return Response.json(catalog);
    assert.equal(JSON.parse(init.body).model, 'vendor/second');
    return Response.json({ model: 'served', answers: { yes: { type: 'noul', noul: 0.5 } },
        usage: { input_tokens: 1, output_tokens: 0 } });
};
const config = id => ({ type: 'openrouter-decisions', model: 'vendor/' + id, apiKey: 'fixture', fetchImpl });
const proxy = routing.createDecisionRouter({ defaultRoute: 'auto', routes: {
    auto, first: { config: config('first') }, second: { config: config('second') },
} });
assert.equal((await proxy.evaluate(audio)).meta.routing.selectedRoute, 'second');
assert.deepEqual(calls, ['GET', 'POST']);
writeFileSync('routing-config.json', JSON.stringify({ schemaVersion: 2, defaultRoute: 'auto', routes: {
    auto, ...Object.fromEntries(auto.candidates.map(id => [id, { config: {
        provider: 'openrouter-decisions', model: 'vendor/' + id, apiKeyEnv: 'FIXTURE_KEY' } }])),
} }));
writeFileSync('routing-request.json', JSON.stringify(audio));
writeFileSync('catalog-fetch.mjs', 'import assert from "node:assert/strict"; const calls = [], catalog = ' +
    JSON.stringify(catalog) + '; globalThis.fetch = ' + fetchImpl.toString() + ';');
const routedCli = JSON.parse(execFileSync(process.execPath, ['--import', './catalog-fetch.mjs',
    'node_modules/' + ${JSON.stringify(name)} + '/bin/decision.mjs', 'evaluate', 'routing-request.json',
    '--config', 'routing-config.json'], { encoding: 'utf8', env: { ...process.env, FIXTURE_KEY: 'fixture' } }));
assert.equal(routedCli.meta.routing.selectedRoute, 'second');
assert.equal(routedCli.meta.routing.candidates[0].catalog.inputs, 'mismatch');
console.log('Installed routing SDK, batches and version-2 CLI registry passed.');
`;
}

export function routingTypes(name) {
    return `import { createDecisionRouter, createExtractionRouter, evaluateRoutedBatch, type RoutingMetadata } from ${JSON.stringify(name + '/routing')};
const routeConsumer = createDecisionRouter({ defaultRoute: 'auto', routes: {
    auto: { policy: 'deterministic', candidates: ['primary'], openRouterCatalog: { ttlMs: 7200000 } },
    primary: { config: { type: 'jev', apiKey: 'compile-only' } },
} });
async function checkRoutingTypes() {
    const result = await routeConsumer.evaluate({ state: 'typed', questions: { q: { type: 'noul', instructions: 'True?' } } });
    const answer: number = result.answers.q.noul;
    const meta: RoutingMetadata = result.meta.routing;
    const extractor = createExtractionRouter({ routes: { primary: { config: { type: 'cloudflare-extraction', apiKey: 'compile-only', accountId: 'id' } } } });
    const data = await extractor.extract({ state: '12', fields: { total: { type: 'number' } } }, { route: 'primary' });
    const total: number | null = data.extraction.answers.total.value;
    await evaluateRoutedBatch(routeConsumer, []);
    return { answer, meta, total };
}
void checkRoutingTypes;
`;
}
