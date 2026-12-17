# Decision Bridge

[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Zero runtime dependencies](https://img.shields.io/badge/runtime%20dependencies-0-brightgreen)](package.json)

Decision Bridge is a JavaScript SDK for asking models structured questions.
Give it text, JSON or supported media and get back a choice, a probability or
a score. For example, you can classify a build failure and estimate whether a
missing dependency caused it in a single request.

Use the same question format across Jev, Gemini Decisions, OpenAI Decisions,
Cloudflare Clef and OpenRouter Decisions. The SDK validates each answer against
your questions. Your application decides when to act on the result.

**Node.js 22.16+ · Modern browsers · ESM · TypeScript declarations included**

[View on npm](https://www.npmjs.com/package/@fayegram-ai/decision-bridge) ·
[Try the playground](https://decision-pg.fayegram.com/) ·
[Browse the documentation](docs/README.md) ·
[Upgrade from 0.1.10](docs/guides/SWITCHING_MODELS.md#upgrade-from-0110)

## Use in your application

```bash
npm install @fayegram-ai/decision-bridge
```

This Node.js example uses [Jev](docs/guides/JEV.md). Add `.env` to your
application's `.gitignore`, then put your TypeSafe API key in `.env`.

```dotenv
TYPESAFE_API_KEY=replace_with_your_key
```

Save the following as `app.mjs` in the same directory.

```javascript
import { createBridge, choice, noul, publicError } from '@fayegram-ai/decision-bridge';

try {
    const bridge = createBridge({ jev: {} });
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

Run the example with Node.js. It loads the key from `.env` and sends one
request to Jev, which may incur a charge.

```bash
node --env-file=.env app.mjs
```

The first line is one of the labels you defined (`dependency`, `network` or
`unknown`). The second is the probability of a yes answer, from 0 to 1.
The third identifies the source of the probabilities. Jev returns `native`.

See [Getting started](docs/guides/GETTING_STARTED.md) for TypeScript, CommonJS
and installation options. Each provider has its own
[credential settings](docs/reference/CONFIGURATION.md#recognized-environment-variables).

## Model selectors

To use a specific native model, pass a recognized ID to `createBridge`, for
example `createBridge({ model: 'jev-1.16.0' })`. To choose a model per request
or batch row, create a provider without setting `model`.

| Native decision provider | Accepted model IDs and aliases | Default |
| --- | --- | --- |
| [Jev](docs/guides/JEV.md) (`jev`) | `jev-latest`, `jev-preview`, available versions such as `jev-1.16.0` | `jev-latest` |
| [Gemini Decisions](docs/guides/GEMINI_DECISIONS.md) (`gemini-decisions`) | `gemini-decision-1`, `gemini-decision-2` | `gemini-decision-2` |
| [OpenAI Decisions](docs/guides/OPENAI_DECISIONS.md#model-selection) (`openai-decisions`) | `default`, `luna`, `gpt-6-luna` | `default` |
| [Cloudflare Clef](docs/guides/CLOUDFLARE_DECISIONS.md) (`cloudflare-decisions`) | `clef-2`, `clef`, `clef-flash`, `clef-omni` | `clef-2` |
| [OpenRouter Decisions](docs/guides/OPENROUTER_NATIVE.md) (`openrouter-decisions`) | Specify the provider and an upstream model ID | None |

Jev's `jev-latest` follows TypeSafe's stable alias. All three OpenAI selectors
resolve to `gpt-6-luna` in this version. Cloudflare also accepts
`@cf/cloudflare/clef-2`, `@cf/cloudflare/clef`, `@cf/cloudflare/clef-flash`
and `@cf/cloudflare/clef-omni`.

Use [`bridge.listModels()`](docs/reference/SDK.md#bridgelistmodelsoptions) to
inspect your account's catalog where supported. OpenAI Decisions, Cloudflare
Clef and OpenRouter System One do not support model listing.

### Use two models with one provider

With `GEMINI_API_KEY` set, this example checks the same request against both
Gemini generations locally. `validate()` makes no inference calls.

```javascript
import { createBridge, createProvider, noul } from '@fayegram-ai/decision-bridge';

const provider = createProvider({ type: 'gemini-decisions' });
const bridge = createBridge({ provider });
const request = {
    state: 'The build stopped because pytest was missing.',
    questions: { failed: noul('Did the build fail?') },
};

for (const model of ['gemini-decision-1', 'gemini-decision-2']) {
    const checked = bridge.validate({ ...request, model });
    console.log(checked.model);
}
```

To send the requests, call `await bridge.evaluate({ ...request, model })`
inside the loop. Your account must have access to each model you call.

A model saved on a provider, profile or route pins the selection. Conflicting
selections fail before dispatch. When the model is omitted, the provider's
default takes precedence over an optional `fallbackModel`. A fallback fills
in a missing selection. It never replaces an invalid ID.

See [Switching models](docs/guides/SWITCHING_MODELS.md) for migration examples
and [Configuration](docs/reference/CONFIGURATION.md#model-selection) for
CLI flags, environment variables and fallback settings.

## Choose a provider

All native decision providers support shared `state` and the `choice`, `noul`
and `score` question types. Choose a provider based on the other inputs and
features your application needs.

| If you need | Start with |
| --- | --- |
| Images, audio, video and PDFs with page selection | [Gemini Decisions](docs/guides/GEMINI_DECISIONS.md) |
| Image regions or long context with experimental opt-ins | [Jev](docs/guides/JEV.md) |
| Ordered text, images and JSON, conversation and tool history, or prompt caching | [OpenAI Decisions](docs/guides/OPENAI_DECISIONS.md) |
| Embedded images over REST or a Workers AI binding, with optional AI Gateway routing | [Cloudflare Clef](docs/guides/CLOUDFLARE_DECISIONS.md) |
| Embedded audio and video on Workers AI | [Clef Omni](docs/guides/CLOUDFLARE_DECISIONS.md#omni-audio-and-video) |
| Decisions and extraction questions in one native request | [OpenRouter Decisions v1](docs/guides/OPENROUTER_NATIVE.md#unified-questions) |

Check [provider capabilities](docs/reference/PROVIDERS.md#common-request-capabilities)
before switching. For example, Cloudflare's
[`rejectIfBusy` option](docs/guides/CLOUDFLARE_DECISIONS.md#capacity-rejection-and-ai-gateway)
requires a Workers AI binding.

Each service controls account access, quotas and model availability.
OpenRouter determines upstream model support when it receives a
request. A refusal fails a common evaluation. Native OpenRouter unified calls
can report refusals for individual questions.

### Custom providers and generative models

Use [`custom/decision`](docs/guides/CUSTOM_DECISION.md) to integrate another
decision service. For general-purpose models, [`custom/generative`](docs/guides/CUSTOM_GENERATIVE.md)
offers `openai-compatible`, `openrouter` and `anthropic` presets. Each preset
requires a model ID supported by the configured service and has no built-in
model default. The OpenRouter generative preset uses a separate API from
native OpenRouter Decisions.

## Result semantics

Read `result.answers` by question ID. Each answer contains the fields for
its question type. For example, `.choice` gives the selected label and `.noul`
gives a probability. You can set [thresholds for acting on a choice](docs/guides/CUSTOMIZATION.md#application-policy-is-a-separate-stage).

- `result.meta.probabilitySource` distinguishes native probabilities from
  `elicited` estimates produced by generative presets. Generative results omit
  confidence. Check how well probabilities match outcomes on your own data.
- In `result.meta`, `requestedModel` is the selected ID and `resolvedModel`
  is the ID sent to the provider. `reportedModel` records the service's
  response when it supplies a model ID. `modelOrigin` tells you how the SDK
  selected the model.
- `result.usage` includes token counts when available. See the
  [result reference](docs/reference/SDK.md#returned-data) and
  [error reference](docs/reference/ERRORS.md) for details.

## Extraction, routing and live decisions

- [Extraction](docs/guides/EXTRACTION.md) returns typed fields from documents
  and images through `@fayegram-ai/decision-bridge/extraction`. Cloudflare
  supports `clairic` (default) and `clairic-flash`, also available as
  `@cf/cloudflare/clairic` and `@cf/cloudflare/clairic-flash`.
  [OpenRouter Extractions](docs/guides/OPENROUTER_NATIVE.md#extractions)
  uses an explicit upstream model ID.
- [Routing](docs/guides/ROUTING.md) lets you name a target or choose among
  enabled targets using rules, a decision model or clarification.
  **Automatic routing is experimental.**
- [Live Decisions](docs/guides/LIVE_DECISIONS.md) uses your application's
  GPT-Live connection. Import the controller from `@fayegram-ai/decision-bridge/live`.

## Browser use

The SDK works in modern browsers. Keep private keys on a server. For direct
browser requests, use only credentials intended for client exposure and a
provider that permits requests from your origin through CORS. See
[browser integration](docs/guides/BROWSER.md).

## Optional command runner

The Node.js CLI includes `decision-bridge` and its aliases `decision` and
`faye-decision`. From a project with the package installed, create a sample
request and validate it offline.

```bash
npm exec -- decision-bridge init ./my-decisions --provider jev
npm exec -- decision-bridge validate ./my-decisions/request.json --config ./my-decisions/decision.config.json
```

To run the sample against Jev, copy `my-decisions/.env.example` to
`my-decisions/.env`, set your TypeSafe API key and keep the file out of
version control. The following command makes a live request and may incur a charge.

```bash
npm exec -- decision-bridge evaluate ./my-decisions/request.json --config ./my-decisions/decision.config.json --env-file ./my-decisions/.env
```

See the [CLI reference](docs/reference/CLI.md) for batch input, routing,
output formats and exit codes.

## Documentation

- [Documentation index](docs/README.md) and [changelog](CHANGELOG.md)
- [SDK reference](docs/reference/SDK.md), [batch evaluation](docs/reference/SDK.md#sdk-batch-evaluation) and [customization](docs/guides/CUSTOMIZATION.md)
- [Provider contracts](docs/reference/PROVIDERS.md) and [troubleshooting](docs/guides/TROUBLESHOOTING.md)

## Contributing and security

Decision Bridge is an independent open-source project. Read the
[contributing guide](CONTRIBUTING.md) to set up a development environment
or [open an issue](https://github.com/Fayegram-AI/decision-bridge/issues).
Report vulnerabilities privately through the [security policy](SECURITY.md).

## License

[MIT](LICENSE).
