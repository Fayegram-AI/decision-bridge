import type { OpenRouterRequestMetadata } from '../openrouter.mjs';
import type { JsonValue, TransportOptions, ProviderCallOptions, BatchOptions, ErrorDetails, ModelList } from '../index.mjs';
import type { CloudflareGatewayOptions, CloudflareBindingGatewayOptions, CloudflareTransportMetadata } from '../cloudflare-decisions.mjs';

// Preserve the type aliases available to existing consumers and keep declaration-only names private.
export type { CharacterSpan, ListItemValue, FieldValue, Settings, OpenRouterFieldValue };

type ScalarListItem = 'text' | 'number' | 'date';
export type OpenRouterExtractionFieldType = 'text' | 'number' | 'date' | 'time' | 'datetime' | 'duration' | 'list' | 'estimate' | 'forecast';
export type ExtractionFieldType = OpenRouterExtractionFieldType | 'compute' | 'boolean' | 'enum' | 'object';
interface SharedFieldOptions {
    readonly instructions?: string; readonly unit?: string;
    readonly integer?: boolean; readonly decimals?: number;
    readonly min?: number | string; readonly max?: number | string; readonly step?: number | 'month' | 'year';
    readonly scale?: 'linear' | 'log'; readonly null_threshold?: number; readonly horizon?: number;
    readonly interval?: 'step' | 'minute' | 'hour' | 'day' | 'week' | 'month' | 'quarter' | 'year';
}
type ExtractionProperty = ExtractionField & ({ readonly type: 'text' | 'number' | 'boolean' } |
    { readonly type: 'enum'; readonly enum: readonly JsonValue[] });
export type ExtractionProperties = Readonly<Record<string, ExtractionProperty>>;
export interface ExtractionField extends SharedFieldOptions {
    readonly type: ExtractionFieldType;
    readonly nullable?: boolean; readonly knowledge?: boolean; readonly source_only?: boolean;
    readonly minLength?: number; readonly maxLength?: number; readonly pattern?: string;
    readonly minimum?: number; readonly maximum?: number; readonly exclusiveMinimum?: number; readonly exclusiveMaximum?: number;
    readonly enum?: readonly JsonValue[]; readonly max_items?: number;
    readonly properties?: ExtractionProperties;
    readonly items?: ScalarListItem | { readonly type: 'object'; readonly properties: ExtractionProperties;
        readonly instructions?: string; readonly nullable?: boolean };
}
// For generic calls, forbid Cloudflare-only options even when the field comes from a variable.
type OpenRouterField = SharedFieldOptions & { readonly type: OpenRouterExtractionFieldType; readonly items?: ScalarListItem } &
    { readonly [K in Exclude<keyof ExtractionField, keyof SharedFieldOptions | 'type' | 'items'>]?: never };
export type OpenRouterExtractionFields = Readonly<Record<string, OpenRouterField>>;
export type ExtractionFields = Readonly<Record<string, ExtractionField>>;
type ForecastTiming = 'horizon' | 'interval';
type RequiredMembers<Kind extends ExtractionFieldType, Timing extends ForecastTiming> =
    Kind extends 'enum' ? Required<Pick<ExtractionField, 'enum'>> :
    Kind extends 'object' ? Required<Pick<ExtractionField, 'properties'>> :
    Kind extends 'list' ? Required<Pick<ExtractionField, 'items'>> :
    Kind extends 'estimate' ? Required<Pick<ExtractionField, 'min' | 'max'>> :
    Kind extends 'forecast' ? Required<Pick<ExtractionField, 'min' | 'max' | Timing>> : unknown;
type CompleteField<Timing extends ForecastTiming> = {
    [K in ExtractionFieldType]: { readonly type: K } & RequiredMembers<K, Timing>;
}[ExtractionFieldType];
type CheckedField<S extends ExtractionField, Timing extends ForecastTiming> =
    S extends unknown ? S & RequiredMembers<S['type'], Timing> : never;
