/** JSON values are read-only because the bridge snapshots/freezes its boundaries. */
import type { JevDangerZone, JevQuestions, JevDecisionRequest, JevDecisionResponse, JevTransportMetadata } from './jev.d.mts';
export type { JevDangerZone, JevImageAsset, JevQuestions, JevDecisionRequest, JevDecisionResponse, JevTransportMetadata } from './jev.d.mts';
import type { NativeDecisionRequest, OpenAIDecisionResponse, OpenAIDecisionUsage,
    OpenAIDecisionsMetadata, OpenAIDecisionsTransportMetadata, DecisionJsonData } from './decisions.d.mts';
export type { NativeDecisionInputPart, NativeDecisionToolOutputPart, NativeDecisionQuestionPart, NativeDecisionJSONPart,
    NativeDecisionInputItem, DecisionJsonData, DecisionCacheBreakpoint, DecisionCacheOptions,
    NativeDecisionMessage, NativeDecisionQuestion, NativeDecisionRequest,
    NativeDecisionAnswer, OpenAIDecisionResponse, OpenAIDecisionUsage, OpenAIDecisionsMetadata,
    OpenAIDecisionsTransportMetadata, TransportMetadata } from './decisions.d.mts';
import type { CloudflareDecisionsOptions, CloudflareDecisionRequest, CloudflareDecisionResponse,
    CloudflareTransportMetadata, CloudflareDecisionsMetadata } from './cloudflare-decisions.d.mts';
export type { CloudflareDecisionModel, CloudflareDecisionImage, CloudflareDecisionAudio, CloudflareDecisionVideo,
    CloudflareDecisionQuestion, CloudflareDecisionRequest,
    CloudflareDecisionAnswer, CloudflareDecisionUsage, CloudflareDecisionResponse, CloudflareGatewayOptions,
    CloudflareAIBinding, CloudflareDecisionsOptions, CloudflareTransportMetadata,
    CloudflareDecisionsMetadata } from './cloudflare-decisions.d.mts';
export type JsonValue = string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type Entry = string | { readonly [key: string]: JsonValue } | readonly JsonValue[] | null;
export type State = Exclude<Entry, null>;
export type Instructions = State;
export type ChoiceCriteria = Readonly<Record<string, Entry>>;
export type ScoreCriteria = readonly [Instructions, Instructions, ...Instructions[]];
export interface ChoiceQuestion<C extends ChoiceCriteria = ChoiceCriteria> {
    readonly instructionParts?: never;
  readonly type: 'choice'; readonly instructions: Instructions; readonly criteria: C;
  readonly options?: never;
}
export interface NoulQuestion {
    readonly instructionParts?: never;
  readonly type: 'noul'; readonly instructions: Instructions;
  readonly criteria?: { readonly true?: Instructions; readonly false?: Instructions };
}
export interface BoxQuestion {
    readonly instructionParts?: never;
    readonly type: 'box'; readonly instructions: Instructions; readonly criteria?: never;
}
export interface BoxCoordinates {
    readonly top: number; readonly bottom: number; readonly left: number; readonly right: number;
}
export interface BoxAnswer {
    readonly type: 'box'; readonly box: BoxCoordinates; readonly confidence?: number;
}
export interface ScoreQuestion<C extends ScoreCriteria = ScoreCriteria> {
    readonly instructionParts?: never;
  readonly type: 'score'; readonly instructions: Instructions; readonly criteria: C;
  readonly levels?: never;
}
export interface ChoiceOption<V extends string | boolean = string | boolean> {
    readonly value: V; readonly description?: Entry;
}
export interface TypedChoiceQuestion<O extends readonly ChoiceOption[] = readonly ChoiceOption[]> {
    readonly instructionParts?: never;
    readonly type: 'choice'; readonly instructions: Instructions; readonly options: O; readonly criteria?: never;
}
export interface ScoreLevel { readonly label: string; readonly description?: Instructions; }
export type ScoreLevels = readonly [ScoreLevel, ScoreLevel, ...ScoreLevel[]];
export interface LabeledScoreQuestion<L extends ScoreLevels = ScoreLevels> {
    readonly instructionParts?: never;
    readonly type: 'score'; readonly instructions: Instructions; readonly levels: L; readonly criteria?: never;
}
export type DecisionConversationItem = import('./decisions.mjs').NativeDecisionInputItem;
export type DecisionMediaSource =
    { readonly dataUrl: string; readonly url?: never; readonly mimeType?: never }
    | { readonly url: string; readonly mimeType: string; readonly dataUrl?: never };
