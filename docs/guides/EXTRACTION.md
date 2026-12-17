# Cloudflare extraction

See [installation](GETTING_STARTED.md#install-into-your-application) and
[version availability](../README.md#version-availability).

Import `@fayegram-ai/decision-bridge/extraction` to extract typed values and predictive
statistics with Cloudflare Clairic or Clairic Flash. Connect through REST or supply a Workers AI binding.
Extraction has its own field definitions and result format, separate from the bridge's
questions and answers.
For OpenRouter extraction, use the same package export with
[`OpenRouterExtractionProvider`](OPENROUTER_NATIVE.md#extractions). The field limits,
assets and response requirements below describe Cloudflare extraction.

```javascript
import { CloudflareExtractionProvider } from '@fayegram-ai/decision-bridge/extraction';

const provider = new CloudflareExtractionProvider();
const { extraction, meta } = await provider.extract({
    state: 'Paid invoice. Service USD 4.00. Materials USD 5.00. Total USD 9.00.',
    fields: {
        sum: { type: 'compute', instructions: 'Add the service and materials amounts.' },
        printed_total: { type: 'number', source_only: true, instructions: 'Total as printed.' },
        paid: { type: 'boolean', instructions: 'Has the invoice been paid?' },
        rows: { type: 'list', items: { type: 'object', properties: {
            label: { type: 'text' }, amount: { type: 'number' },
        } }, instructions: 'List each line item, excluding the total.' },
    },
});
console.log(extraction.answers.sum.value, extraction.answers.printed_total.printed_value);
console.log(extraction.answers.rows.value, extraction.truncated, meta.requestId);
```

REST accepts explicit `apiKey` and `accountId`. With the official origin, it
also reads `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and their
`DECISION_BRIDGE_` aliases. Custom origins require explicit credentials.
See [credential lookup](../reference/CONFIGURATION.md#recognized-environment-variables).

| Model | Short selector | Full Workers AI ID |
| --- | --- | --- |
| Clairic (default) | `clairic` | `@cf/cloudflare/clairic` |
| Clairic Flash | `clairic-flash` | `@cf/cloudflare/clairic-flash` |

Use an unbound provider to choose a model per request. An explicit model must
match the provider and route bindings after alias resolution.
`meta.requestedModel` retains an explicit request selector, `meta.resolvedModel`
uses its short name, and `extraction.model` reports the value returned by Workers AI.

## Fields and results

| Type | Definition | Returned value |
| --- | --- | --- |
| `text` | Instructions describing a text value | String or null |
| `number` | Extract a number with optional bounds, units or decimal settings | Number or null |
| `compute` | Calculate a number from the input | Number or null |
| `boolean` | Ask for a true/false value | Boolean or null |
| `enum` | Supply a nonempty `enum` array of allowed JSON values | Selected value or null |
| `object` | Supply a nonempty `properties` map with text, number, boolean or enum fields | Object with named properties or null |
| `date`, `time`, `datetime` | Instructions describing the temporal value | String or null; no implicit timezone conversion |
| `duration` | Unit: seconds, minutes, hours, days, weeks, months or years | Number or null |
| `list` | Set `items` to `text`, `number`, `date`, or an object specification. Set `max_items` to cap the list | Ordered list, including an empty list, or null |
| `estimate` | Required numeric or ISO-date `min` and `max`; optional `step` and `scale` | Number, date string or null, plus available distribution summaries |
| `forecast` | Prediction bounds and a required `horizon` of 1–64 steps. The optional `interval` defaults to `step` | Native value and ordered predictive `steps`, retained as JSON |

Field and property names start with a letter or underscore and can contain letters,
digits, underscores, dots and hyphens, up to 64 characters. `nullable` defaults
to true. Text, number, boolean, enum and object fields accept `nullable: false`.
Text supports `minLength`, `maxLength` and `pattern`. Number supports `minimum`,
`maximum`, `exclusiveMinimum` and `exclusiveMaximum`. Length and numeric
bounds must allow at least one length or numeric value. Text, number and scalar
lists can also specify an `enum` constraint. On REST, top-level `enum` arrays
accept strings, numbers and null. Use a `boolean` field for a true/false answer.

Use `knowledge: true` to allow prior knowledge for text, numbers, or lists of
text or numbers. Use `source_only: true` to extract printed numbers, dates,
times, datetimes, or lists of numbers or dates. With source-only extraction,
omit `null_threshold` and leave knowledge disabled. Place constraints on the
individual properties of an object row.

Compute, date, time, datetime and duration accept `null_threshold` in (0, 1].
Number, compute, duration and numeric lists accept `integer` and `decimals`
from 0 through 6. With `integer: true`, omit `decimals` or set it to zero.
Number, compute, duration, scalar list, estimate and forecast
accept a `unit`.
Prediction bounds must increase. An explicit numeric grid step must divide the
range into at least one and at most one million intervals. Date grids use
positive whole days, `month`, or `year`, and their bounds must span at least
one step. Numeric grids support `linear` or `log` scale. A log grid requires
a positive minimum. Forecast intervals are `step`, `minute`, `hour`, `day`,
`week`, `month`, `quarter`, or `year`. A forecast named `sales` reserves the
field names `sales.1` through `sales.<horizon>` for its generated steps.

The immutable envelope is `{ extraction, meta }`. The native extraction retains
all returned fields: values, guesses, confidence, `p_null`, spans, means,
medians, `p10`/`p90`, bounds probabilities, quantiles, forecast steps, `truncated`,
optional `state_text`, and usage including optional pass counts. Unknown native
response fields are retained after safe JSON validation.

Generated answers can include `valid`, `complete`, `decoder` and a failure reason.
An invalid generation can return a null value even with `nullable: false`.
`truncated: true` indicates an invalid or incomplete generated answer or list.
Source-only answers can include `printed_value` alongside the normalized value.
Object lists can include per-row `property_spans`. A null value can coexist with a guess and span. Typed output does not establish factual
accuracy. The adapter does not recalculate predictions or token totals. Predictive
fields whose detailed structure is not specified use JSON value types. Spans can be null
when Workers AI finds no unique source match. Treat returned offsets as provider offsets.

## Images, binding and Gateway

Provide at least one evidence source using text `state`, embedded `images` or
embedded PDF `documents`. Images accept PNG/JPEG/WebP data URLs or
`{ content_type, base64, rotation? }` objects. Specify clockwise rotation as
0, 90, 180 or 270 degrees. Omit it for automatic orientation. Images and PDFs
are limited to 4 MiB of decoded data each. Workers AI allows 32 images and
rendered PDF pages combined. Local validation counts each attachment at least
once. The final page count depends on rendering at the service.

```javascript
const provider = new CloudflareExtractionProvider({
    transport: 'binding',
    ai: env.AI,
    gateway: { id: 'existing-gateway', skipCache: true },
});
```

`include_quantiles` and `return_state_text` stay in the model input's `options`.
`rejectIfBusy` is an execution setting, configurable on the provider or request
options; binding dispatch places it in the third `ai.run` argument. Gateway
settings use the same routing and diagnostics as the Clef provider. A service
rejection of an execution setting is reported without dropping the setting.

## PDF documents

Use a `data:application/pdf;base64,...` URL or an object with
`content_type: 'application/pdf'` and a `base64` string. Both forms require
canonical base64 and a PDF header. Supply the PDF bytes inline.

```javascript
import { readFile } from 'node:fs/promises';
import { CloudflareExtractionProvider } from '@fayegram-ai/decision-bridge/extraction';

const provider = new CloudflareExtractionProvider({ model: 'clairic-flash' });
const pdf = await readFile('invoice.pdf');
const { extraction } = await provider.extract({
    documents: [{ content_type: 'application/pdf', base64: pdf.toString('base64') }],
    fields: { amount: { type: 'number', instructions: 'Invoice total' } },
});
console.log(extraction.answers.amount.value);
```

Workers AI renders the PDFs and checks readability, encryption and the combined page and image count.

## Validation, batching and errors

`validateExtractionRequest(request, options?)` is credential-free offline Clairic validation.
`provider.validate(request)` uses the configured provider settings. Both check request
structure and configured size limits. Passing local validation does not guarantee that
the service will accept a request.

Clairic defaults to a 16 MiB serialized request limit, including binding
options. You can lower this limit. Responses default to 8 MiB and can use up
to 64 MiB. `extract(request, { signal })`
accepts an `AbortSignal`. Set `timeoutMs` on the provider constructor to bound
validation, dispatch and response handling; extraction call options accept only
`signal` and have no per-call timeout override.
Retries default to zero. Billing/allocation errors are not retried even when
retries are enabled; temporary eligible failures use the shared error policy.
See [errors and recovery](../reference/ERRORS.md).

`extractBatch(provider, requests, { concurrency, signal, stopOnError })` validates
all array requests before dispatch and returns ordered `{ index, ok, result }`
or `{ index, ok, error }` records. Concurrency defaults to four and is a client
execution setting, independent of any service quota.
Batch results use the same model selectors and metadata as individual calls.

## CLI

```shell
decision extraction init my-extraction
decision extraction validate request.json
decision extraction run request.json --env-file .env
decision extraction batch requests.jsonl --concurrency 4 --env-file .env
```

With no provider or model and [fallback enabled](../reference/CONFIGURATION.md#model-selection),
the CLI selects `cloudflare-extraction`. Select `openrouter-extraction` explicitly
for OpenRouter. Configure the Cloudflare account, credential, Gateway,
timeout and retry settings in a
[single-provider profile](../reference/CONFIGURATION.md#single-provider-profiles-version-1).
Set `model` in the profile to pin a selection. Generated requests omit the model.
Inference options belong in
request JSON. Validation is offline and reports `fieldCount`.
Streaming JSONL batches can complete valid rows before a later row fails.

For selection among configured extraction targets, use `createExtractionRouter` and
`extractRoutedBatch` from `/routing`, or a CLI routing registry. The
`extraction init DIRECTORY --route auto` command creates a registry template;
`extraction inspect FILE --config REGISTRY` reports offline eligibility.
The extraction request and native result remain unchanged, with routing metadata
added. See [configurable routing](ROUTING.md).

See the [runnable extraction example](../../examples/extraction.mjs), the official
[Clairic schema](https://developers.cloudflare.com/workers-ai/models/clairic/#parameters),
[Clairic Flash schema](https://developers.cloudflare.com/workers-ai/models/clairic-flash/#parameters)
and [extraction concepts](https://developers.cloudflare.com/workers-ai/concepts/extraction-models/).

## Provider-neutral extraction

`createExtractionProvider({ type, ...options })` selects `cloudflare-extraction`
or `openrouter-extraction`. Both accept named `fields` with text `state`, embedded
`images` or both, plus optional `reference_date` and `model`. Cloudflare accepts
`documents` on the shared request. For OpenRouter PDFs, use `createExtraction()`
and its native `assets` field on a model that supports PDFs. Field and
inference-option support depends on the selected provider.

`provider.validate(request)` performs offline preflight and returns an immutable
common request with a resolved model. The returned request can be validated again
or passed to `extract`, `extractBatch` and extraction routing with its embedded
attachments intact. If you pass the validated object to another client, an
explicit request model still applies. An inherited model belongs to the
original client, so the receiving client resolves its own selection.
Copying the resolved `model` into a new request makes it explicit.

For `validateResult(result, request)`, use the input you
passed to `extract`, including the model selector if you supplied one. The
validator checks the saved envelope against that input without inference. For
Cloudflare, current dispatch byte and attachment limits apply only to new requests.

Cloudflare responses require `truncated`. OpenRouter preserves optional
`truncated` and nullable `state_text`. See
[OpenRouter Extractions](OPENROUTER_NATIVE.md#extractions) for native assets and
provider-specific options.
