import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DecisionError, requireCondition as check, publicError } from '../errors.mjs';
import { standalone } from './standalone.mjs';
import { abortError } from '../async.mjs';
import { VERSION } from '../version.mjs';
import { validateRequestStructure } from '../validation.mjs';
import { initialize } from './initialize.mjs';
import { loadConfig } from './config.mjs';
import { assertDistinctFiles, createWriter, readJson, readJsonLines } from './io.mjs';
import { mapOrdered } from './ordered.mjs';
import { runLiveCli } from './live.mjs';
import { runRoutingCli } from './routing.mjs';
import { routingSecrets } from './routing-config.mjs';

const SAMPLE_PATH = fileURLToPath(new URL('../../examples/request.json', import.meta.url));
const BOOLS = ['unified', 'help', 'version', 'allow-model-fallback', 'no-model-fallback', 'pretty', 'compact', 'no-auth', 'force', 'native', 'reject-if-busy', 'no-reject-if-busy',
    'jev-images', 'no-jev-images', 'jev-long-context', 'no-jev-long-context', 'interactive', 'no-interactive', 'no-routing-prompt'];
const STRINGS = ['openrouter-protocol', 'config', 'env-file', 'fallback-model', 'provider', 'preset', 'model', 'base-url', 'api-key-env', 'timeout-ms',
  'retries', 'max-tokens', 'response-format', 'anthropic-api-version', 'anthropic-workspace-id', 'token-parameter', 'input', 'output', 'concurrency', 'provider-module', 'account-id', 'gateway-id', 'kind', 'route'];
const FIELD_MAP = { 'openrouter-protocol': 'protocol', 'fallback-model': 'fallbackModel', preset: 'preset', provider: 'provider', model: 'model', 'base-url': 'baseURL', 'api-key-env': 'apiKeyEnv',
  'timeout-ms': 'timeoutMs', retries: 'maxRetries', 'max-tokens': 'maxTokens',
  'response-format': 'responseFormat', 'anthropic-api-version': 'apiVersion', 'anthropic-workspace-id': 'workspaceId', 'token-parameter': 'tokenParameter', 'provider-module': 'module', 'account-id': 'accountId' };

export const HELP = `decision-bridge ${VERSION} — structured decisions and extraction

Usage:
  decision-bridge init [directory] [--provider NAME] [--model MODEL]
  decision-bridge evaluate [request.json | -] [options]    (aliases: eval, ask)
  decision-bridge validate [request.json | -] [options]    (offline)
  decision-bridge inspect request.json --config routes.json [--route auto] (offline)
  decision-bridge init [directory] --route auto           (routing template)
  decision-bridge schema [request.json | -] [options]      (offline generative schema)
  decision-bridge models [options]
  decision-bridge batch requests.jsonl [--concurrency 4] [options]
  decision-bridge extraction run|validate|batch request-file [options]
  decision-bridge extraction inspect request-file --config routes.json [options]
  decision-bridge extraction init [directory] [options]
  decision-bridge live validate FILE --kind config|command|event   (offline)
  decision-bridge live replay FILE.jsonl                         (offline)

Command aliases: decision, faye-decision

Native decisions: jev, openai-decisions, cloudflare-decisions, openrouter-decisions, gemini-decisions
Extraction: cloudflare-extraction, openrouter-extraction
Custom paths: custom-decision, custom-generative
Generative presets: openai-compatible, openrouter, anthropic

Options:
  --config FILE             Explicit JSON configuration; never auto-discovered
  --route ID                Select auto or a concrete route in a version-2 registry
  --interactive             Require terminal clarification (request file required)
  --no-interactive          Run unattended
  --no-routing-prompt       Suppress routing clarification and its configuration exception
  --env-file FILE           Explicit .env file; existing environment takes precedence
  --provider NAME           Select a backend or omit to infer it from a native model
  --preset NAME             Preset for provider custom-generative
  --model ID                Select a model for the call or pin it during init
  --fallback-model ID       Select when explicit models and provider defaults are absent
  --allow-model-fallback    Enable configured and environment model fallbacks
  --no-model-fallback       Disable fallback IDs and implicit provider selection
  --base-url URL            API base URL; custom endpoints need --api-key-env
  --api-key-env NAME        Read credential from this environment variable
  --no-auth                 Local OpenAI-compatible endpoint only
  --timeout-ms N            End-to-end evaluation/provider deadline
  --retries N               HTTP retries, 0–10 (standalone Jev and presets default to 2,
                            other native providers to 0)
  --openrouter-protocol ID  Choose v1 or alpha for native OpenRouter
  --unified                 Use --native with OpenRouter Decisions v1 mixed questions
  --native                  Selected provider native format (init/evaluate/validate/batch)
  --jev-images              Enable experimental Jev images and box questions
  --no-jev-images           Explicitly disable Jev images
  --jev-long-context        Enable experimental Jev 262k context
  --no-jev-long-context     Explicitly disable Jev long context
  --account-id ID           Cloudflare account (otherwise CLOUDFLARE_ACCOUNT_ID)
  --reject-if-busy          Forward to Clairic or fail local preflight for Clef REST
  --no-reject-if-busy       Explicitly disable Cloudflare capacity rejection
  --gateway-id ID           Use an existing Cloudflare AI Gateway
  --max-tokens N            Generative output-token budget; default 4096
  --response-format FORMAT  Anthropic: tool/json_schema (model-aware default); chat: json_schema/json_object/text
  --anthropic-api-version V Anthropic: 2023-06-01 (default) or 2026-10-21
  --anthropic-workspace-id ID Anthropic workspace header for non-scoped keys
  --token-parameter NAME    max_completion_tokens or max_tokens
  --provider-module FILE    Trusted ESM module; explicitly select a custom path
  --input FILE              Alternative to positional request filename
  --output FILE, -o FILE    Atomic file output (0600); default stdout
  --force                   Explicitly replace an existing --output file
  --concurrency N           Batch maximum in-flight calls, 1–64; default 4
  --pretty / --compact      JSON layout; default pretty (batch is always JSONL)
  --help, -h / --version, -v

Explicit request, profile and --model selections must agree after alias resolution.
Provider defaults precede optional model fallbacks. With fallback enabled and no
provider or model, standalone commands use Jev for decisions or Clairic for extraction.

Common standalone evaluate/validate/schema can use the bundled sample.
For native, routed, extraction and Live requests, supply an input file or stdin.
Help and version need no credentials, configuration files or network access.
Evaluation, extraction, model listing and batches may access paid services.
Exit codes: 0 success; 1 provider/partial-batch failure; 2 input/config/IO;
            130 interrupted. A closed downstream pipe exits 0.
`;

