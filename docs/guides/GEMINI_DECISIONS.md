# Gemini Decisions

Use `GeminiDecisionsProvider` or `gemini-decisions` with `gemini-decision-2`
(the default) or `gemini-decision-1`. The provider calls the Gemini Developer API's
`POST /v1beta/decisions` endpoint and returns native probabilities for yes/no,
choice and score questions. It uses REST directly and adds no runtime dependency.

## Credentials and configuration

Set `GEMINI_API_KEY` or `DECISION_BRIDGE_GEMINI_API_KEY` in the environment.
The prefixed name takes precedence when both are defined:

```dotenv
GEMINI_API_KEY=replace_with_your_gemini_api_key
```

Keep the populated environment file ignored. Omit `apiKeyEnv` to accept either
name. This profile pins Decision 1. Remove `model` to allow both generations.

```json
{
    "provider": "gemini-decisions",
    "model": "gemini-decision-1"
}
```

Provider constructors read those variables from the process environment at Google's
official origin. A server or Worker can supply its binding as the in-memory
`apiKey` option. Custom origins require an explicit key and do not inherit the
ambient Google credential. See [browser credential handling](BROWSER.md).

## Common SDK

```javascript
import { createBridge, GeminiDecisionsProvider, noul, choice, scoreLevels } from '@fayegram-ai/decision-bridge';

const bridge = createBridge({ provider: new GeminiDecisionsProvider() });
const result = await bridge.evaluate({
    state: { message: 'The headphones arrived broken.', orderValue: 80 },
    questions: {
        damaged: noul('Does the message report physical damage?'),
        action: choice('Choose the next action.', {
            replace: 'A damaged item should be replaced.',
            review: 'A person must review the request.',
        }),
        urgency: scoreLevels('Rate urgency.', [
            { label: 'routine', description: 'No immediate impact.' },
            { label: 'urgent', description: 'The product cannot be used.' },
        ]),
    },
});
console.log(result.answers, result.usage);
```

Structured state, instructions and criteria become JSON text. Common question IDs
and typed choice values are mapped to safe native IDs and restored in results;
callers retain boolean/string identity and original score legends. Native answer
confidence is preserved in `meta.geminiDecisions.answers`, including yes/no
confidence. The common yes/no answer remains `{ type: 'noul', noul }`.

Use `instructionParts` for ordered text or JSON question content. JSON parts become
text; question images are unsupported. Adjacent text blocks have no automatic
separator, so include spaces or newlines where the content needs them.

## Media

Common ordered input supports inline and remote media. In this example,
`pdfDataUrl` is a PDF data URL, and `recordingUrl` and `photoUrl` are HTTPS
references accessible to Google:

```javascript
const result = await bridge.evaluate({
    input: [
        { type: 'text', text: 'Inspect this document and recording.\n' },
        { type: 'document', dataUrl: pdfDataUrl },
        { type: 'audio', url: recordingUrl, mimeType: 'audio/ogg' },
        { type: 'image', url: photoUrl, mimeType: 'image/jpeg', resolution: 'ultra_high' },
    ],
    questions: { consistent: noul('Are the supplied materials consistent?') },
});
```

| Common input | Source and MIME contract |
| --- | --- |
| Image | Inline `dataUrl` or `url`. Gemini requires `mimeType` for a remote image. |
| Audio / video | Inline `dataUrl`, or `url` with `mimeType`. |
| Document | PDF `dataUrl` or `url`; the native MIME type is `application/pdf`. |

Each media part has exactly one source. New remote audio/video/document references
require HTTPS without URL credentials or fragments; signed query strings remain
unchanged. Google accepts existing Files API URIs and supported public/signed
HTTPS media references. Upload files and manage their processing status and
lifecycle through Google's [Files API](https://aistudio.google.com/docs/files)
before supplying their URIs. The SDK forwards references without fetching them or
uploading, listing or deleting files. Native Google media and token limits apply separately from
the SDK's client budgets.

Inline MIME types come from the data URL. Google-specific MIME support is checked
before dispatch. Common image `resolution` accepts `low`, `medium`, `high` or
`ultra_high`; video `resolution` accepts `low`, `medium` or `high`. Resolution applies to
inline and remote sources. Audio and question content reject this setting.
For a supported YouTube URL, use a remote video part with `mimeType: 'video/mp4'`.
Existing image `detail: 'low'` and `'high'` map to matching resolutions; `'auto'`
omits the setting. Use either `resolution` or a non-null `detail`, since specifying
both is invalid. Image `detail: 'original'` is unsupported; use
`resolution: 'ultra_high'` for Google's highest image resolution.

### PDF rendering

For either generation, a PDF can specify a rendering resolution and an inclusive
one-based page range. Omit a control to leave that decision to Google.

```javascript
const document = {
    type: 'document', dataUrl: pdfDataUrl, resolution: 'medium',
    pageOptions: { startPage: 2, endPage: 4, contentLayers: ['page_image', 'page_text'] },
};
```

