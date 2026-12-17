# Decision Bridge

[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Zero runtime dependencies](https://img.shields.io/badge/runtime%20dependencies-0-brightgreen)](package.json)

A JavaScript SDK for asking models structured questions in your application. Pass the
information to assess in `state`, as text or JSON, and define one or more `questions`.
The SDK returns validated choices, probabilities for yes/no (`noul`) questions, or
scores based on your rubric. Depending on the provider, you can also send media in a
specific order or include conversation history. An optional Node command runner lets you
evaluate request files. For example, pass a failed test log to classify the failure and
estimate whether a missing dependency caused it. Your application decides what to do
with the result.

Try the [Decision Playground](https://decision-pg.fayegram.com/).

The main SDK supports Jev through TypeSafe, OpenAI Decisions, Cloudflare Clef, OpenRouter native Decisions and Gemini Decisions. These
services provide native decision APIs. Use `custom/decision` to integrate another
decision service, or `custom/generative` to ask a general-purpose model for structured
decisions. The generative entry point includes OpenAI-compatible, OpenRouter, and
Anthropic presets. The bridge gives your application a shared request and result format;
each provider translates that format for its service.

[OpenAI Decisions](docs/guides/OPENAI_DECISIONS.md) also supports ordered text/image/JSON
input, question-specific content, typed string/boolean choices, labelled scores,
conversation/tool history, remote images, prompt caching, and dedicated native access.
[Cloudflare Decisions](docs/guides/CLOUDFLARE_DECISIONS.md) supports Clef 2,
Clef, Clef-flash and Clef-omni through REST or a Workers AI binding, with optional
AI Gateway routing. All four accept embedded images. Omni also accepts embedded
WAV/MP3 audio and MP4/WebM video, ordered images → audio → videos → text.
The shared API checks the provider's declared capabilities before dispatch.
OpenRouter determines upstream model support when it receives the request.
A refusal fails the common evaluation. Native [OpenRouter unified calls](docs/guides/OPENROUTER_NATIVE.md#unified-questions)
can return refusals for individual questions.

**Node.js 22.16+ or modern browsers (SDK) · ESM · zero runtime dependencies**

For feature requirements and version history, see
[version availability](docs/README.md#version-availability) and the
[changelog](CHANGELOG.md). Start with the
[installation options](docs/guides/GETTING_STARTED.md#install-into-your-application).

The npm package is
[@fayegram-ai/decision-bridge](https://www.npmjs.com/package/@fayegram-ai/decision-bridge).
Source and issue reports are maintained at
[Fayegram-AI/decision-bridge](https://github.com/Fayegram-AI/decision-bridge).
Report security issues privately as described in [SECURITY.md](SECURITY.md).

This is an independent project. Generative presets label their probabilities as
`elicited`: estimates produced in response to a prompt. Models can differ in accuracy
and in how closely their probabilities match observed outcomes.

## Model selectors

Choose a provider to use its default, or select a recognized native model by ID.
With an unbound provider, each request can choose a different supported model.
A model set on a provider, profile or route pins that selection. A conflicting
request fails before dispatch. See [switching models](docs/guides/SWITCHING_MODELS.md)
for fallback settings and migration from 0.1.10.

| Decision provider | Model selectors | Provider default |
| --- | --- | --- |
| OpenRouter native (`openrouter-decisions`) | [Upstream model ID](docs/guides/OPENROUTER_NATIVE.md) with an explicit provider | No default |
| Gemini Decisions (`gemini-decisions`) | `gemini-decision-1`, `gemini-decision-2` | `gemini-decision-2` |
| Jev through TypeSafe (`jev`) | `jev-latest`, `jev-preview`, available versioned IDs such as `jev-1.16.0` | `jev-latest` |
| OpenAI Decisions (`openai-decisions`) | `default`, `luna`, `gpt-6-luna` | `default` |
| Cloudflare (`cloudflare-decisions`) | `clef-2`, `@cf/cloudflare/clef-2` | `clef-2` |
| Cloudflare (`cloudflare-decisions`) | `clef`, `@cf/cloudflare/clef` | — |
| Cloudflare (`cloudflare-decisions`) | `clef-flash`, `@cf/cloudflare/clef-flash` | — |
| Cloudflare (`cloudflare-decisions`) | `clef-omni`, `@cf/cloudflare/clef-omni` | — |

`jev-latest` follows TypeSafe's stable alias. For a specific generation, pin an available version such as `jev-1.16.0`.
Use `bridge.listModels()` or the CLI `models` command to inspect your account catalog.
Check inference access separately.
For OpenAI Decisions, `default` selects the provider default and `luna` selects
the supported Luna-family model. Decision Bridge resolves selectors to supported
upstream model IDs before calling the service. Mappings are fixed by the installed
Decision Bridge release. Explicit supported model IDs can also be selected; see
the [OpenAI model selection guide](docs/guides/OPENAI_DECISIONS.md#model-selection)
for details. Results retain the selected value in `meta.requestedModel`,
the outgoing ID in `meta.resolvedModel`, and the service-reported model in `model`.
Cloudflare accepts all four decision models above in short or full form.
Model discovery is unsupported for OpenAI Decisions, Cloudflare Clef, and
OpenRouter with `api: 'systemone'`.

Additional decision protocols use [custom decision providers](docs/guides/CUSTOM_DECISION.md).
General-purpose models use the separate [custom generative](docs/guides/CUSTOM_GENERATIVE.md)
entry point, with `openai-compatible`, `openrouter`, or `anthropic` presets, or
an explicit provider module. Those presets require a model ID supported by your
configured service and have no intrinsic default or fixed model catalog.
Supply the ID on the request, bind it on the preset or configure a
[model fallback](docs/reference/CONFIGURATION.md#model-selection).

Cloudflare Clairic and Clairic Flash use the dedicated [extraction API](docs/guides/EXTRACTION.md).
Use `clairic` (default) or `clairic-flash`. Their full aliases are
`@cf/cloudflare/clairic` and `@cf/cloudflare/clairic-flash`.
The API accepts text, embedded images and PDFs, and returns
typed values, estimates and forecasts through REST or Workers bindings.
[OpenRouter native Extractions](docs/guides/OPENROUTER_NATIVE.md#extractions) uses
explicit model IDs with common images or native image/PDF assets.
[Live Decisions](docs/guides/LIVE_DECISIONS.md) attaches to an application-owned
GPT-Live connection for delegation, transcript triggers and Decision events.
These operations have dedicated `/extraction` and `/live` package exports.

The [routing API](docs/guides/ROUTING.md) lets you choose a target directly or
have auto mode choose from the targets you've enabled. Auto mode can follow your
rules, use a decision model, or ask for clarification when the choice is unclear.
**Auto mode is experimental.**

Each service controls its quotas and which requests it accepts. The SDK checks request
structure and the resource limits you configure, and reports structured errors when a
check or service call fails.

## Choose a provider

All native providers support shared state and the common `choice`, `noul`, and
`score` questions. Additional input and question forms depend on the provider:

| Provider | Additional supported features | Guide |
| --- | --- | --- |
| Gemini Decisions | Native/common text, images, audio, video and PDFs, image/video resolution and PDF page controls, remote media, typed choices and labelled scores | [Gemini Decisions](docs/guides/GEMINI_DECISIONS.md) |
| Jev | Native decisions, opt-in images, boxes, and long context through TypeSafe | [Jev guide](docs/guides/JEV.md) |
| OpenAI Decisions | Ordered text/image/JSON input, question content, conversation/tool history, remote images, prompt caching, typed choices, labelled scores, safety identifiers, native access | [OpenAI Decisions](docs/guides/OPENAI_DECISIONS.md) |
| Cloudflare Clef 2 / Clef / Clef-flash | Embedded images before text, typed choices, labelled scores, native access, Workers AI binding, optional Gateway | [Cloudflare decisions](docs/guides/CLOUDFLARE_DECISIONS.md) |
| Cloudflare Clef-omni | The same decision and transport features, plus embedded audio/video | [Omni media and limits](docs/guides/CLOUDFLARE_DECISIONS.md#omni-audio-and-video) |
| OpenRouter native | Decisions v1, unified questions, ordered media, catalog discovery and upstream routing preferences | [OpenRouter native](docs/guides/OPENROUTER_NATIVE.md) |
| Custom decision service | Explicit decision provider contract | [Custom decision providers](docs/guides/CUSTOM_DECISION.md) |
| Custom generative presets / modules | General-purpose output mapped into decisions; explicit opt-in | [Custom generative providers](docs/guides/CUSTOM_GENERATIVE.md) |

For Cloudflare REST, provide an account ID and API token. Workers binding and Gateway
are optional paths with their own configured resources. Enabled `rejectIfBusy` currently
requires the binding path for all four Clef models. Enabling it for REST fails local
preflight with `UNSUPPORTED_CAPABILITY`; see the
[service compatibility note](docs/guides/CLOUDFLARE_DECISIONS.md#capacity-rejection-and-ai-gateway).
Use [provider capabilities](docs/reference/PROVIDERS.md#common-request-capabilities) and
`bridge.validate()` to check a request before sending it. These local checks verify
supported features; account access and model quality need separate checks.

## Use in your application

For this server-side example, use Node.js **22.16 or newer**. Install the package
in your application's directory:

```bash
npm install @fayegram-ai/decision-bridge
```

The npm command installs the latest version published to the registry. See
[installation options](docs/guides/GETTING_STARTED.md#install-into-your-application)
to pin a published version or install a package archive. The installed SDK runs without a
compilation step.

Create `.env` in your application's directory and set your TypeSafe API key:

```dotenv
TYPESAFE_API_KEY=your_real_key_here
```

Built-in providers also accept the `DECISION_BRIDGE_` prefix, such as
`DECISION_BRIDGE_TYPESAFE_API_KEY`. The prefixed name takes precedence when both
are defined. See [credential lookup](docs/reference/CONFIGURATION.md#recognized-environment-variables).

Add `.env` to your application's `.gitignore`. The SDK reads the process
environment; the Node command below explicitly loads this file before startup.

Save this complete example as `app.mjs` beside `.env`. The `.mjs` extension enables
ESM imports without changing your application's `package.json`:

```javascript
import { createBridge, choice, noul, publicError } from '@fayegram-ai/decision-bridge';

try {
    const bridge = createBridge({ jev: {} }); // TYPESAFE_API_KEY; model defaults to jev-latest.
    const result = await bridge.evaluate({
        state: { log: "ModuleNotFoundError: No module named 'pytest'" },
        questions: {
            category: choice('Classify the failure using only the evidence.', {
                dependency: 'A required package or module is unavailable.',
                network: 'A network operation failed.',
                unknown: 'The evidence is insufficient.',
            }),
            missing_package: noul('Does the error indicate a missing package?'),
        },
    });
    console.log(result.answers.category.choice);
    console.log(result.answers.missing_package.noul);
    console.log(result.meta.probabilitySource);
} catch (error) {
    console.error(publicError(error));
    process.exitCode = 1;
}
```

```bash
node --env-file=.env app.mjs
```

This makes one real Jev evaluation and may incur charges. The first output is one
of your category labels. The second is a probability between 0 and 1; `noul` does
not turn it into a boolean. For Jev, `probabilitySource` is `native`. Answers depend
on the model; the example does not assume a particular prediction.

Edit `state` and the question definitions for each call. No saved prompt
registration is required. `publicError()` exposes a stable error code and safe
message, with HTTP diagnostics when available; see [errors](docs/reference/ERRORS.md).

The example explicitly selects Jev using the `jev` shortcut. For a native provider,
construct it with `createProvider({ type: 'YOUR_PROVIDER', ...options })` or a
built-in provider class, then pass it to `createBridge({ provider })`.
`createBridge()` and `createBridge({})` reject missing provider selection.

Continue with [getting started](docs/guides/GETTING_STARTED.md) for TypeScript,
CommonJS, and optional command-runner usage, or the [SDK reference](docs/reference/SDK.md)
for the complete request and result contracts.

## Browser use

The same SDK import works in modern browser applications. Supply credentials
explicitly; browsers do not have Node's process environment. Direct requests work
only when the provider permits your web origin through CORS, including the
authorization and content-type headers. The default Jev endpoint needs TypeSafe
to allow the app's origin before a browser can call it. A browser-visible API key
is accessible to users of that app, so use only credentials intended for client
exposure. See [browser integration](docs/guides/BROWSER.md) for the boundary and
an example. The optional command runner remains Node-only.

## Change the backend, not the request

[Switching models](docs/guides/SWITCHING_MODELS.md) provides a complete SDK example
for changing native providers. To elicit decisions from a locally served general-purpose
model, explicitly opt into the maintained custom generative preset:

```javascript
import { createBridge } from '@fayegram-ai/decision-bridge';
import { OpenAICompatibleProvider } from '@fayegram-ai/decision-bridge/custom/generative';

const provider = new OpenAICompatibleProvider({
    baseURL: 'http://127.0.0.1:8000/v1',
    apiKey: null,                       // Explicitly allowed only for loopback.
    model: process.env.LOCAL_MODEL,     // Your locally served model ID.
    responseFormat: 'json_schema',      // Must be supported by that endpoint.
    tokenParameter: 'max_tokens',
});
const bridge = createBridge({ provider });
// await bridge.evaluate(theSameRequest);
```

The `custom/generative` entry point also exports the other presets. For OpenRouter, use `new OpenRouterProvider({ model: 'your-provider/your-model' })`
with `OPENROUTER_API_KEY`. For Anthropic, use
`new AnthropicProvider({ model: 'your-account-model-id' })` with
`ANTHROPIC_API_KEY`. Choose a model available to your account.
Anthropic offers `tool` and `json_schema` output with explicit API-version
selection and model-aware output defaults. The model must support an explicit mode; see
[Anthropic output settings](docs/guides/CUSTOM_GENERATIVE.md#anthropic).
The Anthropic preset also supports workspace headers and explicit
[cumulative threads](docs/guides/ANTHROPIC_THREADS.md) for evaluating accepted
states together against fixed questions.

For OpenAI-compatible and OpenRouter endpoints that support only JSON-object or
text output, select `responseFormat: 'json_object'` or `'text'` explicitly. The
client still validates every answer. It never silently downgrades formats,
repairs JSON, or changes models.

## Optional command runner

The installed package includes `decision-bridge` for working with request files.
The `decision` and `faye-decision` aliases run the same CLI with the same options.
Run it through npm from your application directory:

```bash
npm exec -- decision-bridge init ./my-decisions
npm exec -- decision-bridge validate ./my-decisions/request.json
```

These two commands are offline. To evaluate with a real account, copy the generated
`.env.example` to `.env` inside `my-decisions`, set the key, then run:

```bash
npm exec -- decision-bridge evaluate ./my-decisions/request.json --config ./my-decisions/decision.config.json --env-file ./my-decisions/.env
```

The runner uses explicit environment/configuration paths. See the
[command reference](docs/reference/CLI.md) for flags, streams, and exit codes.
Without a selected provider or model, the CLI defaults to Jev when fallback is enabled.

## What this repository produces

| Component | What you get |
| --- | --- |
| JavaScript SDK | Import `@fayegram-ai/decision-bridge` in your application; TypeScript declarations are included |
| Optional command runner | `decision-bridge`, `decision`, and `faye-decision`, all backed by `bin/decision.mjs` |
| npm package | Install from the npm registry or a `.tgz` package archive |

For running the source examples, see [source setup](docs/guides/GETTING_STARTED.md#run-from-a-source-checkout).
See [platform setup](docs/guides/PLATFORMS.md) for Windows/macOS/Linux details.

## What is included

The source checkout includes these runtime features and development tools. The npm
tarball contains the SDK, Node command, small examples, and maintained docs; it excludes the
test suite and development scripts.

| Area | Implementation |
| --- | --- |
| Decision requests | Define [questions](docs/reference/SDK.md#question-builders) in code; send state, ordered input or conversation to a provider that supports it; receive typed answers and immutable results |
| Native providers | [Jev, OpenAI Decisions, Cloudflare Clef, OpenRouter Decisions, and Gemini Decisions](docs/reference/PROVIDERS.md#native-decision-providers) |
| Custom providers | Separate decision and generative contracts; opt-in Chat Completions, OpenRouter, and Anthropic presets |
| SDK | Provider factory, [capability preflight](docs/reference/SDK.md#bridgegetcapabilitiesmodel-and-bridgevalidaterequest), [cancellation](docs/reference/SDK.md#cancellation-and-deadlines), and [ordered batch evaluation](docs/reference/SDK.md#sdk-batch-evaluation) |
| Dedicated operations | [Cloudflare extraction](docs/guides/EXTRACTION.md), [OpenRouter Extractions](docs/guides/OPENROUTER_NATIVE.md#extractions), and [Live Decisions](docs/guides/LIVE_DECISIONS.md), with separate exports and native results |
| Routing | Choose configured targets directly or use [experimental auto mode](docs/guides/ROUTING.md) with rules, a decision model, or clarification |
| Application extensions | [State/input/conversation preparation and result observation](docs/guides/CUSTOMIZATION.md), plus [choice thresholds and abstention policies](docs/guides/CUSTOMIZATION.md#application-policy-is-a-separate-stage) |
| Node command | [Decision/extraction commands and offline Live validation/replay](docs/reference/CLI.md#commands), with [explicit JSON profiles](docs/reference/CONFIGURATION.md) |
| Reliability | [Transport byte limits and fetch injection](docs/reference/SDK.md#provider-transport-options), deadlines, [limited retries and safe errors](docs/reference/ERRORS.md), [response validation and projection](docs/reference/SDK.md#returned-data), atomic output |
| Development | [Contributor guides](docs/development/README.md) for architecture, testing, and releases |

## Result semantics

`result` contains `answers`, `model`, `usage`, and `meta`. Native provider confidence is
preserved. `bridge.providerKind` and `result.meta.providerKind` distinguish
`'decision'` from `'generative'`; the bridge takes this classification from the
provider contract. Generative results omit confidence; unreported token counts
are `null`. Their choices and scores are derived from the returned
probability distributions. See [SDK reference](docs/reference/SDK.md) and
[provider compatibility](docs/reference/PROVIDERS.md).

Your application decides what to do with a result, checks permissions, and executes any
action. The library connects it to model services; it does not run an agent loop or
train models, and a valid result is not a guarantee of correctness.

## Documentation

Start with the [documentation index](docs/README.md), including:

- [Getting started](docs/guides/GETTING_STARTED.md), [customization](docs/guides/CUSTOMIZATION.md), and [custom providers](docs/guides/CUSTOM_PROVIDERS.md), including [generative presets](docs/guides/CUSTOM_GENERATIVE.md).
- [SDK](docs/reference/SDK.md), [configuration](docs/reference/CONFIGURATION.md), [errors](docs/reference/ERRORS.md), and the optional [command runner](docs/reference/CLI.md).
- [Contributor documentation](docs/development/README.md) and [security](SECURITY.md).

## Project origins

Decision Bridge builds on the original
[Jev Adapter repository](https://github.com/Fayegram-AI/jev-adapter).
It carries forward the structured-decision SDK and CLI, with Jev supported
alongside the other providers.

## Contributing and verification

Start with [CONTRIBUTING.md](CONTRIBUTING.md). User guides and API references live
under `docs/guides/` and `docs/reference/`; maintained contributor documentation
lives under `docs/development/`. See the [repository layout](docs/development/REPOSITORY_LAYOUT.md)
for the source and package contents.

From a source checkout, run `npm run verify` for code, type and package checks.
The [testing guide](docs/development/TESTING.md) explains coverage requirements
and optional provider integration checks. To check the installed SDK and CLI,
follow [Build and verify a package](docs/development/RELEASING.md).
See the [changelog](CHANGELOG.md) for changes by version.

## License

This project is licensed under the [MIT License](LICENSE).
