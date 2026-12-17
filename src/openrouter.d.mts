/** OpenRouter's native wire types preserve optional confidence and distributions. */
import type { ModelMetadata, ModelPolicy, JsonValue, State, Instructions, Entry, TransportOptions, DecisionProvider, Questions, EvaluationRequest,
    ProviderCallOptions, ProviderResult, Capabilities, ResultValidationOptions, ModelList, ResolvedRequest, BoxCoordinates } from './index.mjs';

export interface OpenRouterPreferences {
    readonly allow_fallbacks?: boolean | null; readonly require_parameters?: boolean | null;
    readonly order?: readonly string[] | null; readonly only?: readonly string[] | null; readonly ignore?: readonly string[] | null;
    readonly data_collection?: 'allow' | 'deny' | null; readonly zdr?: boolean | null;
    readonly [key: string]: JsonValue | undefined;
}
export interface OpenRouterNativeOptions extends TransportOptions, ModelPolicy {
    protocol?: 'v1' | 'alpha'; apiKey?: string; model?: string; baseURL?: string; providerPreferences?: OpenRouterPreferences;
}
export type OpenRouterDecisionsOptions = OpenRouterNativeOptions & (
    | { api?: 'decisions' } | { api: 'systemone'; protocol?: never }
);
export interface OpenRouterImageAsset { readonly type?: 'image'; readonly format: 'png' | 'jpg' | 'jpeg'; readonly data_base64: string; }
export interface OpenRouterRequestMetadata {
    readonly provider?: OpenRouterPreferences | null; readonly session_id?: string; readonly user?: string;
    readonly trace?: Readonly<Record<string, JsonValue>>;
}
export type OpenRouterDecisionQuestion =
    | { readonly type: 'noul'; readonly instructions: Instructions; readonly criteria?: { readonly true?: Instructions; readonly false?: Instructions } }
    | { readonly type: 'choice'; readonly instructions: Instructions; readonly criteria: Readonly<Record<string, Entry>> }
    | { readonly type: 'score'; readonly instructions: Instructions; readonly criteria: readonly Instructions[] }
    | { readonly type: 'box'; readonly instructions: Instructions };
export type OpenRouterDecisionQuestions = Readonly<Record<string, OpenRouterDecisionQuestion>>;
export interface OpenRouterDecisionRequest<Q extends OpenRouterDecisionQuestions = OpenRouterDecisionQuestions> extends OpenRouterRequestMetadata {
    readonly model?: string; readonly state: State; readonly questions: Q;
    readonly assets?: Readonly<Record<string, OpenRouterImageAsset>>;
}
export type OpenRouterDecisionAnswer<Q extends OpenRouterDecisionQuestion> = Q extends { readonly type: 'noul' }
    ? { readonly type: 'noul'; readonly noul: number; readonly confidence?: number }
    : Q extends { readonly type: 'choice' } ? { readonly type: 'choice'; readonly choice: string;
        readonly probabilities?: Readonly<Record<string, number>>; readonly confidence?: number }
    : Q extends { readonly type: 'score' } ? { readonly type: 'score'; readonly score: number;
        readonly probabilities?: Readonly<Record<string, number>>; readonly legend?: Readonly<Record<string, Instructions>>; readonly confidence?: number }
    : { readonly type: 'box'; readonly box: BoxCoordinates; readonly confidence?: number };
export interface OpenRouterUsage { readonly input_tokens: number; readonly output_tokens: number; readonly cost?: number; }
export interface OpenRouterMetadata {
    readonly usage: OpenRouterUsage;
    readonly answers?: Readonly<Record<string, { readonly confidence: number }>>;
}
export interface OpenRouterDecisionResponse<Q extends OpenRouterDecisionQuestions = OpenRouterDecisionQuestions> {
    readonly model: string; readonly id?: string; readonly provider?: string;
    readonly answers: { readonly [K in keyof Q]: OpenRouterDecisionAnswer<Q[K]> }; readonly usage: OpenRouterUsage;
}
export interface OpenRouterTransportMetadata extends ModelMetadata {
    readonly attempts: number; readonly durationMs: number; readonly requestId?: string;
    readonly requestedModel: string; readonly resolvedModel: string; readonly responseId?: string; readonly upstreamProvider?: string;
}
type TextCriteria = { readonly unit?: string; readonly null_threshold?: number };
type NumberCriteria = TextCriteria & { readonly integer?: boolean; readonly decimals?: number };
type EstimateCriteria = TextCriteria & { readonly min: number | string; readonly max: number | string;
    readonly step?: number | 'month' | 'year'; readonly scale?: 'linear' | 'log' };
type ForecastCriteria = EstimateCriteria & { readonly horizon: number;
    readonly interval: 'step' | 'minute' | 'hour' | 'day' | 'week' | 'month' | 'quarter' | 'year' };