// The concrete union admits generic maps of valid fields. The per-key check also admits
// dynamically typed fields for runtime validation while checking any known field kinds.
type RequestFields<F extends ExtractionFields, Timing extends ForecastTiming = never> = F & (
    Readonly<Record<string, CompleteField<Timing>>> | { readonly [K in keyof F]: CheckedField<F[K], Timing> }
);
export type CloudflareExtractionModel = 'clairic' | 'clairic-flash';
export type CloudflareExtractionModelSelector = CloudflareExtractionModel | `@cf/cloudflare/${CloudflareExtractionModel}`;
export type ExtractionDocument = string | { readonly content_type: 'application/pdf'; readonly base64: string };
interface ExtractionSnapshotRequest<F extends ExtractionFields = ExtractionFields, Timing extends ForecastTiming = never> {
    readonly model?: CloudflareExtractionModelSelector; readonly state?: string; readonly fields: RequestFields<F, Timing>;
    readonly images?: readonly (string | { readonly content_type: string; readonly base64: string; readonly rotation?: 0 | 90 | 180 | 270 })[];
    readonly documents?: readonly ExtractionDocument[];
    readonly reference_date?: string;
    readonly options?: { readonly include_quantiles?: boolean; readonly return_state_text?: boolean; readonly rejectIfBusy?: boolean };
}
// New forecasts require a horizon. Snapshots passed to validateResult may predate that requirement.
export interface ExtractionRequest<F extends ExtractionFields = ExtractionFields> extends ExtractionSnapshotRequest<F, 'horizon'> {}
type CharacterSpan = readonly [number, number];
export interface ExtractionAnswer<Span = CharacterSpan | null, SingleSpan = CharacterSpan | null> {
    readonly type: ExtractionFieldType; readonly value: JsonValue; readonly guess?: JsonValue;
    readonly confidence?: number; readonly p_null?: number; readonly span?: SingleSpan;
    readonly spans?: readonly Span[]; readonly mean?: JsonValue; readonly median?: JsonValue;
    readonly p10?: JsonValue; readonly p90?: JsonValue; readonly p_below?: number; readonly p_above?: number;
    readonly quantiles?: readonly JsonValue[]; readonly steps?: readonly JsonValue[];
    readonly [key: string]: unknown;
}
export interface CloudflareExtractionAnswer extends ExtractionAnswer {
    readonly valid?: boolean; readonly complete?: boolean; readonly decoder?: string; readonly raw?: string;
    readonly tokens?: number; readonly retry_input_tokens?: number; readonly null_recovered?: boolean;
    readonly confidences?: readonly number[]; readonly p_nulls?: readonly number[]; readonly log_probability?: number;
    readonly confidence_method?: string; readonly p_null_method?: string; readonly span_method?: string;
    readonly property_spans?: readonly Readonly<Record<string, CharacterSpan | null>>[];
    readonly grounding_method?: string; readonly printed_value?: string | null; readonly normalization_method?: string;
    readonly failure_reason?: string; readonly source?: string; readonly unit?: string;
}
type ObjectValue<P> = P extends ExtractionProperties ? { readonly [K in keyof P]: ExtractionValue<P[K]> }
    : Readonly<Record<string, JsonValue>>;
type ListItemValue<I> = I extends { readonly type: 'object'; readonly properties: infer P } ? ObjectValue<P>
    : I extends 'number' ? number : I extends 'text' | 'date' ? string : string | number | Readonly<Record<string, JsonValue>>;
// Distribute over field types so a generic or batched result can carry every native value.
type FieldValue<T extends ExtractionFieldType, I, S extends ExtractionField = { readonly type: T }> = T extends 'number' | 'compute' | 'duration' ? number | null
    : T extends 'boolean' ? boolean | null
    : T extends 'enum' ? (S extends { readonly enum: readonly (infer V)[] } ? V : JsonValue) | null
    : T extends 'object' ? ObjectValue<S['properties']> | null
    : T extends 'list' ? readonly ListItemValue<I>[] | null
    : T extends 'estimate' ? number | string | null
    : T extends 'forecast' ? JsonValue : string | null;