function argumentsFor(argv) {
  try {
    const options = Object.fromEntries([
      ...BOOLS.map(name => [name, { type: 'boolean', ...(name === 'help' ? { short: 'h' } : name === 'version' ? { short: 'v' } : {}) }]),
      ...STRINGS.map(name => [name, { type: 'string', ...(name === 'output' ? { short: 'o' } : {}) }]),
    ]);
    const parsed = parseArgs({ args: argv, options, allowPositionals: true, strict: true, tokens: true });
    const seen = new Set();
    for (const token of parsed.tokens) if (token.kind === 'option') {
      check(!seen.has(token.name), 'Duplicate CLI option.', 'USAGE_ERROR');
      seen.add(token.name);
    }
    for (const name of STRINGS) if (parsed.values[name] !== undefined) {
      check(parsed.values[name].trim().length > 0, 'String CLI options must not be empty.', 'USAGE_ERROR');
    }
    return parsed;
  } catch (error) {
    if (error instanceof DecisionError) throw error;
    throw new DecisionError('Invalid CLI arguments. Run --help for supported options.', { code: 'USAGE_ERROR' });
  }
}

function overridesFor(values) {
  const overrides = Object.create(null);
  for (const [flag, field] of Object.entries(FIELD_MAP)) if (values[flag] !== undefined) {
    const value = values[flag];
    if (['timeoutMs', 'maxRetries', 'maxTokens'].includes(field)) {
      check(/^\d+$/.test(value), 'Numeric flags require decimal integers.', 'USAGE_ERROR');
      overrides[field] = Number(value);
    } else overrides[field] = value;
  }
  if (values['no-auth']) overrides.noAuth = true;
  check(!(values['reject-if-busy'] && values['no-reject-if-busy']), 'Choose one reject-if-busy flag.', 'USAGE_ERROR');
  if (values['reject-if-busy'] || values['no-reject-if-busy']) overrides.rejectIfBusy = !!values['reject-if-busy'];
  if (values['gateway-id'] !== undefined) overrides.gateway = { id: values['gateway-id'] };
  for (const [flag, field] of [['jev-images', 'images'], ['jev-long-context', 'longContext']]) {
    check(!(values[flag] && values['no-' + flag]), 'Choose one Jev feature flag for each setting.', 'USAGE_ERROR');
    if (values[flag] || values['no-' + flag]) overrides.dangerZone = {
      ...(Object.hasOwn(overrides, 'dangerZone') ? overrides.dangerZone : {}), [field]: !!values[flag],
    };
  }
  check(!(values['allow-model-fallback'] && values['no-model-fallback']), 'Choose one model fallback switch.', 'USAGE_ERROR');
  if (values['allow-model-fallback'] || values['no-model-fallback']) overrides.allowModelFallback = !!values['allow-model-fallback'];
  return overrides;
}