export type DecisionImageResolution = 'low' | 'medium' | 'high' | 'ultra_high';
export type DecisionVideoResolution = 'low' | 'medium' | 'high';
/** Image detail and explicit resolution are alternative controls. */
export type DecisionImageControls =
    { readonly detail?: 'low' | 'high' | 'auto' | 'original' | null; readonly resolution?: never }
    | { readonly resolution: DecisionImageResolution; readonly detail?: null };
export type DecisionDocumentResolution = 'low' | 'medium' | 'high';
export type DecisionPageLayer = 'page_image' | 'page_text';
export interface DecisionPageOptions {
    readonly startPage?: number;
    readonly endPage?: number;
    readonly contentLayers?: readonly DecisionPageLayer[];
}
export type DecisionInputPart = { readonly type: 'text'; readonly text: string;
        readonly promptCacheBreakpoint?: import('./decisions.mjs').DecisionCacheBreakpoint | null }
    | ({ readonly type: 'image';
        readonly promptCacheBreakpoint?: import('./decisions.mjs').DecisionCacheBreakpoint | null }
        & DecisionImageControls
        & ({ readonly dataUrl: string; readonly url?: never; readonly mimeType?: never }
            | { readonly url: string; readonly dataUrl?: never; readonly mimeType?: string }))
    | { readonly type: 'json'; readonly data: DecisionJsonData; readonly promptCacheBreakpoint?: never }
    | ({ readonly type: 'audio' } & DecisionMediaSource)
    | ({ readonly type: 'video'; readonly resolution?: DecisionVideoResolution } & DecisionMediaSource)
    | ({ readonly type: 'document'; readonly resolution?: DecisionDocumentResolution; readonly pageOptions?: DecisionPageOptions } & (
        { readonly dataUrl: string; readonly url?: never } | { readonly url: string; readonly dataUrl?: never }));
export type OrderedInput = readonly DecisionInputPart[];
/** Content is explicit; legacy instruction arrays always remain JSON values. */
export type QuestionInstructionPart =
    | { readonly type: 'text'; readonly text: string; readonly promptCacheBreakpoint?: never }
    | ({ readonly type: 'image'; readonly detail?: 'low' | 'high' | 'auto' | 'original' | null;
        readonly promptCacheBreakpoint?: never }
        & ({ readonly dataUrl: string; readonly url?: never } | { readonly url: string; readonly dataUrl?: never }))
    | { readonly type: 'json'; readonly data: DecisionJsonData; readonly promptCacheBreakpoint?: never };
export type QuestionInstructionParts = readonly QuestionInstructionPart[];
type ContentQuestion = ChoiceQuestion | TypedChoiceQuestion | NoulQuestion | ScoreQuestion | LabeledScoreQuestion;
export type QuestionWithParts<Q extends ContentQuestion = ContentQuestion> = Q extends ContentQuestion
    ? Omit<Q, 'instructions' | 'instructionParts'> & { readonly instructions?: never; readonly instructionParts: QuestionInstructionParts }
    : never;
