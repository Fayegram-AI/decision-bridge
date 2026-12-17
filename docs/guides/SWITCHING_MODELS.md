# Switching models without rewriting the application

The bridge's request contains `questions`, exactly one of `state`, ordered `input`
or `conversation`, and optionally `model`. Ordered input, conversation/tool history,
remote images, cache controls and richer questions require provider capabilities.
The provider translates it into that service's wire protocol and validates the
response. Choose a native model or provider when constructing an SDK bridge.
See [model selectors and provider defaults](../../README.md#model-selectors).

## Upgrade from 0.1.10

- To keep the previous generation, pin `gemini-decision-1` or `clef`.
  A saved model remains a binding, including one written by an older
  initialization command. Without a pin, the new defaults are
  `gemini-decision-2` and `clef-2`.
- To vary the model per request, remove the provider or profile `model`.
  For a standalone custom module, also check `options.model`. A batch can
  then select a compatible model per row. If you pass `--model`, each
  explicit request model must resolve to the same ID.
- In routing configurations, move `config.model` or `config.options.model`
  to `route.model` and remove the nested declaration. Resolve conflicting
  values before loading the registry.
- For native OpenRouter on the official origin, use `protocol: 'alpha'`
  to retain the two alpha endpoints. Custom origins keep alpha by default.
- If a profile previously depended on `DECISION_MODEL` to change a provider's
  intrinsic default, set the model explicitly. Use `fallbackModel` for
  integrations without an intrinsic default. See the
  [selection order and permission settings](../reference/CONFIGURATION.md#model-selection).
- If a custom provider delegated to a native model under its native ID,
  give the custom provider its own ID and translate it inside the adapter.
  See the [Jev delegation example](CUSTOM_DECISION.md#sdk-definition).

## One provider with two models

```javascript
import { createBridge, createProvider, noul } from '@fayegram-ai/decision-bridge';

const provider = createProvider({ type: 'gemini-decisions' });
const bridge = createBridge({ provider });
const request = { state: 'Tests passed', questions: { ok: noul('Did the tests pass?') } };
for (const model of ['gemini-decision-1', 'gemini-decision-2']) {
    const result = await bridge.evaluate({ ...request, model });
    console.log(result.meta.requestedModel, result.meta.modelOrigin, result.answers.ok.noul);
}
```

For an application that always uses Decision 2, `createBridge({ model: 'gemini-decision-2' })`
infers Gemini and binds that selection. This shortcut uses the provider's
environment credentials. To supply credentials or transport options directly,
pass them to `createProvider({ model, apiKey, ...options })` and use the returned
provider with `createBridge({ provider })`.

## Native and custom selection

The main package supports native Jev, OpenAI Decisions, Cloudflare, OpenRouter Decisions and Gemini Decisions. The
request remains shared when switching providers, subject to capabilities.
General-purpose models use the explicit [custom generative](CUSTOM_GENERATIVE.md)
entry point. A new decision protocol uses [custom decision](CUSTOM_DECISION.md).
The example below demonstrates the opt-in generative path; native alternatives
follow it.

Cloudflare and OpenRouter [extraction](EXTRACTION.md#provider-neutral-extraction),
and [Live Decisions](LIVE_DECISIONS.md), use
dedicated APIs. They cannot replace a provider in an existing `createBridge` call.

## SDK: same request, different provider

Install the package as described in [getting started](GETTING_STARTED.md).
Create or update `.env` in your application directory with the selected backend's
key and an actual model ID available to your account. For OpenRouter:

```dotenv
OPENROUTER_API_KEY=replace_with_your_openrouter_key
DECISION_MODEL=VENDOR/MODEL_ID
```

Keep `.env` out of source control. `VENDOR/MODEL_ID` is a placeholder to replace.
Save this complete example as `use-model.mjs` beside `.env`:

```javascript
import { createBridge, choice, publicError } from '@fayegram-ai/decision-bridge';
import { createGenerativeProvider } from '@fayegram-ai/decision-bridge/custom/generative';

try {
    const provider = createGenerativeProvider({
        type: 'openrouter',
        model: process.env.DECISION_MODEL,
        responseFormat: 'json_schema',
    });
    const bridge = createBridge({ provider });
    const result = await bridge.evaluate({
        state: { message: 'I was charged twice for the same invoice.' },
        questions: {
            route: choice('Which team should inspect this message?', {
                billing: 'Invoices, charges, or payment problems.',
                technical: 'Software defects or connectivity problems.',
                unknown: 'The evidence does not establish a team.',
            }),
        },
    });
    console.log(JSON.stringify(result, null, 2));
} catch (error) {
    console.error(publicError(error));
    process.exitCode = 1;
}
```

Run it from your application directory:

```bash
node --env-file=.env use-model.mjs
```

This performs a real evaluation and may incur charges. The request is defined in
this script; it does not need files from the bridge's source checkout.

To use another backend, replace the provider configuration in the
example and provide that backend's credential in `.env`:

| Native SDK `createProvider` type | Credential variable | Model selection |
| --- | --- | --- |
| `jev` | `TYPESAFE_API_KEY` | Defaults to `jev-latest`; an explicit model overrides it |
| `openai-decisions` | `OPENAI_API_KEY` | Defaults to `default`; also accepts `luna` and explicit `gpt-6-luna` |
| `cloudflare-decisions` | `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` for REST | Defaults to `clef-2`. Also supports `clef`, `clef-flash` and `clef-omni`. |
| `gemini-decisions` | `GEMINI_API_KEY` | Defaults to `gemini-decision-2`. Also supports `gemini-decision-1`. |
| `openrouter-decisions` | `OPENROUTER_API_KEY` | Explicit native model ID; see [OpenRouter request format](OPENROUTER_NATIVE.md#common-media-and-capability-profiles) |

Custom generative presets use `createGenerativeProvider` instead. Their types are
`openai-compatible` (`OPENAI_API_KEY` at the default OpenAI origin), `openrouter`
(`OPENROUTER_API_KEY`), and `anthropic` (`ANTHROPIC_API_KEY`). Each requires a model
available to your account. Import the native `createProvider` from the root when
using the following native alternatives:

```javascript
createProvider({ type: 'jev', model: 'jev-latest' });
createProvider({ type: 'gemini-decisions', model: 'gemini-decision-2' });
createProvider({ type: 'openai-decisions', model: 'luna' });
createProvider({ type: 'cloudflare-decisions', model: 'clef-flash' });
createProvider({ type: 'openrouter-decisions', model: 'cloudflare/clef' });
createGenerativeProvider({ type: 'openai-compatible', model: process.env.DECISION_MODEL });
createGenerativeProvider({ type: 'anthropic', model: process.env.DECISION_MODEL });
```

Each line is an alternative configuration. Constructors validate credentials but
make no inference calls. `evaluate()` sends the request. Omit the request
model to use the provider's binding or intrinsic default. The SDK reads
the environment permission but never selects a model from `DECISION_MODEL`.
The example passes that ID explicitly. The SDK factory property is **`type`** and
a command-runner JSON profile uses **`provider`**.

OpenAI's `default` selector chooses the provider default and `luna` chooses the
supported Luna-family model. Both currently resolve to upstream `gpt-6-luna`
through Decision Bridge. Use `model: 'gpt-6-luna'` to select that explicit upstream
ID. Mappings are fixed by the installed package release; results expose the
selection in `meta.requestedModel` and outgoing ID in `meta.resolvedModel`.

For Jev, OpenRouter Decisions with `api: 'decisions'`, Gemini Decisions and
the generative providers, list models with `await bridge.listModels()`.
OpenRouter filters its catalog to Decisions output. Gemini reads both model resources.
OpenAI Decisions and Cloudflare Clef do not implement model discovery and return
`UNSUPPORTED_OPERATION`. OpenRouter with `api: 'systemone'` returns the same
error for listing. Supply a model ID for System One inference.
A catalog entry does not prove support for a particular response format. Check
that the selected serving endpoint supports the configured output mode. Anthropic
model listing preserves first-page pagination metadata; this client does not
fetch all pages automatically.

## Local or other compatible services

For a loopback server using Chat Completions, replace the provider configuration
in the complete example with:

```javascript
const provider = createGenerativeProvider({
    type: 'openai-compatible',
    baseURL: 'http://127.0.0.1:8000/v1',
    apiKey: null,
    model: process.env.LOCAL_MODEL,
    responseFormat: 'json_schema',
    tokenParameter: 'max_tokens',
});
```

Set `LOCAL_MODEL` in `.env` to your served model ID. `apiKey: null` explicitly
allows no authentication only for loopback compatible endpoints. A remote custom
endpoint requires HTTPS and an explicit `apiKey`, for example
`apiKey: process.env.MY_SERVICE_KEY`. See [credential boundaries](../reference/CONFIGURATION.md#custom-endpoint-credential-boundary).

Select `responseFormat: 'json_object'` or `'text'` only when appropriate for that
service. Validation remains strict, and the client does not silently retry with
a weaker format.

## Optional command runner

From an application with the package installed locally, create a request to edit:

```bash
npm exec -- decision-bridge init ./my-decisions
```

Edit `my-decisions/request.json` for your task. Keep `.env` in the application
root for the commands below, with the selected backend's key. Replace the
uppercase model placeholders with IDs available to your account/server:

```bash
npm exec -- decision-bridge evaluate ./my-decisions/request.json --provider jev --model jev-latest --env-file .env
npm exec -- decision-bridge evaluate ./my-decisions/request.json --model gemini-decision-2 --env-file .env
npm exec -- decision-bridge evaluate ./my-decisions/request.json --provider openai-decisions --model default --env-file .env
npm exec -- decision-bridge evaluate ./my-decisions/request.json --provider cloudflare-decisions --model clef-flash --env-file .env
npm exec -- decision-bridge evaluate ./my-decisions/request.json --provider openrouter-decisions --model cloudflare/clef --env-file .env
npm exec -- decision-bridge evaluate ./my-decisions/request.json --provider custom-generative --preset openrouter --model VENDOR/MODEL_ID --env-file .env
npm exec -- decision-bridge evaluate ./my-decisions/request.json --provider custom-generative --preset openai-compatible --model MODEL_ID --env-file .env
npm exec -- decision-bridge evaluate ./my-decisions/request.json --provider custom-generative --preset anthropic --model MODEL_ID --env-file .env
```

List models with `npm exec -- decision-bridge models --provider custom-generative --preset openrouter --env-file .env`.
For a loopback compatible server:

```bash
npm exec -- decision-bridge evaluate ./my-decisions/request.json --provider custom-generative --preset openai-compatible --base-url http://127.0.0.1:8000/v1 --no-auth --model LOCAL_MODEL_ID --token-parameter max_tokens --response-format json_schema
```

For a remote custom endpoint, explicitly select its credential variable with
`--api-key-env MY_SERVICE_KEY` alongside `--base-url`.

### Save a command-runner profile

Create `openrouter.config.json` in your application directory:

```json
{
    "schemaVersion": 1,
    "provider": "custom-generative",
    "preset": "openrouter",
    "model": "VENDOR/MODEL_ID",
    "apiKeyEnv": "OPENROUTER_API_KEY",
    "responseFormat": "json_schema",
    "timeoutMs": 30000
}
```

```bash
npm exec -- decision-bridge evaluate ./my-decisions/request.json --config openrouter.config.json --env-file .env
```

Omit `model` from reusable request files when profiles should choose it.
Request, profile and invocation models must agree when present. Intrinsic
defaults precede user and environment fallbacks. Provider, preset and module
changes discard incompatible connection settings.
See [configuration](../reference/CONFIGURATION.md).

## Automatic selection among configured targets

Use the [routing API](ROUTING.md) to choose a target based on supported features, your
rules and priorities, or a decision model. Register the providers and models you want to
use, then enable the ones available to your application. `policy: 'deterministic'` makes
the choice without a selector call. If only one target can handle the request, the
router selects it locally. Auto mode is experimental. On an unbound route,
the request's `model` takes precedence over the provider default. A route or
client binding restricts selection to that model. Use `--route` to choose a
named target in a CLI registry. See
[routing configuration](ROUTING.md#cli-registry-configuration). Single-provider
profiles and precedence remain as described above.

## Boundaries

The opt-in custom generative compatible preset uses Chat Completions, not the OpenAI Responses API.
Anthropic selects its default output mode from the effective model and supports
explicit [tool/JSON-schema output and API-version selection](CUSTOM_GENERATIVE.md#json-output-and-api-versions). Choose a
model that supports the selected mode; neither mode executes tools or starts an
agent loop. A different protocol requires the
[custom-provider contract](CUSTOM_PROVIDERS.md).
Jev, OpenAI Decisions, Cloudflare Clef, OpenRouter Decisions and Gemini Decisions each have a dedicated native provider;
use those provider types for their decision APIs. Native Decisions providers
reject generative output settings such as `responseFormat` and `maxTokens`.

Common `choice`, `noul` and `score` answers include probabilities. Jev, OpenAI
Decisions, Cloudflare, Gemini and native OpenRouter probabilities are marked `native`;
generative estimates are `elicited`, not token logprobs. Native OpenRouter answers
may omit probabilities; use
`createDecision()` when the selected model cannot supply the distributions required
by the common API. Jev also supports [bounding boxes](JEV.md#boxes-and-results), which
return coordinates and confidence. Evaluate accuracy and probability calibration for
your workload before comparing providers or choosing decision thresholds. See the
[provider reference](../reference/PROVIDERS.md).
