# Command runner reference

The optional command runner evaluates decision files, runs Cloudflare or OpenRouter extraction,
and validates or replays Live protocol records offline. For application
integration, start with the [SDK guide](../guides/GETTING_STARTED.md).

See [version availability](../README.md#version-availability) for documentation
matched to your installed version.

After [installing the package](../guides/GETTING_STARTED.md#install-into-your-application)
in your project, run:

```bash
npm exec -- decision-bridge --help
npm exec -- decision-bridge validate
```

The examples below use `decision-bridge` as shorthand: prefix it with `npm exec --`
for a local installation, use it directly after a global installation, or replace
it with `node bin/decision.mjs` from a source checkout. `decision` and
`faye-decision` are equivalent aliases with the same commands and options.
`--help` and `--version` do not access credentials or services.

For standalone requests, the CLI can infer the native provider from a
[recognized model](../../README.md#model-selectors). A profile's `model`,
the request's `model` and `--model` must agree. Omit the profile model
for per-request selection. With no provider or ID and fallback enabled,
the CLI uses Jev or Cloudflare extraction. See [model selection](CONFIGURATION.md#model-selection)
for the order of defaults and fallback sources. [Routing registries](#routing-registries)
select configured targets through `defaultRoute` or `--route`.

## Commands

`--provider openai-decisions` selects OpenAI Decisions. The
`cloudflare-decisions` provider defaults to `clef-2`. Add `--native`
for native request/response structures on `init`, `evaluate`, `validate`, or
`batch`; input mode is never inferred. Native calls require an explicit input file
or `-`. See [OpenAI Decisions](../guides/OPENAI_DECISIONS.md) and
[Cloudflare Clef](../guides/CLOUDFLARE_DECISIONS.md) for examples. Both providers report
model listing as unsupported.
OpenAI model selection defaults to `default`; use `--model luna` for the Luna
family or an explicit supported upstream ID. Both stable selectors currently
resolve to `gpt-6-luna` within Decision Bridge. OpenAI `validate` reports the
selected value in `model` and the outgoing ID in `resolvedModel`, without credentials.
Successful common and native calls include `meta.requestedModel` and
`meta.resolvedModel`; response models retain the service-reported identity.
Cloudflare CLI execution uses REST. The Workers AI binding is an SDK transport;
there is no CLI binding selector. Gateway settings route the selected REST request.

`--provider openrouter-decisions` supports `--native`. The default
`api: 'decisions'` supports model listing. With `api: 'systemone'`, `models`
returns `UNSUPPORTED_OPERATION`. In the `extraction` namespace, select
`--provider openrouter-extraction`; `--native` enables its asset-based request
shape. Both OpenRouter providers need a selected upstream ID for inference.
See the [OpenRouter guide](../guides/OPENROUTER_NATIVE.md#cli-and-routing).

`--provider gemini-decisions` selects Gemini Decisions with default model
`gemini-decision-2` and optional `gemini-decision-1`. It supports common and `--native` evaluation, validation,
initialization and local batches, plus model metadata discovery. The default
credential lookup accepts `DECISION_BRIDGE_GEMINI_API_KEY` and `GEMINI_API_KEY`,
with the prefixed name taking precedence. See the
[Gemini guide](../guides/GEMINI_DECISIONS.md).

| Command | Behavior |
| --- | --- |
| `init [DIRECTORY]` | Create config and schema, sample request, environment template, and gitignore; generate a custom module when needed; never overwrite |
| `evaluate [FILE\|-]` | One evaluation; aliases `eval` and `ask` |
| `validate [FILE\|-]` | Validate input locally; does not call a provider |
| `inspect FILE\|- --config FILE` | Report routing eligibility and selection without inference |
| `schema [FILE\|-]` | Print the generative response schema for these questions; local only |
| `models` | List the configured provider's models; may be paginated |
| `batch FILE\|-` | Stream JSONL inputs and ordered JSONL result/error records |
| `extraction run FILE\|-` | One extraction using common input or OpenRouter `--native` assets. Returns `{ extraction, meta }` |
| `extraction validate FILE\|-` | Offline structural and client-budget validation |
| `extraction inspect FILE\|- --config FILE` | Inspect configured extraction routes offline |
| `extraction batch FILE\|-` | Ordered extraction JSONL results and per-row errors |
| `extraction init [DIRECTORY]` | Create an extraction profile, request, schema and credential template |
| `live validate FILE\|- --kind config\|command\|event` | Offline Live structure validation |
| `live replay FILE\|-` | Offline JSONL protocol replay; no connection is opened |

Jev supports both common and `--native` requests for evaluation, validation,
initialization, and ordered batches. Experimental images/boxes require
`--jev-images`, and longer context requires `--jev-long-context` (or matching
JSON configuration). Use `--no-jev-images` and `--no-jev-long-context` to
override enabled settings. See the [Jev guide](../guides/JEV.md).

When using a single-provider profile, omitting the input file for `evaluate`, `validate`
or `schema` uses the bundled sample. Pass `-` to read from stdin. Empty invocation
prints help. Configuration and credential errors do not cause fallback to another
backend. Extraction and Live file operations require an explicit filename or `-`.
Cloudflare extraction rejects `--native` because its request already uses native
fields. OpenRouter extraction accepts it for native image/PDF assets and request metadata.

```bash
cat request.json | decision-bridge evaluate - --env-file .env --compact
decision-bridge evaluate request.json --env-file .env --output result.json
decision-bridge batch requests.jsonl --env-file .env --concurrency 4 --output results.jsonl
```

On PowerShell, `Get-Content -Raw request.json | decision-bridge evaluate - --env-file .env`
is an alternative for stdin. File arguments avoid shell encoding differences.

## Custom initialization

```bash
decision-bridge init ./my-model --provider custom-generative --preset openrouter --model VENDOR/MODEL_ID
decision-bridge init ./my-service --provider custom-decision
decision-bridge init ./my-protocol --provider custom-generative
```

Preset initialization writes a ready-to-configure profile and credential placeholders.
If no custom implementation is selected, `init` writes a `provider.mjs` template. Its
service call throws an error until you implement it. An existing `--provider-module` is
referenced without execution or overwrite. All profiles include a copied JSON Schema for
editor validation. See [custom providers](../guides/CUSTOM_PROVIDERS.md).

Initialization preserves explicit model bindings and fallback policy in
configuration. Provider defaults and environment model IDs stay out of the
generated model fields. Generated requests inherit selection on each call.
For mixed OpenRouter questions, initialize and run with `--native --unified`.

## Routing registries

Auto mode (`--route auto` or a configured `defaultRoute: 'auto'`) is experimental
for both deterministic and decision-assisted policies.

Create a registry template with `init DIRECTORY --route auto`, or
`extraction init DIRECTORY --route auto`. Load it explicitly on later commands:

```bash
decision-bridge inspect request.json --config routes.json
decision-bridge validate request.json --config routes.json
decision-bridge evaluate request.json --config routes.json --env-file .env
decision-bridge evaluate request.json --config routes.json --route primary --env-file .env
decision-bridge batch requests.jsonl --config routes.json --no-routing-prompt
```

The same commands work under `extraction`, where `run` aliases `evaluate`.
Routed commands require a request filename or `-`; they do not use the bundled
sample. `models`, `schema`, and `--native` are unavailable with a registry.
Registries ignore provider and model environment selectors. Use `--model`
to constrain the call. Set a fixed model on the route and put provider and
transport options in `config`. See [routing configuration](CONFIGURATION.md#routing-registries-version-2)
for the `schemaVersion: 2` file format.

`inspect` and `validate` perform no inference, module imports, or prompts. The report
includes `routes`, `eligible`, `provisional`, `validationScope` and `outcome`, plus
missing selector settings when relevant. `validate` adds `valid: true` unless the
outcome is known to be impossible. An unresolved or provisional report still requires
execution-time validation.

With terminal stdin and stderr and a request file, ambiguous selection can prompt
on stderr; stdout remains JSON/JSONL. `--interactive` requires those terminal
conditions. `--no-interactive` or `--no-routing-prompt` suppresses clarification.
Stdin request input is unattended. EOF cancels clarification, including later
batch rows. Choices apply to one request and never rewrite the registry.
See the [routing guide](../guides/ROUTING.md) for policy and selector requirements.

## Flags

| Flag | Meaning |
| --- | --- |
| `--config FILE` | Explicit JSON configuration; never autodiscovered |
| `--env-file FILE` | Load an explicit environment file without changing the parent shell |
| `--route ID` | Select `auto` or a concrete route in a routing registry; `init --route auto` creates a registry template |
| `--interactive` | Enable terminal clarification when needed; requires terminal stdin/stderr and a request file |
| `--no-interactive`, `--no-routing-prompt` | Suppress routing clarification and enforce unattended selector requirements |
| `--provider NAME` | `jev`, `openai-decisions`, `cloudflare-decisions`, `openrouter-decisions`, `cloudflare-extraction` or `openrouter-extraction` (extraction namespace), `custom-decision`, `custom-generative` |
| `--preset NAME` | custom-generative preset: `openai-compatible`, `openrouter`, or `anthropic`; exclusive with module |
| `--native` | Native Decisions or OpenRouter Extractions input/output; init/evaluate/run/validate/batch as applicable |
| `--jev-images`, `--no-jev-images` | Enable/disable experimental Jev images and boxes |
| `--jev-long-context`, `--no-jev-long-context` | Enable/disable experimental Jev 262k context |
| `--model SELECTOR` | Constrain the invocation or pin the generated profile |
| `--fallback-model ID` | Standalone fallback after an intrinsic default |
| `--allow-model-fallback`, `--no-model-fallback` | Choose one to override the saved permission for this invocation |
| `--openrouter-protocol v1\|alpha` | Select the standalone native OpenRouter protocol |
| `--unified` | Mixed native questions with `--native` on OpenRouter Decisions v1 |
| `--base-url URL` | Custom endpoint; requires explicit credential selection |
| `--api-key-env NAME` | Environment variable name, never the key itself |
| `--account-id ID` | Cloudflare REST account ID |
| `--reject-if-busy`, `--no-reject-if-busy` | Override Cloudflare request/provider busy settings. Enabling fails Clef REST preflight; Clairic forwards the setting. See the [Clef REST limitation](../guides/CLOUDFLARE_DECISIONS.md#capacity-rejection-and-ai-gateway) |
| `--gateway-id ID` | Existing Cloudflare Gateway; richer settings in config |
| `--no-auth` | Only for a loopback OpenAI-compatible endpoint |
| `--timeout-ms N` | Single-provider HTTP and bridge deadline for each evaluation/listing; registry budgets belong in configuration |
| `--retries N` | Additional eligible HTTP attempts; 0–10; native OpenAI/Cloudflare/OpenRouter/Gemini default to 0, Jev and generative presets to 2 |
| `--max-tokens N` | Generative output budget; default 4096 |
| `--response-format MODE` | Compatible presets: `json_schema`, `json_object`, `text`; Anthropic: `tool`, `json_schema`, with a [model-aware default](../guides/CUSTOM_GENERATIVE.md#json-output-and-api-versions) |
| `--anthropic-workspace-id ID` | Anthropic workspace header for non-scoped keys |
| `--anthropic-api-version VERSION` | Anthropic option: `2023-06-01` (default) or `2026-10-21` |
| `--token-parameter NAME` | Compatible presets: `max_completion_tokens` or `max_tokens` |
| `--provider-module FILE` | Explicit trusted ESM module; requires custom-decision or custom-generative |
| `--input FILE` | Alternative to positional request filename |
| `--output FILE`, `-o FILE` | Atomic file output; `-` means stdout |
| `--force` | Replace existing output; valid only with `--output` |
| `--concurrency N` | Batch in-flight limit 1–64; default 4 |
| `--pretty`, `--compact` | JSON formatting; pretty by default; batches always JSONL |
| `--kind config\|command\|event` | Required by `live validate`; rejected by other commands |
| `--help`, `-h`, `--version`, `-v` | Informational commands |

The CLI rejects unknown or duplicate flags. Use provider-specific flags with
a compatible provider. When a request and `--model` both specify a model,
they must agree under the provider's alias rules. A single-provider profile
can also pin a model. In a registry, the selection limits which routes are
eligible. See [model selection](CONFIGURATION.md#model-selection).

## JSON output contract

Single evaluations write the result object followed by a newline to stdout.
Errors are `{ "error": { "code", "message",
... } }` on stderr. No debug stacks or raw HTTP error bodies are printed.

Native Decisions output is `{ decision, meta }`. OpenAI refused questions fail the
complete evaluation, with allowlisted refusal diagnostics and validated usage.

Common results include `meta.providerKind` from the provider contract. Routed results
also include `meta.routing`; routed failures can include `error.routing`. With a
single-provider profile, offline `validate` needs no credentials and does not import
custom modules. Its JSON includes `validationScope: 'provider'` for known native/preset
profiles or `'structure'` for a custom module. Structure validation cannot verify an
unknown module's capabilities or protocol.

When standalone `validate` resolves a model, it reports `model`, `resolvedModel`
and `modelOrigin`. For example, `decision-bridge validate request.json --model luna`
reports `luna`, `gpt-6-luna` and `request` for a compatible request without a
model. A module whose selection depends on loading the implementation can
report `model: null`. See [model selection](CONFIGURATION.md#model-selection).

`schema` builds an output schema for generative providers offline.
Decision validation
reports `operation: 'decision'` and `questionCount`; extraction reports
`operation: 'extraction'` and `fieldCount`. Neither checks account access or guarantees
that the service will accept the request. Native OpenRouter validation includes
`modelSupport: 'unverified'` for both Decisions and Extractions. With a routing
registry, `inspect` and `validate` stay offline and can return `outcome: 'unresolved'`
pending [automatic catalog discovery](../guides/ROUTING.md#openrouter-catalog).
Live validation reports its `kind` and
`validationScope: 'structure'`.

A batch emits one compact record per nonblank input line:

```text
{"line":1,"ok":true,"result":{...}}
{"line":2,"ok":false,"error":{"code":"VALIDATION_ERROR","message":"..."}}
```

The example above shows the record format. `line` is the original one-based physical
line number, including blank lines in the numbering. Blank lines produce no record.
Malformed JSON on a single line is a failed record and processing continues. Evaluation
failures likewise remain explicit records.

The CLI processes a limited number of rows at a time and emits results in input order.
It writes a result as soon as that row and all earlier rows are complete, even if stdin
is still open and no new line has arrived. A slow earlier request can hold back emission
and dispatch even when later requests finish; this prioritizes bounded memory and stable
ordering over maximum throughput. Up to `concurrency` requests may already be running
when a failure is encountered. There is no CLI `stopOnError` flag; the SDK array batch
API provides that policy.

Invalid UTF-8, input-size violations, unreadable input, or interrupted execution are
global failures. Work already sent to a provider may have been billed. Do not assume
that a failed batch sent no requests: unlike the SDK array API, streaming CLI input
is not entirely prevalidated before execution.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Success; also a closed downstream pipe (EPIPE) |
| 1 | Provider/evaluation failure or at least one failed batch record |
| 2 | Usage, input, configuration, or filesystem failure |
| 130 | Caller interruption/cancellation, including handled SIGINT/SIGTERM |

The CLI handles both SIGINT and SIGTERM as cancellation with exit code 130.
Cancellation also interrupts a blocked stdout write.

## I/O and resource limits

Single JSON input normally uses **8 MiB**. JSONL normally uses **8 MiB per line,
64 MiB total**. Jev defaults to **32 MiB** for a single JSON input or JSONL record,
then checks serialized requests against its configured ceiling (32 MiB by default).
An explicit larger client request budget raises the input reader budget through
64 MiB, 160 MiB for Gemini Decisions, or 128,000,000 bytes for first-party
Anthropic Messages. Configure these budgets with `maxRequestBytes` in the profile.
Without an explicit provider, the reader allows up to 64 MiB by default
before applying the selected provider's budget. Configuration files have a
**1 MiB** limit and environment files a **64 KiB** limit. Most transports default to
8 MiB each, configurable to at most 64 MiB, except for Gemini's 160 MiB and
first-party Anthropic's 128,000,000-byte request ceilings. Cloudflare reads single JSON inputs
and individual JSONL records within 64 MiB, then applies model-specific serialized
request validation. Clef 2 defaults to 24 MiB, Clef and Clef-flash to 13 MiB
and Omni to 36 MiB. These budgets are configurable up to 64 MiB. Clairic and
Clairic Flash use a 16 MiB default and ceiling with shared
[image and PDF limits](../guides/EXTRACTION.md#images-binding-and-gateway).
A lower configured ceiling also applies to each JSONL row.
The JSONL total is the larger of 64 MiB and the per-record input budget plus
two delimiter bytes. These are client limits, not a promise
that every remote model has an equivalent context window.

Per-line limits exclude LF or CRLF delimiters, regardless of stream chunking.
A final record may omit its newline; its complete bytes must still fit the limit.
The total input limit includes delimiters.

Decision routing registries use an input ceiling equal to the larger of 64 MiB
and the configured request budgets of enabled decision routes. It applies to
single JSON inputs and each JSONL record; the total JSONL limit follows the same
per-record-budget-plus-delimiters rule above. Extraction routing retains a 64 MiB
input ceiling. Each candidate's provider preflight enforces its own serialized
request and media limits before inference.

The CLI writes output to a new temporary file in the destination directory, uses mode
0600 where supported, syncs it, and then creates the final file. It protects existing
output unless you pass `--force`. A batch containing ordinary failed records still
produces a complete JSONL file and exits 1. A global failure removes the unfinished
temporary output. Stdout cannot be rolled back and may contain a valid prefix after
interruption. No parent output directories are created automatically. Filesystems
without hard link support can reject no-clobber finalization; the error is explicit.
File mode and atomic filesystem semantics remain operating-system/filesystem dependent.

## Input and cancellation boundaries

String-valued flags cannot be empty or whitespace-only, including `--config`,
`--env-file`, `--input` and `--output`. Such values return `USAGE_ERROR` before
configuration loading or paid calls, rather than selecting an unintended default.
Valid paths with embedded spaces remain supported.

The input/output check resolves existing paths and file identities, so directory
symlinks/junctions and hard-link aliases cannot bypass the input-overwrite guard.
This is an accidental-overwrite safeguard, not a filesystem sandbox against
another process racing to change paths.

Already-cancelled CLI work does not initialize a project or create an output file.
File writers check cancellation before writes and before submitting the atomic
commit. A commit already submitted to the operating system cannot be undone;
cancellation does not roll back a completed write or remote inference billing.

## Offline Live tools

Live tools load no provider configuration, environment files or credentials and
open no connection. They accept input/output and formatting flags; `--kind` is
required only for validation. Replay always emits compact JSONL.

Replay input records are `{ direction: 'client' | 'server', event }`. Each row
produces `{ line, ok, event }` or `{ line, ok: false, error }` using the same
correlation state as the SDK controller. Malformed rows remain explicit errors
and later rows are processed. A closed session ends that replay lifecycle;
subsequent protocol rows fail with `CONNECTION_CLOSED`.

Malformed event-file validation reports `VALIDATION_ERROR` and exits 2. Malformed
server replay rows retain `INVALID_RESPONSE`; any failed row makes replay exit 1.
See the [Live guide](../guides/LIVE_DECISIONS.md) for correlation guarantees and
the [extraction guide](../guides/EXTRACTION.md) for native extraction requests.