export type Question = ContentQuestion | BoxQuestion | QuestionWithParts;
export type Questions = Readonly<Record<string, Question>>;
export interface ChoiceAnswer<K extends string = string> {
  readonly type: 'choice'; readonly choice: K;
  readonly probabilities: Readonly<Record<K, number>>;
  /** Reported by native decision providers; never invented for generative backends. */
  readonly confidence?: number;
}
export interface NoulAnswer { readonly type: 'noul'; readonly noul: number; }
export interface TypedChoiceAnswer<V extends string | boolean = string | boolean> {
    readonly type: 'choice'; readonly choice: V;
    readonly probabilities: readonly { readonly value: V; readonly probability: number }[];
    readonly confidence?: number;
}
export interface ScoreAnswer {
  readonly type: 'score'; readonly score: number; readonly confidence?: number;
  readonly probabilities: Readonly<Record<string, number>>;
  readonly legend: Readonly<Record<string, Entry>>;
}
export interface LabeledScoreAnswer<L extends ScoreLevels = ScoreLevels> extends Omit<ScoreAnswer, 'legend'> {
    readonly legend: Readonly<Record<string, L[number]>>;
}
type ChoiceLabel<K> = K extends string ? K : K extends number ? `${K}` : never;
export type AnswerFor<Q extends Question> = Q extends { readonly type: 'choice'; readonly options: infer O extends readonly ChoiceOption[] }
    ? TypedChoiceAnswer<O[number]['value']>
    : Q extends { readonly type: 'score'; readonly levels: infer L extends ScoreLevels } ? LabeledScoreAnswer<L>
    : Q extends { readonly type: 'choice'; readonly criteria: infer C extends ChoiceCriteria } ? ChoiceAnswer<ChoiceLabel<keyof C>>
    : Q extends { readonly type: 'noul' } ? NoulAnswer : Q extends BoxQuestion ? BoxAnswer : ScoreAnswer;
export type EvaluationRequest<Q extends Questions = Questions> = {
    readonly questions: Q; readonly model?: string; readonly safetyIdentifier?: string | null;
    readonly promptCacheKey?: string | null;
    readonly promptCacheOptions?: import('./decisions.mjs').DecisionCacheOptions | null;
} & ({ readonly state: State; readonly input?: never; readonly conversation?: never }
    | { readonly input: OrderedInput; readonly state?: never; readonly conversation?: never }
    | { readonly conversation: readonly DecisionConversationItem[]; readonly state?: never; readonly input?: never });