export type ExtractionValue<S extends ExtractionField> = FieldValue<S['type'], S['items'], S>;
export interface ExtractionResponse<F extends ExtractionFields = ExtractionFields> {
    readonly model: string;
    readonly answers: { readonly [K in keyof F]: CloudflareExtractionAnswer & { readonly type: F[K]['type']; readonly value: ExtractionValue<F[K]> } };
    readonly truncated: boolean; readonly state_text?: string;
    readonly usage: { readonly input_tokens: number; readonly output_tokens: number; readonly state_tokens?: number;
        readonly image_tokens?: number; readonly schema_tokens?: number; readonly passes?: number; readonly [key: string]: unknown };
    readonly [key: string]: unknown;
}
/** Historical envelopes can lack the selection origin added in 0.1.11. */
export type SavedExtractionResult<T> = T extends { readonly meta: infer M }
    ? Omit<T, 'meta'> & { readonly meta: Omit<M, 'modelOrigin'> & { readonly modelOrigin?: import('../index.mjs').ModelOrigin } } : T;
export interface ExtractionResult<F extends ExtractionFields = ExtractionFields> {
    readonly extraction: ExtractionResponse<F>;
    readonly meta: CloudflareTransportMetadata & { readonly provider: 'cloudflare-extraction'; readonly requestedModel: string; readonly resolvedModel: string };
}
export interface CloudflareExtractionBinding {
    run(model: `@cf/cloudflare/${CloudflareExtractionModel}`, input: ExtractionRequest,
        options?: { readonly signal?: AbortSignal; readonly returnRawResponse?: boolean; readonly rejectIfBusy?: boolean;
            readonly gateway?: CloudflareBindingGatewayOptions }): Promise<unknown>;
}
type Settings = { model?: CloudflareExtractionModelSelector; rejectIfBusy?: boolean; gateway?: CloudflareGatewayOptions };
export type CloudflareExtractionOptions = import('../index.mjs').ModelPolicy & Settings & (
    | (TransportOptions & { transport?: 'rest'; accountId?: string; apiKey?: string; baseURL?: string; ai?: never })
    | (Omit<TransportOptions, 'fetchImpl'> & { transport: 'binding'; ai: CloudflareExtractionBinding;
        accountId?: never; apiKey?: never; baseURL?: never; fetchImpl?: never }));
export type ExtractionValidationOptions = Settings & { transport?: 'rest' | 'binding'; maxRequestBytes?: number; maxRetries?: number };
export function validateExtractionRequest<const F extends ExtractionFields>(request: ExtractionRequest<F>, options?: ExtractionValidationOptions): ExtractionRequest<F> & { readonly model: CloudflareExtractionModel };
// This declaration-only key distinguishes built-in batch schemas from structural custom providers.
declare const batchSchema: unique symbol;
export class CloudflareExtractionProvider {
    readonly [batchSchema]?: 'cloudflare';
    readonly name: 'cloudflare-extraction'; readonly kind: 'extraction'; readonly defaultModel: CloudflareExtractionModel;
    constructor(options?: CloudflareExtractionOptions);
    validate<const F extends ExtractionFields>(request: ExtractionRequest<F>): ExtractionRequest<F> & { readonly model: CloudflareExtractionModel };
    extract<const F extends ExtractionFields>(request: ExtractionRequest<F>, options?: ProviderCallOptions): Promise<ExtractionResult<F>>;
    validateResult<const F extends ExtractionFields>(result: unknown, request: ExtractionSnapshotRequest<F>): SavedExtractionResult<ExtractionResult<F>>;
}
export type CommonExtractionRequest<F extends ExtractionFields = ExtractionFields> = Omit<ExtractionSnapshotRequest<F>, 'model'> & { readonly model?: string };
export type OpenRouterCommonExtractionRequest<F extends OpenRouterExtractionFields = OpenRouterExtractionFields> =
    Omit<CommonExtractionRequest<F>, 'documents' | 'images' | 'options' | 'fields'> & { readonly documents?: never;
        readonly fields: RequestFields<F, 'horizon' | 'interval'>;
        readonly options?: Readonly<Record<string, never>>;
        readonly images?: readonly (string | { readonly content_type: string; readonly base64: string; readonly rotation?: never })[] };
