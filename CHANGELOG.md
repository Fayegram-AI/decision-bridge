# Changelog

## 0.1.11

- Select a native provider by model or use one unbound provider with several
  compatible models. Results distinguish selection origin, outgoing model
  and reported identity.
- Configure optional model fallback on clients, CLI profiles and routes.
  Explicit selections must agree. Saved pins remain binding even when they
  equal the default. Remove the pin to switch per request.
- Move nested routing models to `route.model`. Automatic routing preserves
  model and API restrictions during preparation, selection and failover.
  See [migration instructions](docs/guides/SWITCHING_MODELS.md#upgrade-from-0110).
- Gemini Decisions defaults to `gemini-decision-2` and retains Decision 1.
  PDF resolution and page options use common result schema version 9.
- Cloudflare Decisions defaults to `clef-2`. Clef, Flash and Omni remain
  available. Clairic models accept up to 32 images and rendered PDF pages
  within a 16 MiB serialized request budget.
- Select Jev 1.16 with `jev-1.16.0`. The default stays `jev-latest`.
- Native OpenRouter uses Decisions v1 at the official origin. The extraction
  methods retain their public field format. Use `createUnifiedDecision()` or
  `--native --unified` for mixed requests. Custom origins keep alpha by default.


## 0.1.10

- Forward Decisions media, questions and Extractions fields and assets for any
  explicit OpenRouter model ID. OpenRouter determines model support at dispatch.
- Choose native OpenRouter routes using advertised input types. Automatic routing
  caches each endpoint's catalog for eight hours by default. Configure or disable
  discovery with `routes.auto.openRouterCatalog`.
- List OpenRouter extraction models with `provider.listModels()`. Native Decisions
  capabilities include `capabilityScope: 'adapter'`.
- Extract computed numbers, booleans, enums, objects and lists of rows with
  Clairic and Clairic Flash. Use field constraints, source-only extraction and
  typed native answer metadata through the SDK, CLI and extraction router.
- Set clockwise image rotation and validate the four-attachment, 4 MiB per
  attachment, 8 MiB combined and 16 MiB serialized request limits before dispatch.
- Validate saved Cloudflare extraction results independently of current dispatch limits.
- Replay Cloudflare and OpenRouter extraction responses with the same JSON limits as live responses.
- Use native browser `fetch` with `fetchImpl` and pass plain JSON, abort signals
  and fetch responses between same-origin windows.
- Routed batches apply JSON limits to each request. Optional routing call
  settings set to `undefined` use their defaults.
- Direct and routed batches validate indexed rows before dispatch. Routing checks
  cancellation signals during inspection and for empty batches.

## 0.1.9

- Add Clairic Flash as `clairic-flash` or `@cf/cloudflare/clairic-flash`. Both
  Clairic models accept inline PDF input over REST and Workers AI bindings,
  including SDK, CLI, batch, and routed extraction.
- Check Cloudflare attachment limits and field constraints before dispatch.
  Field names are limited to 64 characters, decimal settings to six places,
  and forecast horizons to 64 steps. Preserve nullable spans in native results.
- Generate Cloudflare extraction requests that inherit the profile model.
  Offline validation checks the profile selector even when a request selects
  a different model.
- Preserve OpenRouter Decisions catalogue and model-card metadata in the SDK
  and CLI. System One model listing returns `UNSUPPORTED_OPERATION`. Supply
  an explicit model ID for System One inference.

## 0.1.8

- Accept additive response fields in native decisions, generated answers and Live
  acknowledgements. Preserve native extensions and metadata while keeping common
  result shapes, required value/correlation checks and variant-specific decoding.
- Validate and preserve OpenAI's optional cache-write lifetime counters in native
  Decisions, common metadata and Live results.
- Default to Anthropic JSON schema output for known forced-tool-incompatible
  models; retain tool output for others and reject incompatible explicit tool requests.
- Expand OpenRouter model media profiles, including Google inline/HTTPS media
  and PDF, CSV, Office and OpenDocument files, plus ScaleDown inline documents.
  Add document MIME capabilities with PDF defaults for existing custom providers.
- Support asset-only OpenRouter extraction, Clairic WebP and model-specific field
  options. Preserve optional null span entries and Noul confidence metadata.
- Filter OpenRouter discovery by Decisions/System One endpoint, preserving
  upstream metadata. Align model selection across native/common requests and
  routing; reject malformed Anthropic/OpenRouter selectors without coercion hooks.
- Reject explicit null Anthropic thread model, turn-limit and history-limit
  options; omitted options retain their defaults.
- Support both provider credential names and their `DECISION_BRIDGE_` aliases
  across native providers, generative presets, CLI profiles and routing. The
  prefixed name takes precedence; explicit credentials and environment selectors
  retain their selection. Cloudflare account IDs use the same alias policy.
- Generate built-in profiles for default endpoints without pinning an environment
  selector, so either credential name works. Environment templates document both
  forms; explicit endpoints retain a specific selector.

## 0.1.7

- Add native Gemini Decisions with `gemini-decision-1`, common and native SDK
  access, CLI profiles, model metadata discovery, local batches and routing.
- Support Gemini text, image, audio, video and PDF input, including remote media
  references with explicit MIME metadata. New common media forms use result
  schema version 7; existing request forms retain their schema versions.
- Preserve native probabilities, confidence, modality usage and prompt feedback.
  Validate response correlation and classify explicit safety refusals.
- Add scoped `DECISION_BRIDGE_GEMINI_API_KEY` credential lookup, provider
  capability checks and TypeScript contracts without runtime dependencies.
- Infer native Gemini choice IDs as strings when criteria use numeric property names.
- Reject invalid Unicode native Gemini option IDs during local preflight.
- Keep Gemini textual safety diagnostics in `upstreamErrorCode`, preserving the
  numeric `upstreamCode` contract.
- Expose all Gemini image/video resolutions through common input and capabilities,
  with result schema version 8 for explicit resolution controls.
- Allow explicit Gemini request budgets through 160 MiB, retaining the 8 MiB
  default and existing response limits. Apply configured budgets to CLI and routing
  input, and read large JSONL records without repeated whole-record copies.
- Support larger Gemini question and answer sets with bounded 1,000,000-node
  snapshots. Preserve the 200,000-node default for other providers and standalone
  validation unless a larger contract is selected explicitly.
- Ignore inherited request-validation node policies without invoking getters,
  and preserve literal question types when validation options are supplied.

## 0.1.6

- Add native OpenRouter Decisions and Extractions with explicit model IDs,
  provider routing preferences, dedicated native envelopes, multimodal mappings,
  CLI profiles, extraction validation and common routing integration. Preserve
  optional native probabilities and extraction fields.
- Enable Jev boxes on stable `jev-latest` while retaining the images opt-in.
- Extend Live Decisions to resolved startup snapshots, sparse delegation and
  acknowledgement delay settings, all message roles and tool call/output items.
- Add Anthropic workspace headers and explicit first-party request budgets through
  128,000,000 bytes while preserving the 8 MiB default and response limits.
- Add opt-in cumulative Anthropic threads with bounded history, cancellation,
  refusal rollback and one documented continuation-recovery replay.
- Classify native OpenRouter rate/capacity rejections for local failover, preserve
  configured routing in generated native requests, and validate extraction
  forecast payloads, precision limits and normalized saved-result model IDs.
- Validate Anthropic thread iteration metadata before committing accepted history
  and retain cumulative attempt counts when continuation recovery fails.
- Inspect OpenRouter image assets with reserved property names, and validate native
  score legend values before returning them.
- Validate Anthropic workspace IDs before header construction and reject malformed
  thread replay blocks while preserving valid thinking signatures and redacted data.
- Count native OpenRouter session and user identifier limits in Unicode characters,
  preserving valid identifiers containing supplementary characters.
- Keep validated OpenRouter extraction requests reusable across extraction, batching,
  routing and saved-result validation. Reject explicit invalid native model values
  before dispatch instead of silently using the configured model.

## 0.1.5

- Add native OpenAI `input_json` and ordered text/image/JSON question content
  across REST, the common SDK, and CLI validation/evaluation.
- Add `choiceWithParts`, `noulWithParts`, `scoreWithParts`, and
  `scoreLevelsWithParts`, with literal answer inference, capability checks, and
  common result schema version 6. Preserve legacy JSON-text serialization.
- Include question images in capability budgets and routing metadata; replace
  recognized image sources before constructing selector context.
- Add JSON and hosted images to Live user-message items, and content parts to
  Live questions, configuration, acknowledgements, and session snapshots.
- Add opt-in Anthropic `json_schema` output and API `2026-10-21` selection through
  the SDK, CLI flags, environment, and configuration. Keep `tool` output and API
  `2023-06-01` as defaults.
- Handle Anthropic JSON text alongside default thinking blocks, preserve strict
  answer validation, and reject conflicting sampling or output-format parameters
  before dispatch.

## 0.1.4

- Add the `/routing` SDK for direct selection and experimental auto routing of
  decisions and extraction, with enabled targets, capability filtering, rules,
  priorities and optional decision-model selection.
- Add request preparation, application and terminal clarification, ordered
  batches, separate time budgets, bounded failover, cooldowns and usage diagnostics.
- Add version-2 CLI registries, `--route`, offline inspection, initialization
  templates and TypeScript APIs; retain version-1 configuration support.
- Refresh SDK, provider, configuration and troubleshooting documentation for 0.1.4.

## 0.1.3

- Expand OpenAI Decisions with conversation/tool history, remote images and
  prompt caching, including common input, extensions and schema version 5.
- Add Clairic extraction over REST and Workers bindings, with nine field types,
  native predictive metadata and extraction CLI commands.
- Add an existing-connection Live Decisions controller and offline protocol
  validation/replay tools through a dedicated package export.
- Leave service quotas and admission ceilings upstream; preserve explicit client
  resource budgets and improve safe errors and error-aware retries.
- Preserve requested Clairic model aliases in batch diagnostics and parse valid
  retry hints without losing HTTP status or safe IDs when an error body fails.
- Harden Live configuration/history correlation, transcript ordering, item
  acknowledgements, observer isolation, cancellation and connection cleanup.
  Offline event validation and replay retain their respective input/server error
  contracts.
- Document the expanded SDK and CLI APIs, extraction and Live operations, and
  client resource controls.

## 0.1.2

- Add opt-in Jev images, typed bounding boxes, native JSON assets, and long context
  across SDK and CLI, with capability preflight and nullable token usage.

## 0.1.1

- Add OpenAI `default`/`luna` selectors and requested/resolved model metadata; improve CLI configuration and documentation.

## 0.1.0

Initial release of Decision Bridge as `@fayegram-ai/decision-bridge`.

### SDK and providers

- Provider-neutral `createBridge` interface with explicit provider selection,
  immutable requests/results, typed questions, capability preflight, context
  preparation, bounded observations, and ordered batch evaluation.
- Native Jev, OpenAI Decisions, and Cloudflare Clef/Clef-flash/Clef-omni providers, alongside
  explicit custom decision and generative paths. General-purpose adapters are
  retained as maintained OpenAI-compatible, OpenRouter, and Anthropic presets in
  `custom/generative`; the root factory and exports are native-only.
- Required decision/generative provider classification, authoritative
  `providerKind` metadata, definition helpers, and generative provenance validation.
- Explicit CLI custom kinds with preset/module selection, initialization templates,
  editor JSON Schema, and structure-only module validation without execution.
- Common/native OpenAI and Cloudflare access, ordered embedded images, typed
  string/boolean choices, labelled score rubrics, and preserved native values.
- Clef-omni common/native WAV/MP3 audio and MP4/WebM video, grouped media ordering,
  bounded container/duration inspection, and audio/video result schema version 3.
  Omni defaults to a 36 MiB client request budget, configurable through 64 MiB;
  older Clef models retain 13 MiB. Effective request models select their own
  budgets without enlarging explicit smaller ceilings.
- Cloudflare REST and Workers AI binding transports, binding capacity rejection,
  optional AI Gateway controls on both transports, and provider-selected
  four-decimal probability allowance.
  Enabled Clef/Clef-flash/Clef-omni REST busy options fail local preflight with
  `UNSUPPORTED_CAPABILITY`, preventing predictably rejected inference requests; see the
  [Cloudflare compatibility notes](docs/guides/CLOUDFLARE_DECISIONS.md#capacity-rejection-and-ai-gateway).
- Shared Cloudflare Gateway validation enforces 64-character names, cache TTL
  from 60 seconds through 30 days, and at most five metadata entries without
  caller-supplied `cf.*` keys. Invalid settings fail before dispatch; metadata
  is never silently truncated or stripped.
- Choice policies accept explicit provider probability precision; OpenAI Decisions
  preflight enforces its documented 2–255 choice-option range.
- Explicit native/elicited probability provenance and reported token accounting;
  missing common usage remains null and generative confidence is not fabricated.
- Generative presets reserve tool/function controls, including legacy `functions`
  and `function_call`, with matching CLI editor and runtime validation.
- Invalid async capability hooks raise configuration errors without leaving
  rejected promises unobserved or dispatching inference.
- Custom decision provenance labels are validated as nonempty strings, while
  preserving service-specific labels and provider defaults.
- Exported generative prompt and normalization helpers validate their complete
  request profile, rejecting unsupported input instead of discarding it.
- Bounded requests/responses, cancellation, end-to-end deadlines, conservative
  retries, strict response validation, and safe structured DecisionError details.
- Response-body deadlines also cover continuously ready streams; fragmented
  responses use bounded byte storage. Model-list snapshots reject accessors
  before reading their values.
- Choice policies reject sparse abstention arrays and accessor entries before
  applying thresholds or abstention rules.

### CLI and distribution

- `decision-bridge`, `decision`, and `faye-decision` commands for initialization, evaluation,
  offline validation, generative schemas, supported model listing, and ordered
  JSONL batches with common/native decision dispatch.
- CLI settings retain flags, environment, explicit JSON config, and default
  precedence, including custom module request models and resolved module identity.
  Its built-in provider default is Jev.
- JSONL record limits remain consistent when CRLF delimiters arrive in separate
  chunks, without expanding the per-record or total input ceilings.
- Cloudflare CLI reads within 64 MiB, then uses model-specific SDK preflight for
  embedded media, per-request overrides, and mixed-model batches. The JSONL total
  cap remains 64 MiB and the configuration schema remains version 1.
- ESM source, browser-safe SDK imports, TypeScript declarations, Node.js 22.16+,
  MIT licensing, and zero runtime dependencies.
- Consumer/provider guides, examples, cross-platform CI, functional/type checks,
  and verification by offline installation of the exact npm tarball.