type ValueQuestion = { readonly instructions?: string } & (
    | { readonly type: 'extract_text' | 'extract_date' | 'extract_time' | 'extract_datetime' | 'multi_extract_text' |
        'multi_extract_date'; readonly criteria?: TextCriteria }
    | { readonly type: 'extract_number' | 'extract_duration' | 'multi_extract_number'; readonly criteria?: NumberCriteria }
    | { readonly type: 'extract_estimate'; readonly criteria: EstimateCriteria }
    | { readonly type: 'extract_forecast'; readonly criteria: ForecastCriteria }
);
type JudgmentQuestion = OpenRouterDecisionQuestion & { readonly type: 'box' }
    | { readonly type: 'noul' | 'predicate'; readonly instructions?: Instructions;
        readonly criteria?: { readonly true?: Instructions; readonly false?: Instructions } }
    | { readonly type: 'choice'; readonly criteria: Readonly<Record<string, Entry>>; readonly instructions?: Instructions }
    | { readonly type: 'score'; readonly criteria: readonly Instructions[]; readonly instructions?: Instructions };
export type OpenRouterUnifiedQuestion = JudgmentQuestion | ValueQuestion;
export type OpenRouterUnifiedQuestions = Readonly<Record<string, OpenRouterUnifiedQuestion>>;
type UnifiedAssets = Readonly<Record<string, import('./extraction/index.mjs').OpenRouterExtractionAsset>>;
export type OpenRouterUnifiedRequest<Q extends OpenRouterUnifiedQuestions = OpenRouterUnifiedQuestions> =
    OpenRouterRequestMetadata & { readonly model?: string; readonly questions: Q; readonly reference_date?: string } & (
        | { readonly state: State; readonly assets?: UnifiedAssets }
        | (Q[keyof Q] extends ValueQuestion ? { readonly state?: never; readonly assets: UnifiedAssets } : never)
    );
type ValueOf<T> = T extends `multi_extract_${infer Item}` ? readonly (Item extends 'number' ? number : string)[]
    : T extends 'extract_number' | 'extract_duration' ? number
    : T extends 'extract_estimate' ? number | string
    : T extends 'extract_forecast' ? readonly (number | string)[] : string;
type ValueAnswer<T extends ValueQuestion['type']> = T extends unknown ? {
    readonly type: T; readonly value: ValueOf<T> | null;
    readonly confidence?: number; readonly p_null?: number; readonly [key: string]: unknown;
} : never;
export type OpenRouterUnifiedAnswer<Q extends OpenRouterUnifiedQuestion> =
    | { readonly type: 'refusal'; readonly reason?: string }
    | (Q extends ValueQuestion ? ValueAnswer<Q['type']>
        : Q extends { readonly type: 'noul' | 'predicate' } ? OpenRouterDecisionAnswer<{ type: 'noul'; instructions: string }>
        : OpenRouterDecisionAnswer<Q & { instructions: Instructions } & OpenRouterDecisionQuestion>);
export interface OpenRouterUnifiedResponse<Q extends OpenRouterUnifiedQuestions = OpenRouterUnifiedQuestions> {
    readonly model: string; readonly id?: string; readonly provider?: string;
    readonly answers: { readonly [K in keyof Q]: OpenRouterUnifiedAnswer<Q[K]> };
    readonly usage: OpenRouterUsage; readonly truncated?: boolean; readonly state_text?: string | null;
}

export interface OpenRouterUnifiedResult<Q extends OpenRouterUnifiedQuestions = OpenRouterUnifiedQuestions> {
    readonly decision: OpenRouterUnifiedResponse<Q>;
    readonly meta: OpenRouterTransportMetadata & { readonly provider: 'openrouter-decisions' };
}

export class OpenRouterDecisionsProvider implements DecisionProvider {
    readonly name: 'openrouter-decisions'; readonly kind: 'decision'; readonly probabilitySource: 'native'; readonly defaultModel?: string;
    constructor(options?: OpenRouterDecisionsOptions);
    /** Request forms the adapter can encode. OpenRouter checks the selected model at dispatch. */
    getCapabilities(model?: string): Capabilities;
    getResultValidationOptions(): ResultValidationOptions;
    validateRequest(request: ResolvedRequest): void;
    evaluate<const Q extends Questions>(request: EvaluationRequest<Q>, options?: ProviderCallOptions): Promise<ProviderResult<Q>>;
    createDecision<const Q extends OpenRouterDecisionQuestions>(request: OpenRouterDecisionRequest<Q>, options?: ProviderCallOptions):
        Promise<{ readonly decision: OpenRouterDecisionResponse<Q>; readonly meta: OpenRouterTransportMetadata & { readonly provider: 'openrouter-decisions' } }>;
    createUnifiedDecision<const Q extends OpenRouterUnifiedQuestions>(request: OpenRouterUnifiedRequest<Q>, options?: ProviderCallOptions):
        Promise<OpenRouterUnifiedResult<Q>>;
    listModels(options?: ProviderCallOptions): Promise<ModelList & Readonly<Record<string, unknown>>>;
}