export interface ExtractionProvider<R = CommonExtractionRequest, T = AnyExtractionResult> {
    readonly name: string; readonly kind: 'extraction'; readonly defaultModel?: string;
    readonly fallbackModel?: string; readonly allowModelFallback?: boolean;
    validate(request: R): R & { readonly model: string };
    extract(request: R, options?: ProviderCallOptions): Promise<T>;
    validateResult(result: unknown, request: R): SavedExtractionResult<T>;
}
export type OpenRouterExtractionOptions = import('../openrouter.mjs').OpenRouterNativeOptions;
export type OpenRouterExtractionAsset = { readonly type?: 'image'; readonly format: 'png' | 'jpg' | 'jpeg' | 'webp'; readonly data_base64: string }
    | { readonly type?: 'document'; readonly format: 'pdf'; readonly data_base64: string };
export interface OpenRouterExtractionRequest<F extends OpenRouterExtractionFields = OpenRouterExtractionFields> extends OpenRouterRequestMetadata {
    readonly model?: string; readonly state?: string; readonly fields: RequestFields<F, 'horizon' | 'interval'>;
    readonly reference_date?: string;
    readonly assets?: Readonly<Record<string, OpenRouterExtractionAsset>>;
}
type OpenRouterFieldValue<T extends OpenRouterExtractionFieldType, I> =
    T extends 'forecast' ? readonly (number | string)[] | null : FieldValue<T, I>;
export type OpenRouterExtractionResponse<F extends OpenRouterExtractionFields = OpenRouterExtractionFields> = Pick<ExtractionResponse<F>, 'model' | 'usage'> & {
    readonly answers: { readonly [K in keyof F]: ExtractionAnswer<CharacterSpan | null, CharacterSpan> & {
        readonly type: F[K]['type']; readonly value: OpenRouterFieldValue<F[K]['type'], F[K]['items']>;
    } };
    readonly truncated?: boolean; readonly state_text?: string | null; readonly id?: string; readonly provider?: string;
};
export interface OpenRouterExtractionResult<F extends OpenRouterExtractionFields = OpenRouterExtractionFields> {
    readonly extraction: OpenRouterExtractionResponse<F>;
    readonly meta: import('../openrouter.mjs').OpenRouterTransportMetadata & { readonly provider: 'openrouter-extraction' };
}
// A runtime field can be portable even when its static type includes a Clairic-only variant.
type ImpossibleKeys<T> = { [K in keyof T]-?: [T[K]] extends [never] ? K : never }[keyof T];
// An index signature permits extra keys without requiring any to be present on the wire.
type RequiredPortableMembers<S> = {
    [K in keyof S as {} extends Pick<S, K> ? never : K]: K extends keyof OpenRouterField ? Extract<S[K], OpenRouterField[K]> : never;
};
type PortableField<S extends ExtractionField> = S extends unknown ?
    ImpossibleKeys<RequiredPortableMembers<S>> extends never
        ? S & OpenRouterField : never : never;
type PortableFields<F extends ExtractionFields> = { readonly [K in keyof F]: PortableField<F[K]> };
type PossibleOpenRouterResult<F extends ExtractionFields> = F extends unknown ?
    ImpossibleKeys<PortableFields<F>> extends never ? OpenRouterExtractionResult<PortableFields<F>> : never : never;
