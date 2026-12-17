import { CloudflareExtractionProvider } from '@fayegram-ai/decision-bridge/extraction';
import { createDecisionRouter } from '@fayegram-ai/decision-bridge/routing';
import { expect, exerciseRoutes } from './exercise.mjs';
import { input, nativeResult } from './fixture.mjs';

function provider(fetchImpl) {
    return new CloudflareExtractionProvider({ model: 'clairic-flash', accountId: 'fixture', apiKey: 'fixture',
        baseURL: location.origin, ...(fetchImpl === undefined ? {} : { fetchImpl }) });
}

async function extract(client = provider(), request = input, options) {
    const result = await client.extract(request, options);
    expect(result.extraction.answers.total.value === 9, 'Expected a total of 9');
}

async function rejectsWith(call, code) {
    try { await call(); }
    catch (error) {
        expect(error.code === code, `Expected ${code}, received ${error.code ?? error.message}`);
        return;
    }
    throw Error(`Expected ${code} but the call succeeded`);
}

async function exerciseWorker() {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
    try {
        await new Promise((resolve, reject) => {
            worker.onmessage = ({ data }) => data.ok === true ? resolve() : reject(Error(data.message));
            worker.onerror = event => reject(Error(event.message));
            worker.onmessageerror = () => reject(Error('Could not read worker result'));
            worker.postMessage('run');
        });
    } finally { worker.terminate(); }
}

const frame = document.createElement('iframe');
document.body.append(frame);
const foreign = frame.contentWindow;
const scenarios = {
    page: exerciseRoutes,
    worker: exerciseWorker,
    nativeFetchDefault: () => extract(),
    nativeFetchInjected: () => extract(provider(window.fetch)),
    redirectRefusal: () => rejectsWith(() => extract(provider((url, init) =>
        globalThis.fetch(url + '?redirect=1', init))), 'NETWORK_ERROR'),
    foreignRequest: () => extract(provider(), foreign.JSON.parse(JSON.stringify(input))),
    foreignSignal: () => extract(provider(), input, { signal: new foreign.AbortController().signal }),
    foreignResponse: () => extract(provider(() => foreign.Response.json({ success: true, result: nativeResult }))),
    async sharedCatalog() {
        const started = Promise.withResolvers();
        const resume = Promise.withResolvers();
        let reads = 0, writes = 0;
        const fetchImpl = async (_url, init) => {
            if (init.method === 'GET') {
                reads++;
                started.resolve();
                await resume.promise;
                expect(!init.signal.aborted, 'Cancelling one waiter aborted shared discovery');
                return Response.json({ data: [{ id: 'vendor/model', architecture: { input_modalities: ['text'] } }] });
            }
            writes++;
            return Response.json({ model: 'served', answers: { q: { type: 'noul', noul: 0.8 } },
                usage: { input_tokens: 1, output_tokens: 0 } });
        };
        const router = createDecisionRouter({ defaultRoute: 'auto', routes: {
            auto: { policy: 'deterministic', candidates: ['proxy'] },
            proxy: { model: 'vendor/model', config: { type: 'openrouter-decisions', apiKey: 'fixture', fetchImpl } },
        } });
        const request = { state: 'Text', questions: { q: { type: 'noul', instructions: 'Present?' } } };
        const controller = new foreign.AbortController();
        const cancelled = rejectsWith(() => router.evaluate(request, { signal: controller.signal }), 'ABORTED');
        const survivor = router.evaluate(request);
        await started.promise;
        controller.abort();
        await cancelled;
        resume.resolve();
        const result = await survivor;
        expect(result.meta.routing.candidates[0].catalog.inputs === 'match', 'Expected fresh catalog evidence');
        expect(reads === 1 && writes === 1, 'Unexpected discovery or inference count');
    },
    async foreignCancellation() {
        const controller = new foreign.AbortController();
        controller.abort();
        await rejectsWith(() => extract(provider(), input, { signal: controller.signal }), 'ABORTED');
    },
    async invalidInputs() {
        await rejectsWith(() => extract(provider(), { ...input, state: new foreign.Date() }), 'VALIDATION_ERROR');
        await rejectsWith(() => extract(provider(), input, { signal: { aborted: false } }), 'CONFIGURATION_ERROR');
        await rejectsWith(() => extract(provider(() => ({ status: 200 }))), 'INVALID_RESPONSE');
    },
};

// Expose only the fixture calls so the driver can attribute request counts to each scenario.
window.runPackageScenario = name => scenarios[name]();