export type ResolvedRequest<Q extends Questions = Questions> = EvaluationRequest<Q> & { readonly model: string };
export interface Usage {
  /** Null means not reported, not zero tokens. */
  readonly input_tokens: number | null; readonly output_tokens: number | null;
  readonly cache_creation_input_tokens?: number; readonly cache_read_input_tokens?: number;
}
export interface ProviderResult<Q extends Questions = Questions> {
  readonly model: string;
  readonly answers: { readonly [K in keyof Q]: AnswerFor<Q[K]> };
  readonly usage: Usage;
  readonly meta?: Readonly<Record<string, JsonValue>> & { readonly openaiDecisions?: OpenAIDecisionsMetadata; readonly cloudflareDecisions?: CloudflareDecisionsMetadata;
      readonly geminiDecisions?: import('./gemini-decisions.mjs').GeminiDecisionsMetadata;
      readonly openRouter?: import('./openrouter.mjs').OpenRouterMetadata };
}
export type ModelOrigin = 'request' | 'configuration' | 'route' | 'default' | 'user-fallback' | 'environment';
export interface ModelPolicy { fallbackModel?: string; allowModelFallback?: boolean; }
export interface ModelMetadata {
    readonly modelOrigin: ModelOrigin;
    readonly requestedModel: string;
    readonly resolvedModel: string;
    readonly reportedModel?: string;
    readonly modelSource?: 'reported' | 'requested';
}
export interface Metadata {
  readonly modelOrigin: ModelOrigin; readonly reportedModel?: string;
  readonly provider: string; readonly providerKind: ProviderKind; readonly requestedModel: string;
  /** Canonical ID supplied to the provider. */
  readonly resolvedModel: string;
  readonly probabilitySource: 'native' | 'elicited' | 'unspecified' | (string & {});
  readonly confidenceSource?: 'native' | 'unavailable' | (string & {});
  readonly modelSource?: 'reported' | 'requested';
  readonly bridgeVersion: string; readonly schemaVersion: number;
  readonly totalDurationMs: number; readonly observerDurationMs: number;
  readonly observerFailures: readonly string[];
  readonly durationMs?: number; readonly attempts?: number; readonly requestId?: string;
  readonly openaiDecisions?: OpenAIDecisionsMetadata;
  readonly geminiDecisions?: import('./gemini-decisions.mjs').GeminiDecisionsMetadata;
  readonly openRouter?: import('./openrouter.mjs').OpenRouterMetadata;
  readonly cloudflareDecisions?: CloudflareDecisionsMetadata; readonly gatewayLogId?: string;
  readonly [key: string]: unknown;
}
export type EvaluationResult<Q extends Questions = Questions> = Omit<ProviderResult<Q>, 'meta'> & { readonly meta: Metadata };
export interface ProviderCallOptions { signal?: AbortSignal; }
export interface CallOptions extends ProviderCallOptions { timeoutMs?: number; }
export interface ModelList {
  readonly models: readonly { readonly name: string; readonly description?: string;
    readonly release_date?: string; readonly [key: string]: unknown }[];
  readonly has_more?: boolean; readonly last_id?: string;
}
export interface RequestValidationOptions { readonly maxJsonNodes?: number; }
export interface ResultValidationOptions extends RequestValidationOptions {
    readonly native?: boolean; readonly nullableUsage?: boolean; readonly probabilityDecimalPlaces?: number;
}
export type ProviderKind = 'decision' | 'generative';
export interface Provider extends Readonly<ModelPolicy> {
  readonly kind: ProviderKind;
  readonly name: string; readonly defaultModel?: string; readonly probabilitySource?: string;
  evaluate(request: ResolvedRequest, options?: ProviderCallOptions): Promise<ProviderResult>;
  listModels?(options?: ProviderCallOptions): Promise<ModelList>;
  getCapabilities?(model?: string): Partial<Capabilities>;
  /** Pure synchronous policy; response metadata cannot select validation tolerance. */
  getResultValidationOptions?(model?: string): ResultValidationOptions;
  /** Pure synchronous preflight on a frozen resolved request; throw to reject. */
  validateRequest?(request: ResolvedRequest): void;
}
export interface DecisionProvider extends Provider { readonly kind: 'decision'; }
export interface Capabilities {
    /** When present, flags describe the request encoder. Model support is checked upstream. */
    readonly capabilityScope?: 'adapter';
    readonly maxJsonNodes?: number;
    readonly imageResolutions?: readonly DecisionImageResolution[];
    readonly videoResolutions?: readonly DecisionVideoResolution[];
    readonly documents?: boolean; readonly remoteAudio?: boolean; readonly remoteVideos?: boolean; readonly remoteDocuments?: boolean;
    readonly documentResolutions?: readonly DecisionDocumentResolution[];
    readonly documentPageOptions?: boolean;
    /** Custom profiles default to PDF. A wildcard MIME range accepts any inline document format. */
    readonly documentMimeTypes?: readonly string[];
    readonly maxDocuments?: number | null;
    readonly questionContentTypes?: readonly ('text' | 'image' | 'json')[];
    readonly jsonInput?: boolean; readonly questionContent?: boolean;
    readonly conversation?: boolean; readonly toolHistory?: boolean; readonly remoteImages?: boolean; readonly promptCaching?: boolean;
    readonly boxes?: boolean;
    readonly audio?: boolean; readonly videos?: boolean;
    readonly maxAudioClips?: number | null; readonly maxVideos?: number | null;
    readonly supported: boolean; readonly orderedInput: boolean; readonly images: boolean;
    readonly typedChoices: boolean; readonly labeledScores: boolean; readonly safetyIdentifier: boolean;
    readonly maxQuestions?: number | null; readonly maxQuestionIdLength?: number | null;
    readonly maxImages: number | null; readonly maxChoiceOptions: number | null; readonly maxScoreLevels: number | null;
}
export interface ExtensionContext {
  readonly provider: string; readonly model: string; readonly questionIds: readonly string[];
  readonly signal: AbortSignal;
}
export interface Extension {
  name: string;
  prepareState?(state: State, context: ExtensionContext): State | undefined | Promise<State | undefined>;
  prepareInput?(input: OrderedInput, context: ExtensionContext): OrderedInput | undefined | Promise<OrderedInput | undefined>;
  prepareConversation?(conversation: readonly DecisionConversationItem[], context: ExtensionContext):
    readonly DecisionConversationItem[] | undefined | Promise<readonly DecisionConversationItem[] | undefined>;
  /** Observer failure is isolated in meta.observerFailures; no inference is retried. */
  onResult?(result: EvaluationResult, context: ExtensionContext): void | Promise<void>;
}
export interface TransportOptions {
  timeoutMs?: number; maxRetries?: number; maxRequestBytes?: number; maxResponseBytes?: number;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
}
export interface JevOptions extends TransportOptions, ModelPolicy { apiKey?: string; model?: string; baseURL?: string; dangerZone?: JevDangerZone; }
export interface OpenAIDecisionsOptions extends TransportOptions, ModelPolicy { apiKey?: string; model?: string; baseURL?: string; }
export interface Bridge {
  readonly provider: string; readonly providerKind: ProviderKind; readonly defaultModel?: string;
  evaluate<const Q extends Questions>(request: EvaluationRequest<Q>, options?: CallOptions): Promise<EvaluationResult<Q>>;
  listModels(options?: CallOptions): Promise<ModelList>;
  getCapabilities(model?: string): Capabilities;
  validate<const Q extends Questions>(request: EvaluationRequest<Q>): ResolvedRequest<Q>;
  validate(request: unknown): ResolvedRequest;
}
export type JevModel = 'jev-latest' | 'jev-preview' | `jev-${number}.${number}.${number}`;
export type OpenAISelector = 'default' | 'luna' | 'gpt-6-luna';
export type NativeDecisionModel = JevModel | OpenAISelector | import('./cloudflare-decisions.mjs').CloudflareDecisionModel
    | import('./gemini-decisions.mjs').GeminiDecisionModel;
