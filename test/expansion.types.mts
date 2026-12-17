import { createBridge, OpenAIDecisionsProvider, noul, type NativeDecisionInputItem } from '../src/index.mjs';
import { CloudflareExtractionProvider, OpenRouterExtractionProvider, extractBatch, validateExtractionRequest,
    type ExtractionResult, type ExtractionValue, type ExtractionField, type ExtractionFields,
    type ExtractionRequest, type ExtractionProvider } from '../src/extraction/index.mjs';
import { createLiveDecisions, type LiveCommand } from '../src/live/index.mjs';
import type { FieldValue, OpenRouterFieldValue } from '../src/extraction/index.mjs';

// These aliases accept a list item selector as their second argument.
const typedNames: FieldValue<'list', 'text'> = ['label'];
const typedNumbers: OpenRouterFieldValue<'list', 'number'> = [1];
void [typedNames, typedNumbers];

const history: readonly NativeDecisionInputItem[] = [
    { role: 'developer', content: 'Use facts.' },
    { role: 'assistant', content: [{ type: 'output_text', text: 'Checking.' }], phase: 'commentary' },
    { type: 'function_call', call_id: '1', name: 'lookup', arguments: '{}' },
    { type: 'function_call_output', call_id: '1', output: 'Found.' },
];
const provider = new OpenAIDecisionsProvider({ apiKey: 'fixture' });
const bridge = createBridge({ provider, extensions: [{ name: 'history', prepareConversation(items) { return items; } }] });
await bridge.evaluate({ conversation: history, questions: { q: noul('True?') }, promptCacheKey: null,
    promptCacheOptions: { mode: 'explicit', ttl: '30m' } });
await bridge.evaluate({ input: [{ type: 'image', url: 'https://example.com/a.png', promptCacheBreakpoint: { mode: 'explicit' } }], questions: { q: noul('True?') } });
// @ts-expect-error Input forms remain exclusive.
bridge.evaluate({ state: '', conversation: history, questions: { q: noul('True?') } });
const extractor = new CloudflareExtractionProvider({ accountId: 'fixture', apiKey: 'fixture' });
function extractValidated<F extends ExtractionFields>(request: ExtractionRequest<F>): Promise<ExtractionResult<F>> {
    return extractor.extract(extractor.validate(request));
}
void extractValidated;
function extractTextFields<F extends Readonly<Record<string, { readonly type: 'text' }>>>(fields: F) {
    const request: ExtractionRequest<F> = { state: 'invoice', fields };
    const validated: ExtractionRequest<F> = validateExtractionRequest({ state: 'invoice', fields });
    const result: Promise<ExtractionResult<F>> = extractor.extract({ state: 'invoice', fields });
    void [request, validated];
    return result;
}
const genericText = await extractTextFields({ title: { type: 'text' } });
const title: string | null = genericText.extraction.answers.title.value;
// @ts-expect-error Generic construction retains the caller's field names.
genericText.extraction.answers.other;
void title;
// @ts-expect-error A literal enum field requires choices.
extractor.validate({ state: 'invoice', fields: { state: { type: 'enum' } } });
// @ts-expect-error An object field requires properties.
extractor.extract({ state: 'invoice', fields: { line: { type: 'object' } } });
// @ts-expect-error A nested enum property also requires choices.
extractor.extract({ state: 'invoice', fields: { line: { type: 'object', properties: { state: { type: 'enum' } } } } });
const historicalForecast = { state: 'invoice', fields: { sales: { type: 'forecast', min: 0, max: 10 } } } as const;
// @ts-expect-error New Clairic forecasts require a horizon.
extractor.extract(historicalForecast);
declare const savedForecast: unknown;
const replay = extractor.validateResult(savedForecast, historicalForecast);
// @ts-expect-error Saved envelopes can predate selection provenance.
replay.meta.modelOrigin.toUpperCase();
const extracted = await extractor.extract({ state: '4 USD', fields: { amount: { type: 'number' }, names: { type: 'list', items: 'text' } } });
extracted.meta.modelOrigin.toUpperCase();
const amount: number | null = extracted.extraction.answers.amount.value;
const names: readonly string[] | null = extracted.extraction.answers.names.value;
const confidence: number | undefined = extracted.extraction.answers.amount.confidence;
// @ts-expect-error Extracted number is not text.
const wrong: string = extracted.extraction.answers.amount.value;
const batch = await extractBatch(extractor, [{ state: '4', fields: { amount: { type: 'number' } } }]);
const validText = { state: 'invoice', fields: { title: { type: 'text' } } } as const;
const boundedForecast = { state: 'invoice', fields: { sales: { type: 'forecast', min: 0, max: 10, horizon: 2 } } } as const;
const mixed = [validText, boundedForecast] as const;
await extractBatch(extractor, mixed);
await extractBatch<ExtractionRequest, ExtractionResult>(extractor, [validText]);
declare const dynamicInputs: readonly ExtractionRequest[];
await extractBatch(extractor, dynamicInputs);
// @ts-expect-error Batch preflight requires choices for each enum.
await extractBatch(extractor, [validText, { state: 'invoice', fields: { status: { type: 'enum' } } }]);
// @ts-expect-error A saved forecast without a horizon cannot be dispatched in a batch.
await extractBatch(extractor, [validText, historicalForecast]);
// @ts-expect-error Explicit generic arguments cannot bypass the built-in batch schema.
await extractBatch<ExtractionRequest, ExtractionResult>(extractor, [historicalForecast]);
const sameKey = [{ ...validText, fields: { sales: validText.fields.title } }, historicalForecast];
// @ts-expect-error An inferred array can contain an invalid forecast under the same key as a valid text field.
await extractBatch(extractor, sameKey);
const openRouter = new OpenRouterExtractionProvider({ model: 'vendor/extract' });
// @ts-expect-error OpenRouter forecasts also require an interval on single calls.
openRouter.extract(boundedForecast);
// @ts-expect-error Each OpenRouter batch entry uses the same forecast contract.
await extractBatch(openRouter, mixed);
await extractBatch(openRouter, [validText, { state: 'invoice', fields: {
    sales: { ...boundedForecast.fields.sales, interval: 'day' },
} }]);
declare const custom: ExtractionProvider<{ readonly documentId: number }, { readonly label: string }>
    & { readonly name: 'cloudflare-extraction' };
