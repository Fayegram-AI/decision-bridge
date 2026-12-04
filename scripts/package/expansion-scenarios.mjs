/** Installed-package verification for the dedicated operation boundaries. */
export function expansionScenario(name) {
    return `import assert from 'node:assert/strict';
import { CloudflareExtractionProvider, validateExtractionRequest, extractBatch } from ${JSON.stringify(name + '/extraction')};
import { createLiveDecisions, validateLiveCommand } from ${JSON.stringify(name + '/live')};
const request = { documents: ['data:application/pdf;base64,JVBERi0xLjcK'],
    fields: { amount: { type: 'compute' }, rows: { type: 'list', items: { type: 'object', properties: { amount: { type: 'number' } } } } }, options: { return_state_text: true } };
assert.equal(validateExtractionRequest(request, { model: '@cf/cloudflare/clairic-flash' }).model, 'clairic-flash');
const extraction = new CloudflareExtractionProvider({ transport: 'binding', ai: { async run(model, input) {
    assert.equal(model, '@cf/cloudflare/clairic-flash');
    assert.deepEqual(input.documents, request.documents);
    assert.equal(input.options.return_state_text, true);
    return Response.json({ model: 'clairic-flash', answers: { amount: { type: 'compute', value: 4 }, rows: { type: 'list', value: [{ amount: 4 }] } },
        truncated: false, usage: { input_tokens: 1, output_tokens: 0 } });
} }, model: 'clairic-flash' });
const structured = await extraction.extract(request);
assert.equal(structured.extraction.answers.amount.value, 4);
assert.deepEqual(structured.extraction.answers.rows.value, [{ amount: 4 }]);
assert((await extractBatch(extraction, [request])).every(row => row.ok));
let listener;
const sent = [];
const live = createLiveDecisions({ transport: { send(command) { sent.push(command); },
    subscribe(fn) { listener = fn; return () => {}; } } });
const ready = live.createItem({ role: 'user', content: 'Evidence' });
await new Promise(resolve => setImmediate(resolve));
listener({ kind: 'event', event: { type: 'decision.item.created', event_id: 'ack',
    client_event_id: sent[0].event_id, item: { role: 'user', id: 'item', content: 'Evidence' } } });
assert.equal((await ready).item.id, 'item');
assert.equal((await live.requestDecision()).status, 'submitted');
validateLiveCommand(sent[1]);
live.dispose();
console.log('Installed extraction and Live APIs execute their dedicated contracts.');
`;
}

export function expansionTypes(name) {
    return `
import { CloudflareExtractionProvider as QualifiedExtraction, OpenRouterExtractionProvider as QualifiedOpenRouter,
    extractBatch as qualifiedBatch, validateExtractionRequest as qualifyRequest,
    type ExtractionRequest as QualifiedRequest } from ${JSON.stringify(name + '/extraction')};
import { createLiveDecisions as qualifiedLive, type LiveCommand as QualifiedCommand } from ${JSON.stringify(name + '/live')};
async function qualifyExpandedDeclarations() {
    const provider = new QualifiedExtraction({ accountId: 'fixture', apiKey: 'fixture' });
    function textRequest<F extends Readonly<Record<string, { readonly type: 'text' }>>>(fields: F) {
        const request: QualifiedRequest<F> = { state: 'invoice', fields };
        qualifyRequest(request);
        return provider.extract({ state: 'invoice', fields });
    }
    const title: string | null = (await textRequest({ title: { type: 'text' } })).extraction.answers.title.value;
    const forecast = { state: 'invoice', fields: { sales: { type: 'forecast', min: 0, max: 10, horizon: 2 } } } as const;
    await qualifiedBatch(provider, [forecast]);
    // @ts-expect-error Enum choices are required for batched Clairic requests.
    await qualifiedBatch(provider, [forecast, { state: 'invoice', fields: { status: { type: 'enum' } } }]);
    // @ts-expect-error OpenRouter forecast batches require an interval.
    await qualifiedBatch(new QualifiedOpenRouter({ model: 'vendor/model' }), [forecast]);
    const result = await provider.extract({ model: '@cf/cloudflare/clairic-flash',
        documents: [{ content_type: 'application/pdf', base64: 'JVBERi0xLjcK' }], fields: { amount: { type: 'compute' } } });
    const amount: number | null = result.extraction.answers.amount.value;
    const sent: QualifiedCommand[] = [];
    const live = qualifiedLive({ transport: { send(command) { sent.push(command); }, subscribe() { return () => {}; } } });
    live.subscribe(event => { if (event.type === 'decision') { const matched: boolean = event.correlation.matched; void matched; } });
    live.dispose();
    return { amount, title };
}
`;
}
