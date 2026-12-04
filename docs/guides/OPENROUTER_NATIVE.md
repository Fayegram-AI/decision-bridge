# OpenRouter native Decisions and Extractions

Use `openrouter-decisions` for OpenRouter's native Decisions API and
`openrouter-extraction` for Extractions. Both require an explicit model ID and
read `OPENROUTER_API_KEY` for the official endpoint. The SDK accepts native model
IDs without an account catalog allowlist. The service determines model access.
Leading and trailing whitespace does not change model selection.
The separate `custom/generative` preset `openrouter` uses chat completions and
elicited probabilities.

Set `model` on the provider or each request. A request can omit it to use the
provider's configured model; an explicit value must be a nonempty string.
Native `session_id` and `user` identifiers accept up to 256 Unicode code points.

## Decisions

```javascript
import { createBridge, createProvider, noul } from '@fayegram-ai/decision-bridge';

const provider = createProvider({
    type: 'openrouter-decisions',
    model: 'cloudflare/clef',
    providerPreferences: { allow_fallbacks: false },
});
const result = await createBridge({ provider }).evaluate({
    state: 'The build completed with zero failures.',
    questions: { passed: noul('Did the build pass?') },
});
console.log(result.answers.passed.noul, result.meta.upstreamProvider);
```

The default endpoint is `POST https://openrouter.ai/api/alpha/decisions`.
Setting `api: 'systemone'` explicitly selects `/api/v1/systemone`. The SDK does
not switch endpoints after an error. A custom `baseURL` must be an origin and
requires an explicit key. Requests default to 8 MiB, responses to 8 MiB, and
retries to zero; each byte budget can be raised through 64 MiB.

`provider.createDecision(request)` accepts native `model`, `state`, `questions`,
`assets`, `provider`, `session_id`, `user`, and `trace`. It returns
`{ decision, meta }`, preserving optional native probabilities, confidence,
score legends, cost, response ID and upstream provider identity. Native score
rubrics can contain one level. Common `evaluate()` keeps the common rubric and
distribution requirements: a choice/score response without probabilities raises
`UNSUPPORTED_CAPABILITY`. No probabilities or confidence are fabricated.
Common metadata keeps additional native usage under `meta.openRouter.usage`.
Optional Noul confidence is retained under `meta.openRouter.answers[id].confidence`;
the common Noul answer contains its probability.

With the default `api: 'decisions'`, `provider.listModels()` queries
`/api/v1/models?endpoints=/api/alpha/decisions`. Extraction-only models are excluded.
The result retains catalogue metadata and model-card metadata, including endpoint
and architecture information. The CLI `models` command uses the same catalogue.

With `api: 'systemone'`, model listing returns `UNSUPPORTED_OPERATION` because
OpenRouter's catalogue has no filter for that route. Supply an explicit model ID
for System One requests. Use `api: 'decisions'` to browse the Decisions catalogue.
Discovery lists advertised IDs; it does not establish your account's inference
access. Native requests can use other IDs accepted by the service.

## Common media and capability profiles

