# Documentation

Start with [using the SDK in your application](../README.md#use-in-your-application)
for installation and a complete first call. Browse usage guides, API references,
and contributor documentation below. The
[getting started guide](guides/GETTING_STARTED.md#install-into-your-application)
covers npm installation, version pinning, and package archives.
The hosted playground is [Decision Playground](https://decision-pg.fayegram.com/).
See [model selectors and provider defaults](../README.md#model-selectors) for
built-in decision models and the separate custom generative presets.

Decision Bridge is a JavaScript SDK with an optional command runner. Choose a provider,
define your `questions`, and send the information to assess in exactly one of `state`,
ordered `input` or `conversation`. The provider must support the input form you choose.
The SDK validates the returned decisions. Extraction and Live have separate APIs and
request formats. For provider-specific input forms, consult the
[capability comparison](reference/PROVIDERS.md#common-request-capabilities). The common
bridge API and dedicated native APIs have separate request shapes; the Jev, OpenAI,
Cloudflare, OpenRouter and Gemini guides cover both.

## Version availability

These guides cover Decision Bridge **0.1.11**. For earlier versions, see the
[0.1.10 documentation](https://github.com/Fayegram-AI/decision-bridge/tree/decision-bridge-v0.1.10/docs),
[0.1.9 documentation](https://github.com/Fayegram-AI/decision-bridge/tree/decision-bridge-v0.1.9/docs),
[0.1.8 documentation](https://github.com/Fayegram-AI/decision-bridge/tree/decision-bridge-v0.1.8/docs),
[0.1.7 documentation](https://github.com/Fayegram-AI/decision-bridge/tree/decision-bridge-v0.1.7/docs),
[0.1.6 documentation](https://github.com/Fayegram-AI/decision-bridge/tree/decision-bridge-v0.1.6/docs),
[0.1.5 documentation](https://github.com/Fayegram-AI/decision-bridge/tree/decision-bridge-v0.1.5/docs),
[0.1.4 documentation](https://github.com/Fayegram-AI/decision-bridge/tree/decision-bridge-v0.1.4/docs),
[0.1.3 documentation](https://github.com/Fayegram-AI/decision-bridge/tree/decision-bridge-v0.1.3/docs)
and [0.1.2 documentation](https://github.com/Fayegram-AI/decision-bridge/tree/decision-bridge-v0.1.2/docs).

| Feature | First supported version |
| --- | --- |
| Native provider inference from a model ID, model binding checks, optional model fallback and CLI `route.model` | 0.1.11 |
| Gemini Decision 2, PDF rendering controls (common result schema 9), Clef 2 and expanded Clairic attachments | 0.1.11 |
| Native OpenRouter Decisions v1 and unified questions | 0.1.11 |
| Native OpenRouter catalog-aware automatic routing, extraction model listing and model-independent explicit requests | 0.1.10 |
| Structured Clairic fields, source-only extraction and explicit image rotation | 0.1.10 |
| Clairic Flash, inline PDFs for Cloudflare extraction, and nullable Cloudflare extraction spans | 0.1.9 |
| Prefixed and unprefixed provider credentials with shared SDK/CLI/routing precedence | 0.1.8 |
| Additive response properties in native decisions, generated answers and Live acknowledgements; stable common result projection | 0.1.8 |
| Model-aware Anthropic output defaults; expanded OpenRouter media/document profiles, extraction fields/assets and endpoint-filtered discovery | 0.1.8 |
| Native Gemini Decisions, common image/video resolution, larger opt-in Gemini budgets; common PDF and remote audio/video inputs; explicit remote-image MIME metadata | 0.1.7 |
| Jev boxes through stable `jev-latest`; native OpenRouter Decisions and Extractions | 0.1.6 |
| Anthropic workspace headers, larger request budgets and cumulative threads | 0.1.6 |
| Live startup snapshots, sparse delegation updates, acknowledgement delay, and expanded message/tool items | 0.1.6 |
| Anthropic JSON-schema output and explicit API-version selection | 0.1.5 |
| OpenAI JSON content, question content and companion builders; Live JSON/hosted-image items | 0.1.5 |
| Configurable decision/extraction routing, SDK route models and CLI routing registries (experimental auto mode) | 0.1.4 |
| OpenAI conversation/tool history, remote images and prompt caching; Clairic extraction; Live Decisions | 0.1.3 |
| Experimental Jev images, boxes and long context | 0.1.2 |
| OpenAI `default`/`luna` model selectors | 0.1.1 |

See [installation](guides/GETTING_STARTED.md#install-into-your-application) for setup
and the [changelog](../CHANGELOG.md) for version history.

## Use the bridge

| Guide | Purpose |
| --- | --- |
| [Getting started](guides/GETTING_STARTED.md) | Package installation, credentials, JavaScript/TypeScript integration, and first evaluation |
| [Browser integration](guides/BROWSER.md) | Direct browser use, CORS requirements, and credential exposure |
| [Platforms](guides/PLATFORMS.md) | Windows, macOS, and Linux setup |
| [Switching models](guides/SWITCHING_MODELS.md) | Backend and model selection |
| [Configurable routing](guides/ROUTING.md) | Automatic or direct routes, eligibility, rules, selectors, clarification, recovery and registry configuration |
| [OpenRouter native](guides/OPENROUTER_NATIVE.md) | Native model IDs, Decisions/Extractions, media, metadata and routing |
| [Gemini Decisions](guides/GEMINI_DECISIONS.md) | Native/common decisions, credentials, multimodal inputs, PDFs, metadata and routing |
| [Anthropic threads](guides/ANTHROPIC_THREADS.md) | Explicit cumulative evaluations, bounded history and recovery |
| [Jev](guides/JEV.md) | Common/native images, boxes, experimental long context, model selection, and CLI opt-ins |
| [OpenAI Decisions](guides/OPENAI_DECISIONS.md) | Model selectors, common/native access, JSON/question content, conversation/tool history, cache controls, and typed values |
| [Cloudflare Clef / Clef-flash / Clef-omni](guides/CLOUDFLARE_DECISIONS.md) | Common/native decisions, embedded images and Omni audio/video, REST and Workers AI binding, busy-mode compatibility, and optional Gateway |
| [Cloudflare extraction](guides/EXTRACTION.md) | Clairic and Clairic Flash, 13 field types, embedded media, REST, Workers AI bindings and CLI |
| [Live Decisions](guides/LIVE_DECISIONS.md) | Existing-connection controller, JSON/hosted-image content, acknowledgements, correlation, and offline replay |
| [Customization](guides/CUSTOMIZATION.md) | Questions, templates, extensions, and policies |
| [Custom providers](guides/CUSTOM_PROVIDERS.md) | Common classified contract and explicit CLI module loading |
| [Custom decision](guides/CUSTOM_DECISION.md) | Extend a native decision model protocol |
| [Custom generative](guides/CUSTOM_GENERATIVE.md) | Opt-in presets and strategy helpers, including Anthropic JSON output and API-version settings |
| [Troubleshooting](guides/TROUBLESHOOTING.md) | Configuration, network, model, and output errors |

## Reference

| Document | Purpose |
| --- | --- |
| [SDK](reference/SDK.md) | Questions/results, exports and types, transport options, validation, cancellation, batching, extensions, and routers |
| [Command runner](reference/CLI.md) | Optional commands, routing inspection, flags, streams, and exit codes |
| [Configuration](reference/CONFIGURATION.md) | Single-provider profiles, routing registries, precedence, and credentials |
| [Providers](reference/PROVIDERS.md) | Protocols and probability provenance |
| [Errors](reference/ERRORS.md) | Error codes and retry behavior |
| [Sources](reference/SOURCES.md) | Primary protocol documentation |

## Contribute

Read [CONTRIBUTING.md](../CONTRIBUTING.md), then the
[contributor documentation](development/README.md) for architecture, design
choices, testing, and packaging. The
[repository layout](development/REPOSITORY_LAYOUT.md) explains source and package
contents.

The [security policy](../SECURITY.md) and [changelog](../CHANGELOG.md) cover
operational boundaries and public compatibility history.