export type BridgeOptions = { allowModelFallback?: boolean; extensions?: readonly Extension[]; timeoutMs?: number; observerTimeoutMs?: number } & (
  { provider: Provider; jev?: undefined; model?: never } | { provider?: undefined; jev: JevOptions; model?: never }
  | { provider?: never; jev?: never; model: NativeDecisionModel }
);
export function createBridge(options: BridgeOptions): Bridge;
export class JevProvider implements DecisionProvider {
  readonly kind: 'decision'; readonly name: string; readonly probabilitySource: 'native'; readonly defaultModel: string;
  constructor(options?: JevOptions);
  evaluate<const Q extends Questions>(request: EvaluationRequest<Q>, options?: ProviderCallOptions): Promise<ProviderResult<Q>>;
  listModels(options?: ProviderCallOptions): Promise<ModelList>;
  getCapabilities(model?: string): Capabilities;
  getResultValidationOptions(model?: string): ResultValidationOptions;
  validateRequest(request: ResolvedRequest): void;
  createDecision<const Q extends JevQuestions>(request: JevDecisionRequest<Q>, options?: ProviderCallOptions):
      Promise<{ readonly decision: JevDecisionResponse<Q>; readonly meta: JevTransportMetadata }>;
}
export class OpenAIDecisionsProvider implements DecisionProvider {
    readonly kind: 'decision'; readonly name: 'openai-decisions'; readonly probabilitySource: 'native'; readonly defaultModel: string;
    constructor(options?: OpenAIDecisionsOptions);
    getCapabilities(model?: string): Capabilities;
    validateRequest(request: ResolvedRequest): void;
    evaluate<const Q extends Questions>(request: EvaluationRequest<Q>, options?: ProviderCallOptions): Promise<ProviderResult<Q>>;
    createDecision(request: NativeDecisionRequest, options?: ProviderCallOptions):
        Promise<{ readonly decision: OpenAIDecisionResponse; readonly meta: OpenAIDecisionsTransportMetadata }>;
}
export class CloudflareDecisionsProvider implements DecisionProvider {
    readonly kind: 'decision'; readonly name: 'cloudflare-decisions'; readonly probabilitySource: 'native'; readonly defaultModel: string;
    constructor(options?: CloudflareDecisionsOptions);
    getCapabilities(model?: string): Capabilities;
    getResultValidationOptions(model?: string): ResultValidationOptions;
    validateRequest(request: ResolvedRequest): void;
    evaluate<const Q extends Questions>(request: EvaluationRequest<Q>, options?: ProviderCallOptions): Promise<ProviderResult<Q>>;
    createDecision(request: CloudflareDecisionRequest, options?: ProviderCallOptions):
        Promise<{ readonly decision: CloudflareDecisionResponse; readonly meta: CloudflareTransportMetadata }>;
}
export type CloudflareDecisionsConfig = { type: 'cloudflare-decisions' } & CloudflareDecisionsOptions;
export type JevConfig = { type: 'jev' } & JevOptions;
export { OpenRouterDecisionsProvider } from './openrouter.mjs';
export type { OpenRouterUnifiedAnswer, OpenRouterUnifiedQuestion, OpenRouterUnifiedQuestions, OpenRouterUnifiedRequest,
    OpenRouterUnifiedResponse, OpenRouterUnifiedResult, OpenRouterDecisionsOptions, OpenRouterNativeOptions, OpenRouterPreferences, OpenRouterDecisionRequest,
    OpenRouterDecisionResponse, OpenRouterDecisionQuestions, OpenRouterImageAsset, OpenRouterTransportMetadata } from './openrouter.mjs';