export type AnyExtractionResult<F extends ExtractionFields = ExtractionFields> = ExtractionResult<F> | PossibleOpenRouterResult<F>;
export class OpenRouterExtractionProvider implements ExtractionProvider<OpenRouterCommonExtractionRequest, OpenRouterExtractionResult> {
    readonly [batchSchema]?: 'openrouter';
    readonly name: 'openrouter-extraction'; readonly kind: 'extraction'; readonly defaultModel?: string;
    constructor(options?: OpenRouterExtractionOptions);
    listModels(options?: ProviderCallOptions): Promise<ModelList & Readonly<Record<string, unknown>>>;
    validate<const F extends OpenRouterExtractionFields>(request: OpenRouterCommonExtractionRequest<F>): OpenRouterCommonExtractionRequest<F> & { readonly model: string };
    extract<const F extends OpenRouterExtractionFields>(request: OpenRouterCommonExtractionRequest<F>, options?: ProviderCallOptions): Promise<OpenRouterExtractionResult<F>>;
    validateResult<const F extends OpenRouterExtractionFields>(result: unknown, request: OpenRouterCommonExtractionRequest<F>): SavedExtractionResult<OpenRouterExtractionResult<F>>;
    createExtraction<const F extends OpenRouterExtractionFields>(request: OpenRouterExtractionRequest<F>, options?: ProviderCallOptions): Promise<OpenRouterExtractionResult<F>>;
}
export type InferredExtraction = CloudflareExtractionOptions & { type?: never; model: CloudflareExtractionModelSelector };
export type ExtractionProviderConfig = InferredExtraction | ({ type: 'cloudflare-extraction' } & CloudflareExtractionOptions)
    | ({ type: 'openrouter-extraction' } & OpenRouterExtractionOptions);
export function createExtractionProvider(options: InferredExtraction | { type: 'cloudflare-extraction' } & CloudflareExtractionOptions): CloudflareExtractionProvider;
export function createExtractionProvider(options: { type: 'openrouter-extraction' } & OpenRouterExtractionOptions): OpenRouterExtractionProvider;
export function createExtractionProvider(options: ExtractionProviderConfig): CloudflareExtractionProvider | OpenRouterExtractionProvider;

type BatchRecord<T> = { readonly index: number; readonly ok: true; readonly result: T }
    | { readonly index: number; readonly ok: false; readonly error: ErrorDetails };
export type ExtractionBatchRecord = BatchRecord<ExtractionResult>;
export function extractBatch<const Fields extends readonly ExtractionFields[]>(provider: CloudflareExtractionProvider,
    inputs: { readonly [I in keyof Fields]: ExtractionRequest<Fields[I]> }, options?: BatchOptions): Promise<readonly ExtractionBatchRecord[]>;
export function extractBatch<const Fields extends readonly OpenRouterExtractionFields[]>(provider: OpenRouterExtractionProvider,
    inputs: { readonly [I in keyof Fields]: OpenRouterCommonExtractionRequest<Fields[I]> }, options?: BatchOptions):
    Promise<readonly BatchRecord<OpenRouterExtractionResult>[]>;
// When callers specify R and T explicitly, keep the built-in field requirements on the
// inputs themselves. A structural custom provider only requires R.
type CompleteRequest<R, Timing extends ForecastTiming> = R & { readonly fields: Readonly<Record<string, CompleteField<Timing>>> };
type BatchArgs<R, T, Schema, Input> = [provider: ExtractionProvider<R, T> & { readonly [batchSchema]?: Schema },
    inputs: readonly (R & Input)[], options?: BatchOptions];
export function extractBatch<R, T>(...args: BatchArgs<R, T, never, unknown> |
    BatchArgs<R, T, 'cloudflare', CompleteRequest<ExtractionRequest, 'horizon'>> |
    BatchArgs<R, T, 'openrouter', CompleteRequest<OpenRouterCommonExtractionRequest, 'horizon' | 'interval'>>):
    Promise<readonly BatchRecord<T>[]>;
