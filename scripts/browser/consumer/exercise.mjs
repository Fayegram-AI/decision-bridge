import { createBridge, createProvider, noul } from '@fayegram-ai/decision-bridge';
import { defineDecisionProvider } from '@fayegram-ai/decision-bridge/custom/decision';
import { defineGenerativeProvider } from '@fayegram-ai/decision-bridge/custom/generative';
import { CloudflareExtractionProvider } from '@fayegram-ai/decision-bridge/extraction';
import { createLiveDecisions } from '@fayegram-ai/decision-bridge/live';
import { createDecisionRouter, createExtractionRouter, evaluateRoutedBatch, extractRoutedBatch } from '@fayegram-ai/decision-bridge/routing';
import schema from '@fayegram-ai/decision-bridge/config.schema.json' with { type: 'json' };
import { input, nativeResult } from './fixture.mjs';

export function expect(condition, message) {
    if (!condition) throw Error(message);
}

/** Run identical installed-package calls in a Window and a dedicated worker. */
export async function exerciseRoutes() {
    expect(typeof defineDecisionProvider === 'function' && typeof defineGenerativeProvider === 'function' &&
        typeof createLiveDecisions === 'function' && typeof schema.$schema === 'string', 'Missing SDK export or configuration schema');
    const sent = [];
    const google = createProvider({ type: 'gemini-decisions', apiKey: 'fixture', fetchImpl: async (_, init) => {
        const { model, questions } = JSON.parse(init.body);
        sent.push(model);
        const [wireId] = Object.keys(questions);
        return Response.json({ answers: { [wireId]: { type: 'noul', noul: 0.9, confidence: 0.9 } },
            usage: { total_input_tokens: 2, total_output_tokens: 0 } });
    } });
    const bridge = createBridge({ provider: google, allowModelFallback: false });
    const task = { state: 'Paid', questions: { paid: noul('Paid?') } };
    const previous = await bridge.evaluate({ ...task, model: 'gemini-decision-1' });
    const current = await bridge.evaluate(task);
    expect(previous.answers.paid.noul === 0.9 && current.answers.paid.noul === 0.9,
        'Both generations must restore the original question key');
    expect(sent.join(',') === 'gemini-decision-1,gemini-decision-2' && current.meta.modelOrigin === 'default',
        'The selected model must stay local to its browser request');
    const provider = new CloudflareExtractionProvider({
        model: 'clairic-flash', transport: 'binding', ai: { async run() { return Response.json(nativeResult); } },
    });
    const extractor = createExtractionRouter({ defaultRoute: 'local', routes: { local: { operation: 'extraction', provider } } });
    const defaults = { route: undefined, labels: undefined };
    const rows = await extractRoutedBatch(extractor, [input, input], defaults);
    expect(rows.length === 2 && rows.every((row, index) => row.index === index && row.ok &&
        row.result.extraction.answers.total.value === 9), 'Expected two ordered extraction results of 9');

    const decision = {
        name: 'fixture', kind: 'decision', defaultModel: 'fixture',
        async evaluate() {
            return { model: 'fixture', answers: { paid: { type: 'noul', noul: 0.5 } }, usage: { input_tokens: 1, output_tokens: 1 } };
        },
    };
    const router = createDecisionRouter({ defaultRoute: 'local', routes: { local: { provider: decision } } });
    const batch = await evaluateRoutedBatch(router, [{ state: 'Paid', questions: { paid: noul('Paid?') } }], defaults);
    expect(batch.length === 1 && batch[0].ok && batch[0].result.answers.paid.noul === 0.5, 'Expected a routed decision of 0.5');
}