export type OpenRouterDecisionsConfig = { type: 'openrouter-decisions' } & import('./openrouter.mjs').OpenRouterDecisionsOptions;
export { GeminiDecisionsProvider } from './gemini-decisions.mjs';
export type { GeminiDecisionsOptions, GeminiDecisionModel, GeminiDecisionRequest, GeminiDecisionResponse,
    GeminiDecisionQuestions, GeminiDecisionQuestion, GeminiContent, GeminiTextContent, GeminiInstructions,
    GeminiMediaSource, GeminiImageMime, GeminiAudioMime, GeminiVideoMime, GeminiDecisionUsage,
    GeminiNoulAnswer, GeminiChoiceAnswer, GeminiScoreAnswer, GeminiTransportMetadata, GeminiDecisionsMetadata } from './gemini-decisions.mjs';
export type GeminiDecisionsConfig = { type: 'gemini-decisions' } & import('./gemini-decisions.mjs').GeminiDecisionsOptions;
export type InferredJev = JevOptions & { type?: never; model: JevModel };
export type InferredOpenAI = OpenAIDecisionsOptions & { type?: never; model: OpenAISelector };
export type InferredGemini = import('./gemini-decisions.mjs').GeminiDecisionsOptions &
    { type?: never; model: import('./gemini-decisions.mjs').GeminiDecisionModel };
export type InferredCloudflare = CloudflareDecisionsOptions &
    { type?: never; model: import('./cloudflare-decisions.mjs').CloudflareDecisionModel };
export type InferredProvider = InferredJev | InferredOpenAI | InferredGemini | InferredCloudflare;
export type ProviderConfig = InferredProvider | JevConfig | OpenRouterDecisionsConfig | GeminiDecisionsConfig
  | ({ type: 'openai-decisions' } & OpenAIDecisionsOptions)
  | CloudflareDecisionsConfig;
