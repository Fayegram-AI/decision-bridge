# Testing

Run these commands from a source checkout. An installed npm package contains
runtime code and documentation, but does not contain tests or development scripts.

## Automated code and package checks

Use Node.js 22.16 or newer. Runtime code has zero npm dependencies. Run
`npm ci --ignore-scripts` to install the pinned development tools, including
TypeScript, the official Workers declarations, Ajv, Vite and Playwright.
Source and installed-consumer type checks use the same local compiler.

| Command | Verification |
| --- | --- |
| `npm run check` | Public-source layout, JavaScript syntax, JSON, formatting, local doc links, versions |
| `npm test` | SDK, CLI, provider, and file/transport behavior using fixtures and loopback servers |
| `npm run test:coverage` | The functional suite with production source/bin coverage floors |
| `npm run typecheck` | Positive and expected-negative TypeScript API contracts |
| `npm run test:package` | Pack, offline install, root/custom/extraction/Live/routing exports and types, browser-safe imports, presets/modules, contents and docs |
| `npm run build` | Retain a versioned npm tarball after checking its offline installation |
| `npm run test:browser` | Build a consumer from the retained tarball and run it in Chromium, Firefox and WebKit |
| `npm run verify` | Source checks, tests, type contracts, and package smoke check |

Use `npm run verify` for routine changes. To measure coverage and keep the
tarball, follow [Build and verify a package](RELEASING.md). The coverage and
build commands include the functional tests and package checks respectively.

These commands check software behavior and package integrity using synthetic model
responses, temporary workspaces and loopback HTTP servers. They need no account keys
and make no paid model calls. Evaluate model quality and performance separately with
representative data. Coverage requirements are 90% of lines, 80% of branches and 85%
of functions. CI runs on Linux, Windows and macOS with Node 22.16 and Node 24.
The subprocess test for SIGINT runs on Linux and macOS. When changing signal
handling, also verify cancellation from a native Windows console.

## Real-browser package checks

From the source checkout, install the matching browser binaries once and repeat
the installation when Playwright changes. On Linux machines that need system
libraries, add `--with-deps` to the Playwright installation command.

```text
npm exec -- playwright install chromium firefox webkit
npm run build
npm run test:browser
```

To check an existing archive, use `npm run test:browser -- --tarball "path to/package.tgz"`.
The command installs the selected archive offline into a temporary application,
builds it with Vite, and serves synthetic responses on loopback. It prints
the installed version, archive SHA-256, browser versions and scenario outcomes.
The scenarios cover routing in the page and a worker, native fetch, iframe
inputs, cancellation, shared OpenRouter catalog refresh, and invalid values.
`test:package` exercises browser-safe imports under Node.
The Ubuntu Node 24 CI job also runs the real browsers on pull requests and pushes to main.

## Suite ownership

