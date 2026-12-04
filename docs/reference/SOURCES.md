# Primary protocol sources

Use these official protocol and platform references when updating adapters or
adding supported features. See [testing](../development/TESTING.md) for local
checks and optional service checks.

| Subject | Official source |
| --- | --- |
| Node 22.16 JSON modules | https://nodejs.org/download/release/v22.16.0/docs/api/esm.html#json-modules |
| Node filesystem identities and atomic operations | https://nodejs.org/docs/latest-v22.x/api/fs.html |
| TypeSafe request/response API | https://docs.typesafe.ai/api |
| TypeSafe JavaScript examples | https://docs.typesafe.ai/sdk/javascript |
| Native model listing and aliases | https://docs.typesafe.ai/models |
| Jev image assets and experimental opt-in | https://docs.typesafe.ai/images |
| Jev bounding boxes | https://docs.typesafe.ai/primitives/box |
| Jev 1.14 release | https://typesafe.ai/blog/jev-1-14 |
| Jev nullable usage compatibility | https://docs.typesafe.ai/sdk/javascript/changelog |
| Choice decisions | https://docs.typesafe.ai/primitives/choice |
| Noul probabilities | https://docs.typesafe.ai/primitives/noul |
| Score rubric and weighted expectation | https://docs.typesafe.ai/primitives/score |
| Native confidence interpretation | https://docs.typesafe.ai/confidence |
| Gemini Decisions requests, media, questions and responses | https://aistudio.google.com/docs/decisions-api |
| Gemini Decision 1 model and limits | https://aistudio.google.com/docs/models/gemini-decision-1 |
| Gemini model metadata | https://aistudio.google.com/api-reference/models/get-model.md |
| OpenAI structured output modes | https://platform.openai.com/docs/guides/structured-outputs |
| OpenAI native Decisions guide | https://developers.openai.com/api/docs/guides/decisions |
| OpenAI Decisions request/response contract | https://developers.openai.com/api/reference/resources/decisions/methods/create |
| OpenAI Live Decisions guide | https://developers.openai.com/api/docs/guides/decisions-voice |
| OpenAI Live protocol | https://developers.openai.com/api/reference/resources/live/primary-websocket |
| OpenRouter structured output and routing | https://openrouter.ai/docs/guides/features/structured-outputs |
| Anthropic Messages, tools, usage, and stop reasons | https://platform.claude.com/docs/en/api/messages/create |
| Anthropic JSON-schema output | https://platform.claude.com/docs/en/build-with-claude/structured-outputs |
| Anthropic API versions | https://platform.claude.com/docs/en/api/versioning |
| Anthropic API 2026-10-21 migration | https://platform.claude.com/docs/en/api/migration-2026-10-21 |
| GitHub checkout action | https://github.com/actions/checkout |
| GitHub Node setup action | https://github.com/actions/setup-node |

## Cloudflare decision inference

- [Clef](https://developers.cloudflare.com/workers-ai/models/clef/) and [Clef-flash](https://developers.cloudflare.com/workers-ai/models/clef-flash/)
- [Clef-omni](https://developers.cloudflare.com/workers-ai/models/clef-omni/) and its [input](https://developers.cloudflare.com/workers-ai/models/clef-omni/schema-input.json) / [output](https://developers.cloudflare.com/workers-ai/models/clef-omni/schema-output.json) schemas
- [Clef serving, pricing, and multimodal announcement](https://blog.cloudflare.com/clef-faster-cheaper-multimodal/)
- [Hosted input schema](https://developers.cloudflare.com/workers-ai/models/clef/schema-input.json) and [output schema](https://developers.cloudflare.com/workers-ai/models/clef/schema-output.json)
- [REST and permissions](https://developers.cloudflare.com/ai-gateway/usage/rest-api/)
- [Binding implementation and cancellation](https://github.com/cloudflare/workerd/blob/main/src/cloudflare/internal/ai-api.ts)
- [Gateway binding methods and options](https://developers.cloudflare.com/ai-gateway/usage/worker-binding-methods/)
- [Capacity rejection](https://developers.cloudflare.com/workers-ai/features/reject-if-busy/)
- [Gateway request handling](https://developers.cloudflare.com/ai-gateway/configuration/request-handling/)
- [Gateway limits](https://developers.cloudflare.com/ai-gateway/reference/limits/), including cacheable request size
- [Workers AI errors](https://developers.cloudflare.com/workers-ai/platform/errors/)
- [Cloudflare-owned model implementation](https://huggingface.co/Cloudflare/clef-flash/blob/main/joint_schema_model.py), including output precision
- [Cloudflare-owned Omni implementation](https://huggingface.co/Cloudflare/clef-omni/blob/main/joint_schema_model.py), including grouped media and output precision

## Cloudflare extraction

- [Extraction concepts](https://developers.cloudflare.com/workers-ai/concepts/extraction-models/)
- [Clairic](https://developers.cloudflare.com/workers-ai/models/clairic/#parameters) and [Clairic Flash](https://developers.cloudflare.com/workers-ai/models/clairic-flash/#parameters) model schemas
- [Cloudflare's Clairic announcement](https://blog.cloudflare.com/open-clairic/) documents PDF input and the rendered page limit
- [Clairic request schema](https://developers.cloudflare.com/workers-ai/models/clairic/schema-input.json) and [response schema](https://developers.cloudflare.com/workers-ai/models/clairic/schema-output.json) for field constraints, media limits and native answer metadata

## Package and repository release

- [Scoped public npm packages](https://docs.npmjs.com/creating-and-publishing-scoped-public-packages/)
- [npm staged publishing](https://docs.npmjs.com/staged-publishing/) and [stage commands](https://docs.npmjs.com/cli/v12/commands/npm-stage/)
- [GitHub private vulnerability reporting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository)

## Native OpenRouter and Anthropic thread contracts

- [OpenRouter OpenAPI](https://openrouter.ai/openapi.json)
- [OpenRouter multimodal Decisions](https://openrouter.ai/docs/guides/community/multimodal-decisions)
- [OpenRouter Extractions](https://openrouter.ai/docs/guides/community/extractions)
- [Anthropic forced-tool restrictions](https://platform.claude.com/docs/en/api/errors#forced-tool-use-not-supported)
- [Anthropic authentication](https://platform.claude.com/docs/en/manage-claude/authentication)
- [Anthropic request limits](https://platform.claude.com/docs/en/api/overview#request-size-limits)
- [Anthropic message threads](https://platform.claude.com/docs/en/build-with-claude/message-threads)