export type OpenAIDecisionsConfig = { type: 'openai-decisions' } & OpenAIDecisionsOptions;
export function createProvider(options: JevConfig | InferredJev): JevProvider;
export function createProvider(options: OpenAIDecisionsConfig | InferredOpenAI): OpenAIDecisionsProvider;
export function createProvider(options: CloudflareDecisionsConfig | InferredCloudflare): CloudflareDecisionsProvider;
export function createProvider(options: OpenRouterDecisionsConfig): import('./openrouter.mjs').OpenRouterDecisionsProvider;
export function createProvider(options: GeminiDecisionsConfig | InferredGemini): import('./gemini-decisions.mjs').GeminiDecisionsProvider;
export function createProvider(options: ProviderConfig | OpenAIDecisionsConfig): DecisionProvider;
export function createProvider(options: ProviderConfig): DecisionProvider;
export function choice<const O extends readonly ChoiceOption[]>(instructions: Instructions, options: O): TypedChoiceQuestion<O>;
export function choice<const C extends ChoiceCriteria>(instructions: Instructions, criteria: C): ChoiceQuestion<C>;
export function noul(instructions: Instructions, criteria?: NoulQuestion['criteria']): NoulQuestion;
export function score<const C extends ScoreCriteria>(instructions: Instructions, criteria: C): ScoreQuestion<C>;
export function scoreLevels<const L extends ScoreLevels>(instructions: Instructions, levels: L): LabeledScoreQuestion<L>;
export function box(instructions: Instructions): BoxQuestion;
export function choiceWithParts<const O extends readonly ChoiceOption[]>(parts: QuestionInstructionParts, options: O): QuestionWithParts<TypedChoiceQuestion<O>>;
export function choiceWithParts<const C extends ChoiceCriteria>(parts: QuestionInstructionParts, criteria: C): QuestionWithParts<ChoiceQuestion<C>>;
export function noulWithParts(parts: QuestionInstructionParts, criteria?: NoulQuestion['criteria']): QuestionWithParts<NoulQuestion>;
export function scoreWithParts<const C extends ScoreCriteria>(parts: QuestionInstructionParts, criteria: C): QuestionWithParts<ScoreQuestion<C>>;
export function scoreLevelsWithParts<const L extends ScoreLevels>(parts: QuestionInstructionParts, levels: L): QuestionWithParts<LabeledScoreQuestion<L>>;
export interface ChoicePolicyOptions<K extends string | boolean = string> {
    minProbability: number; minMargin?: number; abstainOptions?: readonly K[];
    /** Provider-declared probability precision; omission retains the baseline tolerance. */
    probabilityDecimalPlaces?: number | undefined;
}
export interface ChoiceDecision<K extends string | boolean = string> {
  readonly status: 'selected' | 'review'; readonly choice: K;
  readonly selectedProbability: number; readonly margin: number;
  readonly reason: null | 'abstain_option' | 'probability_below_threshold' | 'margin_below_threshold';
}
export function decideChoice<K extends string>(answer: ChoiceAnswer<K>, options: ChoicePolicyOptions<K>): ChoiceDecision<K>;
export function decideChoice<V extends string | boolean>(answer: TypedChoiceAnswer<V>, options: ChoicePolicyOptions<V>): ChoiceDecision<V>;
export interface RefusedQuestion { readonly index: number; readonly name: string | null; }
export interface ErrorDetails { code: string; message: string; status?: number; requestId?: string; gatewayLogId?: string; attempts?: number; upstreamCode?: number;
  routing?: import('./routing/index.mjs').RoutingMetadata;
  source?: 'client' | 'provider'; upstreamErrorCode?: string; upstreamErrorType?: string; retryAfterMs?: number; retryable?: boolean;
    acceptedQuestionTypes?: readonly string[]; refusedQuestions?: readonly RefusedQuestion[]; usage?: OpenAIDecisionUsage; }
export class DecisionError extends Error {
  routing?: import('./routing/index.mjs').RoutingMetadata;
  source?: 'client' | 'provider'; upstreamErrorCode?: string; upstreamErrorType?: string; retryAfterMs?: number; retryable?: boolean;
  code: string; status?: number; requestId?: string; gatewayLogId?: string; attempts?: number; upstreamCode?: number;
  acceptedQuestionTypes?: readonly string[]; refusedQuestions?: readonly RefusedQuestion[]; usage?: OpenAIDecisionUsage;
  constructor(message: string, details?: Omit<ErrorDetails, 'code' | 'message'> & { code?: string });
  toJSON(): ErrorDetails;
}
export function publicError(error: unknown): ErrorDetails;
export function validateRequest<const Q extends Questions>(input: EvaluationRequest<Q>, defaultModel?: string, options?: RequestValidationOptions): ResolvedRequest<Q>;
export function validateRequest(input: unknown, defaultModel?: string, options?: RequestValidationOptions): ResolvedRequest;
export function validateResult<const Q extends Questions>(input: unknown, questions: Q, options?: ResultValidationOptions): ProviderResult<Q>;
export type BatchRecord<Q extends Questions = Questions> =
  | { index: number; ok: true; result: EvaluationResult<Q> }
  | { index: number; ok: false; error: ErrorDetails };
export interface BatchOptions { concurrency?: number; signal?: AbortSignal; stopOnError?: boolean; }
export function evaluateBatch<const Q extends Questions>(bridge: Bridge, inputs: readonly EvaluationRequest<Q>[], options?: BatchOptions): Promise<BatchRecord<Q>[]>;