const customBatch = await extractBatch(custom, [{ documentId: 7 }]);
if (customBatch[0]?.ok) {
    const label: string = customBatch[0].result.label;
    void label;
}
// @ts-expect-error The custom provider expects a numeric document ID.
await extractBatch(custom, [{ documentId: '7' }]);
declare const generic: ExtractionResult;
// Default and batch contracts must admit every JSON value that extraction preserves.
const unknownNumber: typeof generic.extraction.answers[string]['value'] = 4;
const unknownList: typeof generic.extraction.answers[string]['value'] = [1, 'date'];
const unknownForecast: typeof generic.extraction.answers[string]['value'] = { steps: [] };
const unionValue: ExtractionValue<{ type: 'number' | 'date' }> = 4;
const unionDate: ExtractionValue<{ type: 'number' | 'date' }> = '2026-10-21';
const numberList: ExtractionValue<ExtractionField & { type: 'list' }> = [1];
if (batch[0]?.ok) {
    // @ts-expect-error Unknown field types cannot be assumed to be text.
    const assumedText: string | null = batch[0].result.extraction.answers.amount.value;
    void assumedText;
}
// @ts-expect-error Literal text lists still exclude numbers.
const wrongList: typeof names = [1];
const commands: LiveCommand[] = [];
const live = createLiveDecisions({ transport: { send(command) { commands.push(command); }, subscribe(_listener) { return () => {}; } } });
live.subscribe(event => { if (event.type === 'decision') { const matched: boolean = event.correlation.matched; void matched; } });
await live.requestDecision();
live.dispose();
void [amount, names, confidence, wrong, unknownNumber, unknownList, unknownForecast, unionValue, unionDate, numberList, wrongList];
const typed = await extractor.extract({ state: 'Invoice', fields: {
    total: { type: 'compute' }, paid: { type: 'boolean', nullable: false }, status: { type: 'enum', enum: ['paid', 0, null] },
    rows: { type: 'list', items: { type: 'object', properties: { amount: { type: 'number' }, label: { type: 'text' } } } },
} });
const total: number | null = typed.extraction.answers.total.value;
const paid: boolean | null = typed.extraction.answers.paid.value;
const status: 'paid' | 0 | null = typed.extraction.answers.status.value;
const lineAmount: number | null | undefined = typed.extraction.answers.rows.value?.[0]?.amount;
const printed: string | null | undefined = typed.extraction.answers.total.printed_value;
// @ts-expect-error The row's amount is numeric.
const incorrectRow: string = typed.extraction.answers.rows.value![0]!.amount;
void [total, paid, status, lineAmount, printed, incorrectRow];