- `contract.test.mjs`: request/result contracts, builders, decision policy, and JSON safety.
- `bridge.test.mjs`: SDK evaluation, extensions, observers, deadlines, and batches.
- `providers.test.mjs`: provider wire formats, response parsing, model listing, and configuration.
- `transport.test.mjs`: HTTP policy, limits, retries, cancellation, and deadlines.
- `deadlines.test.mjs`: synchronous preparation/dispatch/completion and inherited budgets.
- `result-validation.test.mjs`: provider-selected precision and policy-hook boundaries.
- `decisions*.test.mjs`: native/common OpenAI codecs, explicit JSON/question content, builders, selectors and model identities, boundaries, preflight, CLI, and smoke-helper fixtures.
- `anthropic*.test.mjs`: tool/JSON output, API versions, workspace headers, request budgets, cumulative threads/recovery, response blocks, SDK/CLI/schema parity, and loopback commands.
- `openrouter*.test.mjs`: native Decisions/Extractions, assets, optional results, forecast validation, routing preferences, common projection, reusable extraction validation, saved provenance and model/identifier boundaries.
- `provider-refresh-boundaries.test.mjs`: OpenRouter CLI common/native initialization, validation and batching, System One discovery rejection, routed extraction and fallback ownership, and Anthropic SDK/CLI request budgets above 64 MiB.
- `credential-env.test.mjs`: prefixed/unprefixed credentials for every built-in provider, explicit selection, account IDs, environment-file precedence and generated profiles.
- `response-extensions.test.mjs`: native extension preservation, common projection, metadata, generated answers, Live acknowledgements and safe refusal diagnostics.
- `cloudflare*.test.mjs`: models, images, codecs, REST/binding/Gateway arguments, errors, and CLI limits.
- `gemini*.test.mjs`, `gemini.types.mts`: native/common Google requests, media/MIME/resolution rules, byte/node budgets, confidence/usage/refusals, credential lookup, CLI/schema parity, routing and type contracts.
- `jev*.test.mjs`: native/common assets, reference substitution, boxes, opt-ins, nullable usage and CLI behavior.
- `capability-expansion.test.mjs`: conversation/tool history, remote images, cache controls, extension revalidation, service-limit ownership and safe rejection diagnostics.
- `extraction.test.mjs` and `clairic-structured.test.mjs` cover Clairic field types, media limits, REST and binding dispatch, structured answers, saved-result validation and route eligibility.
- `live.test.mjs`: commands/acknowledgements, configuration history, transcript ordering, unmatched/stale/duplicate results, observer isolation and lifecycle cleanup.
- `expansion-cli.test.mjs`: extraction commands, model selection in generated profiles, PDF and JSONL requests, provider switching, and offline Live validation and replay.
- `routing*.test.mjs`: eligibility, deterministic/model selection, clarification, preparation, budgets, recovery/cooldowns, batch snapshots and registry CLI behavior.
- `custom-providers.test.mjs`, `custom-config.test.mjs`: classified SDK paths, provenance, presets/modules, schema and initialization.
- `generative-helpers.test.mjs`: exported prompt/normalization helper contracts and unsupported input rejection.
- `config.test.mjs`: file/environment/flag precedence and provider transitions.
- `cli.test.mjs`: commands, streams, exit codes, modules, and signals.
- `io.test.mjs`: JSONL UTF-8 and record boundaries, atomic output, file aliases, and cancellation.
- `ordered.test.mjs`: ordered streaming and bounded concurrency.
- `support.mjs` and `fixtures.mjs`: local test setup and synthetic domain data.
- `types.mts`, `providers.types.mts`, `custom.types.mts`: public type inference and rejected API usage.
- `decisions.types.mts`, `cloudflare.types.mts`: richer questions, native APIs, and precision settings.
- `cloudflare-worker.types.mts`: compatibility with official Workers binding declarations.
- `expansion.types.mts`: conversation/cache inputs, extraction value inference, unions, batches and Live transport/notification contracts.
- `routing.types.mts`: router options, decision/extraction inference, prepared schema replacement and routed batch records.

Installed-consumer scenarios in `scripts/package/provider-refresh-scenario.mjs`
also exercise reusable extraction validation and compile native OpenRouter,
generic extraction and Anthropic thread contracts.

The Gemini large-payload scenario runs in a separate process and checks the
100 MB inline-data allowance against SDK and CLI client budgets using synthetic
media and local dispatch. It makes no calls to Google. Installed Gemini scenarios
also check validation-option inference and inherited node-policy rejection.

### OpenAI model-selector coverage

For changes to OpenAI selection or preparation, run the focused suites from the
source root:

```text
node --test test/decisions-selectors.test.mjs test/decisions-preflight.test.mjs test/decisions-cli.test.mjs
```

These cover omitted, `default`, `luna`, and explicit upstream selection; unsupported
and malformed values; independently selected, outgoing, and reported identities;
capabilities and extension context; immutable input; SDK batch preflight; resolved
wire-byte limits; CLI precedence and mixed-selector rows; and generated requests
that inherit later configuration changes. Existing Decisions suites also cover
revalidation after input preparation, refusals, retries, and deadlines.

Type and installed-package checks exercise metadata declarations, SDK/CLI
selection, and browser execution without Node globals. Use `npm run verify` for
the complete integration check. A selector mapping change must be verified against
the target model's protocol and capabilities; local fixtures alone do not establish
compatibility with a newly selected upstream model.

### OpenAI content, extraction, and Live coverage

For changes to OpenAI content, Clairic extraction, or Live, run the functional
fixtures and declaration checks. A focused source-root command is:

```text
node --test test/capability-expansion.test.mjs test/extraction.test.mjs test/live.test.mjs test/expansion-cli.test.mjs
npm run typecheck
```

REST and binding test doubles check that model-input options and execution options are
passed separately, and that service errors are reported safely. Live uses a supplied
in-memory connection adapter and the same state reducer as offline replay. These tests
do not exhaust service quotas or establish that a hosted service will accept a request
that passes local validation. Installed-package checks exercise the dedicated exports,
CLI tools, declarations and SDK imports without Node globals.

### Routing coverage

For changes to routing policies or registry integration, run:

```text
node --test test/routing.test.mjs test/routing-batch.test.mjs test/routing-boundaries.test.mjs test/routing-selector.test.mjs test/routing-cli.test.mjs
```

The fixtures cover zero/one/multiple eligible targets, disabled and unavailable
routes, capability restrictions, deterministic mode without AI, selector response
validation, cancellation, clarification order, bounded recovery and cooldowns.
`routing.types.mts` checks typed decision/extraction results and schema-changing
preparation. Installed-package checks exercise the routing export in Node and
without Node globals, plus CLI registry initialization and offline inspection.
These checks do not evaluate selector calibration or account availability.

## Optional authenticated provider smoke check

Live inference is explicitly opted in and can incur charges. Configure credentials
locally, then on POSIX shells:

```bash
RUN_LIVE_TESTS=1 npm run smoke:live -- --env-file .env
```

On PowerShell:

```powershell
$env:RUN_LIVE_TESTS = '1'
npm run smoke:live -- --env-file .env
Remove-Item Env:RUN_LIVE_TESTS
```

Forward provider/model/config options for the selected account. The helper refuses
to infer without the opt-in flag and returns real results or errors. It checks a
configured inference path, not model quality or throughput. For model listing
alone, use `node bin/decision.mjs models --env-file .env`.
Model listing is unsupported for OpenAI Decisions, Cloudflare Clef, and
OpenRouter with `api: 'systemone'`.

The OpenAI Decisions helper performs four bounded common/native requests when
invoked with `--decisions`. It includes a valid embedded PNG, typed choices, and
labelled scores, with retries disabled. For example, after setting the same opt-in
variable:

```text
npm run smoke:live -- --decisions --env-file .env
```

For Cloudflare REST, configure the account ID and API token in your environment
file. After enabling live tests, run one request with the common API.

```text
npm run smoke:live -- --provider cloudflare-decisions --model clef-2 --env-file .env
```

For changes to shared Clef behavior, test each [supported Clef model](../guides/CLOUDFLARE_DECISIONS.md)
over REST and through a Workers AI binding. Change `--model` to select another
model for the REST check. Test the binding in a Worker and Gateway routing with
an existing Gateway. Use separate requests for native calls, images and large
distributions.

Check that string and boolean choices retain their types, scores keep their
labels and responses include the expected confidence and usage data. Check
that concurrent calls have distinct request and Gateway IDs. Enabling binding
busy mode checks option acceptance only. See the
[limits on REST capacity rejection](../guides/CLOUDFLARE_DECISIONS.md#capacity-rejection-and-ai-gateway).

Header/dimension preflight does not fully decode images, so live image fixtures
must also contain valid encoded image data.
Use valid, decodable WAV/MP3 and MP4/WebM media for hosted Omni tests. The synthetic
containers in local tests exercise header inspection and protocol handling, not
full media decoding. Cover grouped modalities, container
validity, configured client byte budgets, effective-model overrides, request bodies above 13 MiB,
and explicit smaller ceilings. Gateway caching/logging should be disabled for
test payloads, and each bounded run should have a request and total time budget.

Set up test Workers and Gateways separately; the SDK, CLI and test suite do not
create or remove them. The smoke helper does not cover Clairic or GPT-Live.
Test those integrations in your application's runtime or connection, with explicit
request and time limits. Use offline fixtures for routine development and CI.

## Package verification

To verify a package archive against this source checkout:

```text
node scripts/package-smoke.mjs --tarball /path/to/fayegram-ai-decision-bridge-VERSION.tgz
```

The check installs the specified archive offline and compares installed bytes,
documentation links, exports, CLI shims, and the bundled sample. It also checks
that generated `.tgz` files and development-only files are excluded from the package.