Use `low`, `medium` or `high` for PDF resolution. Select rendered pages,
embedded text or both in `contentLayers`. In native content, use
`resolution` and `processing.page_options` with `start_page`,
`end_page` and `content_layers`. See [document processing](https://aistudio.google.com/docs/document-processing).

## Native API

```javascript
const provider = new GeminiDecisionsProvider();
const { decision, meta } = await provider.createDecision({
    input: [{ type: 'text', text: 'The replacement arrived intact.' }],
    questions: {
        intact: {
            type: 'noul',
            instructions: 'Did the replacement arrive intact?',
            criteria: {
                true_description: 'The item has no reported damage.',
                false_description: 'Damage or breakage is reported.',
            },
        },
    },
});
console.log(decision.answers.intact.confidence, decision.usage, meta.requestedModel);
```

Native input accepts a string, one content block or an array of blocks. Media
blocks use `data` for base64 bytes or `uri` for a reference, plus `mime_type`.
See Google's [MIME and resolution contracts](https://aistudio.google.com/docs/decisions-api#input).
Native question instructions are text-only. Yes/no criteria use optional
`true_description` and `false_description`; choices use a string-description map;
scores use an ordered array of nonempty descriptions.

Native request keys follow Google's documented rules: 1–64 ASCII letters,
digits, underscores or hyphens for question IDs, and bounded option keys without
surrounding whitespace, non-ASCII spaces, or Unicode Other-category characters
(control, format, surrogate, private-use and unassigned code points).
Choices and scores accept 2–255
options/levels; requests accept 1–1,000 questions within service context limits.
Google sorts native option keys by UTF-8 byte order and breaks exact ties by that
ordering. Common record choices preserve this ordering; typed choices retain
their declared order through padded internal IDs.

Both entry points validate responses and preserve returned probability values
without renormalizing them. Explicit blocked prompt feedback or a documented
safety rejection produces `MODEL_REFUSAL`. Invalid or missing answers fail the
response contract.

Decision 2 accepts yes/no probabilities from 0 through 1. Decision 1 uses
0.01 through 0.99. Both retain the native choice distribution and expected
score. Decision 2 score confidence accounts for the spread across levels.
Use the returned confidence directly. It can differ from the largest
individual probability.

## Metadata, models and limits

The common result uses the selected ID for `model` and sets
`meta.modelSource` to `'requested'`. If Google also returns a model name,
`meta.reportedModel` preserves it, including any `models/` prefix.
A recognized name for the other generation fails with `INVALID_RESPONSE`.
Use the bare ID, such as `gemini-decision-2`, for requests.

`meta.geminiDecisions.usage` retains Google's native modality counts.
Common `usage` exposes input tokens and zero output tokens. Native prompt
feedback is retained when supplied.

`bridge.listModels()` requests both model resources. If one lookup returns
403 or 404, the other can still supply a result. If neither is accessible,
listing fails. Each entry retains the original name as `resourceName`.
Listing and inference require account access independently of the local model
profile.

Transport request and response budgets default to 8 MiB. Set `maxRequestBytes`
explicitly for larger inputs, up to 160 MiB (167,772,160 bytes). This client budget
measures the complete serialized UTF-8 JSON body, including base64 expansion and
questions; it is independent of Google's media limits. Google documents 100 MB
of inline data and a separate 50 MB PDF limit. `maxResponseBytes` can be raised
independently through 64 MiB for large answer sets. For example:

```javascript
const provider = new GeminiDecisionsProvider({
    maxRequestBytes: 160 * 1024 * 1024,
    maxResponseBytes: 64 * 1024 * 1024,
});
```

Gemini request and response snapshots allow 1,000,000 JSON nodes with a maximum
nesting depth of 100. These client limits do not replace Google's context window.
Retries default to zero; explicit retries share the configured
deadline. Unsupported selectors, media formats and capabilities fail locally.
Google validates actual remote media, content safety, token limits and admission.

PDF resolution or page options select common result schema version 9.
Image or video resolution alone selects version 8. Documents, remote audio/video
or explicit remote MIME metadata without rendering controls use version 7.
Gemini supports neither boxes, native conversation/tool history, question media,
prompt caching nor Google hosted Batch API. The bridge's local batch and routing
APIs use ordinary Decisions requests. Extraction and Live are separate APIs.

## CLI

```text
decision-bridge init ./gemini --provider gemini-decisions
decision-bridge validate ./gemini/request.json --config ./gemini/decision.config.json
decision-bridge evaluate ./gemini/request.json --config ./gemini/decision.config.json --env-file .env
decision-bridge models --provider gemini-decisions --env-file .env
decision-bridge init ./gemini-native --provider gemini-decisions --native
```

Native evaluation and JSONL batches use `--native` explicitly. Routing registries
use the same provider selector and credential aliases. Offline validation and
routing inspection do not make inference requests.

See the [official API guide](https://aistudio.google.com/docs/decisions-api),
[Decision 1 model reference](https://aistudio.google.com/docs/models/gemini-decision-1),
[configuration reference](../reference/CONFIGURATION.md) and
[routing guide](ROUTING.md).