const INPUT_CODES = new Set(['USAGE_ERROR', 'CONFIGURATION_ERROR', 'VALIDATION_ERROR', 'UNSUPPORTED_CAPABILITY', 'IO_ERROR', 'INPUT_TOO_LARGE', 'REQUEST_TOO_LARGE']);
export function exitCode(error) {
  return error?.code === 'ABORTED' ? 130 : error?.source === 'provider' ? 1 : INPUT_CODES.has(error?.code) ? 2 : 1;
}

function scrub(value, env, explicitSecret) {
  const secrets = Object.entries(env).filter(([name, secret]) => typeof secret === 'string' &&
    secret.length >= 4 && /(?:KEY|TOKEN|SECRET|PASSWORD)/i.test(name)).map(([, secret]) => secret);
  if (typeof explicitSecret === 'string' && explicitSecret) secrets.push(explicitSecret);
  if (Array.isArray(explicitSecret)) secrets.push(...explicitSecret);
  function visit(item) {
    if (typeof item === 'string') {
      for (const secret of secrets) item = item.split(secret).join('[REDACTED]');
      return item;
    }
    if (Array.isArray(item)) return item.map(visit);
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([key, child]) => [key, visit(child)]));
    return item;
  }
  return visit(value);
}

export async function runCli(argv, { stdin = process.stdin, stdout = process.stdout, stderr = process.stderr,
  cwd = process.cwd(), env = process.env, signal } = {}) {
  let writer;
  let activeEnv = env;
  let explicitSecret;
  const internal = new AbortController();
  const cancelled = () => internal.abort();
  if (signal?.aborted) cancelled();
  signal?.addEventListener('abort', cancelled, { once: true });
  try {
    const { values, positionals: originalPositionals } = argumentsFor(argv);
    const namespace = ['extraction', 'live'].includes(originalPositionals[0]) ? originalPositionals[0] : undefined;
    const positionals = namespace ? originalPositionals.slice(1) : originalPositionals;
    if (values.help || (positionals.length === 0 && !values.version)) { stdout.write(HELP); return 0; }
    if (values.version) { stdout.write(VERSION + '\n'); return 0; }
    if (namespace === 'live') return await runLiveCli(positionals, values,
      { stdin, stdout, cwd, signal: internal.signal });
    const extracting = namespace === 'extraction';
    const aliases = { eval: 'evaluate', ask: 'evaluate', ...(extracting ? { run: 'evaluate' } : {}) };
    const command = aliases[positionals[0]] ?? positionals[0];
    if (command === 'help') { stdout.write(HELP); return 0; }
    if (internal.signal.aborted) throw abortError();
    check(['evaluate', 'validate', 'inspect', 'schema', 'models', 'init', 'batch'].includes(command), 'Unknown command. Run --help.', 'USAGE_ERROR');
    check(!extracting || ['evaluate', 'validate', 'inspect', 'init', 'batch'].includes(command), 'Unsupported extraction command.', 'USAGE_ERROR');
    check(!values.unified || values.native && !extracting && ['init', 'evaluate', 'validate', 'batch'].includes(command),
      '--unified requires --native on OpenRouter Decisions v1.', 'USAGE_ERROR');
    check(values['openrouter-protocol'] === undefined || !['schema', 'inspect'].includes(command),
      'This command does not select an OpenRouter protocol.', 'USAGE_ERROR');
    check(values.kind === undefined, '--kind applies only to live validation.', 'USAGE_ERROR');
    check(positionals.length <= (command === 'models' ? 1 : 2), 'Too many positional arguments.', 'USAGE_ERROR');
    check(!(values.input && positionals[1]), 'Supply either --input or a positional file, not both.', 'USAGE_ERROR');
    check(!(values.pretty && values.compact), 'Choose --pretty or --compact, not both.', 'USAGE_ERROR');
    check(!values.concurrency || command === 'batch', '--concurrency applies only to batch.', 'USAGE_ERROR');
    check(!values.force || (values.output && values.output !== '-'), '--force requires a file output.', 'USAGE_ERROR');
    check(command !== 'init' || (!values.input && !values.output), 'init does not accept --input or --output.', 'USAGE_ERROR');
    check(command !== 'models' || !values.input, 'models does not accept --input.', 'USAGE_ERROR');
    let concurrency;
    if (command === 'batch') {
      check(values.input || positionals[1], 'batch requires an explicit JSONL filename or -.', 'USAGE_ERROR');
      check(values.concurrency === undefined || /^\d+$/.test(values.concurrency), 'concurrency requires a decimal integer.', 'USAGE_ERROR');
      concurrency = Number(values.concurrency ?? 4);
      check(Number.isSafeInteger(concurrency) && concurrency >= 1 && concurrency <= 64,
        'concurrency must be from 1 to 64.', 'USAGE_ERROR');
    }
    const loaded = await loadConfig({ configPath: values.config, envFile: values['env-file'],
      overrides: overridesFor(values), cwd, env, allowIncomplete: command === 'init',
      defaultProvider: extracting ? 'cloudflare-extraction' : 'jev' });
    activeEnv = loaded.env;
    const single = loaded.config.schemaVersion === 2 ? undefined : standalone(loaded, command, values, extracting, internal.signal);
    if (single && command === 'init' && values.route === 'auto') {
        check(loaded.config.provider || loaded.config.model || loaded.invocation ||
            !loaded.config.fallbackModel && !loaded.environmentModel && !loaded.env.JEV_MODEL,
            'A routing template needs an explicit provider or model.', 'CONFIGURATION_ERROR');
        loaded.config = single.template();
    }
    if (loaded.config.schemaVersion === 2 || command === 'init' && values.route === 'auto') {
      explicitSecret = loaded.config.schemaVersion === 2 ? routingSecrets(loaded) : undefined;
      return await runRoutingCli(command, positionals, values, loaded, { stdin, stdout, stderr, cwd,
        signal: internal.signal, extracting, scrub: value => scrub(value, activeEnv, explicitSecret) });
    }
    check(command !== 'inspect' && values.route === undefined && !values.interactive && !values['no-interactive'] && !values['no-routing-prompt'],
      'Routing options and inspect require a schemaVersion: 2 configuration; use init --route auto to create one.', 'USAGE_ERROR');
    check(!values.native || ['init', 'evaluate', 'validate', 'batch'].includes(command),
      '--native requires init/evaluate/validate/batch.', 'USAGE_ERROR');
    check(!values.native || command === 'init' || values.input || positionals[1],
      '--native requires an explicit input file or -.', 'USAGE_ERROR');
    explicitSecret = loaded.secrets;
    const inputPath = values.input ?? positionals[1] ?? SAMPLE_PATH;
    check(!extracting || command === 'init' || values.input || positionals[1], 'Extraction requires an explicit input file or -.', 'USAGE_ERROR');
    if (values.output && values.output !== '-' && inputPath !== '-') {
      await assertDistinctFiles(inputPath, values.output, cwd);
    }
    writer = await createWriter({ output: values.output, force: values.force, stdout, cwd, signal: internal.signal });
    const writeJson = value => writer.write(JSON.stringify(value, null, values.compact ? 0 : 2) + '\n');
    const context = { stdin, cwd, signal: internal.signal, maxInputBytes: single.maxInputBytes };
    if (command === 'init') {
      await writeJson(await initialize(resolve(cwd, positionals[1] ?? '.'), single.template(), values.native, loaded.moduleBase,
          !loaded.config.provider && loaded.config.fallbackModel !== undefined && !loaded.invocation && !loaded.config.model, values.unified));
    } else if (command === 'schema') {
      const { buildResponseSchema } = await import('../custom/generative/schema.mjs');
      await writeJson(buildResponseSchema(validateRequestStructure(await readJson(inputPath, context)).questions));
    } else if (command === 'validate') await writeJson(single.validate(await readJson(inputPath, context)));
    else if (command === 'models') await writeJson(await single.models());
    else if (command === 'evaluate') await writeJson(await single.evaluate(await readJson(inputPath, context)));
    else {
        let failed = false;
        async function evaluateLine(row) {
          if (row.error) return { line: row.line, ok: false, error: row.error };
          try { return { line: row.line, ok: true, result: await single.evaluate(row.input) }; }
          catch (error) { return { line: row.line, ok: false, error: scrub(publicError(error), activeEnv, explicitSecret) }; }
        }
        try {
          for await (const record of mapOrdered(readJsonLines(inputPath, context), evaluateLine,
            { concurrency, signal: internal.signal })) {
            if (!record.ok) failed = true;
            await writer.write(JSON.stringify(record) + '\n');
          }
        } catch (error) {
          internal.abort();
          throw error;
        }
        await writer.finish();
        return internal.signal.aborted ? 130 : failed ? 1 : 0;
    }
    await writer.finish();
    return 0;
  } catch (error) {
    internal.abort();
    await writer?.abort();
    if (error?.code === 'EPIPE') return 0;
    const safe = scrub(publicError(error), activeEnv, explicitSecret);
    stderr.write(JSON.stringify({ error: safe }) + '\n');
    return exitCode(error);
  } finally { signal?.removeEventListener('abort', cancelled); }
}