Use the same request format with any explicit OpenRouter model ID. The SDK encodes
ordered text, images, audio, video and documents, typed choices, labelled scores
and box questions. `getCapabilities(model)` reports `capabilityScope: 'adapter'`.
Its flags describe the request forms the SDK can encode for any model ID.
OpenRouter checks whether the selected model accepts the request. See the
[multimodal Decisions guide](https://openrouter.ai/docs/guides/community/multimodal-decisions)
for current model coverage, placement rules and limits.

Text becomes a string in the native state array. Images use `image_url`, audio
uses `input_audio`, video uses `video_url`, and documents use `file`. The SDK
preserves part order and forwards HTTPS references, including signed query
strings, without fetching them. Embedded audio uses raw base64 and a format on
the wire. Image `detail` accepts `auto`, `low` or `high`. The OpenRouter adapter
has no common `resolution` setting. See the [CSV example](../../examples/openrouter-media.mjs).

Native Decisions assets carry base64 PNG or JPEG images. Core validates asset
bytes and forwards the references in state, instructions or criteria. OpenRouter
interprets references and applies model-specific limits.

## Extractions

```javascript
import { createExtractionProvider } from '@fayegram-ai/decision-bridge/extraction';

const provider = createExtractionProvider({
    type: 'openrouter-extraction',
    model: process.env.EXTRACTION_MODEL, // An extraction model available to your account.
});
const result = await provider.extract({
    state: 'Invoice total: 42 USD',
    fields: { total: { type: 'number', unit: 'USD' } },
});
console.log(result.extraction.answers.total.value);
```

The endpoint is `POST /api/alpha/extractions`. `extract()` accepts common
`state`, `fields`, `images`, `reference_date`, and optional `model`. Common
PNG/JPEG/WebP images become native assets. Image-only requests omit native
`state`; requests with text append generated references. Cloudflare-specific request
`options` are rejected; use explicit `providerPreferences.options` where the
selected upstream provider documents them.

`validate(request)` checks the common request and encoded size without inference.
It returns an immutable common request with a resolved model, retaining `images`
for reuse with `extract()`, `extractBatch()` and `validateResult()`.

`createExtraction()` requires named `fields` and accepts `state`, `assets`,
`reference_date` and OpenRouter request metadata. Assets can be PNG,
JPEG or WebP images, or `{ type: 'document', format: 'pdf', data_base64 }` PDFs.
Asset-only requests can omit `state` or use an empty string. OpenRouter checks
which assets and reference positions the model accepts.

Fields use the endpoint's text, number, date, datetime, time, duration, list,
estimate or forecast types. Forecasts require a `horizon` from 1 through 64 and
an `interval`. Where allowed by the field type, `decimals` ranges from 0 through
6 and `null_threshold` from 0 through 1. The SDK validates the field structure
for every model ID. OpenRouter applies per-model field and option restrictions.
See the [Extractions API guide](https://openrouter.ai/docs/guides/community/extractions).

Results preserve omitted `truncated`, nullable `state_text` and null entries in
optional `spans` arrays. The API does not
insert Cloudflare defaults into native responses. `validateResult(result, commonRequest)`
checks a saved envelope against the configured provider, model and common request's
field contract without inference. `extractBatch()` supports both built-in extraction providers.
For discovery, `await provider.listModels()` returns model cards and catalog
metadata filtered to `/api/alpha/extractions`. Read each card's
`architecture.input_modalities` for its advertised inputs.

## CLI and routing

```bash
decision-bridge init ./decisions --provider openrouter-decisions --model cloudflare/clef
decision-bridge extraction init ./extract --provider openrouter-extraction --model VENDOR/MODEL
decision-bridge evaluate request.json --config decisions/decision.config.json
decision-bridge extraction run native.json --native --config extract/decision.config.json
```

Both profiles support offline validation, common/native initialization, evaluation
and JSONL batching. Set `providerPreferences` in configuration JSON for either
profile. Only `openrouter-decisions` accepts `api` to select its endpoint.
`--native` selects the native request/response shape. Offline `validate` and
eligible routes in `inspect()` report `modelSupport: 'unverified'`. A service
rejection retains its HTTP status and `source: 'provider'`.

Automatic routing checks advertised inputs for both native endpoints. Its
[catalog cache](ROUTING.md#openrouter-catalog) defaults to eight hours.
Calling `listModels()` directly performs a separate lookup. Upstream
`providerPreferences.allow_fallbacks` defaults to `false`. If local router
failover is enabled, it must remain false and transport retries must remain zero,
so the local attempt budget owns recovery. Explicit upstream fallback is available
on routes without local failover. Native envelopes use the dedicated methods;
common routers return their established decision or extraction envelopes.

See the official [OpenAPI schema](https://openrouter.ai/openapi.json) and
[multimodal Decisions guide](https://openrouter.ai/docs/guides/community/multimodal-decisions).
