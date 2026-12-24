# Cloud providers

Last verified: 2026-12-13.

Slate can talk to any provider with an OpenAI-compatible chat API, plus Anthropic's native API.
The API key goes into your OS keychain (Windows Credential Manager, macOS Keychain, or Secret
Service); Slate's Rust core reads it when a turn starts, and the window only ever sees the last
four characters. There is no `secret_get` command.

What Slate sends for a cloud turn: the system prompt, your plain text messages, and the model
id. It does **not** send tools, tool history, or images to a cloud model yet; those stay with
local models. Replies stream through the same channel as Ollama, so token counts work the same.

## Endpoints

| Provider | Create a key | Base URL | Auth | Free option |
|---|---|---|---|---|
| OpenAI | https://platform.openai.com/api-keys | `https://api.openai.com/v1` | `Authorization: Bearer sk-...` | No, paid credits |
| Anthropic | https://console.anthropic.com/settings/keys | `https://api.anthropic.com/v1` | `x-api-key: sk-ant-...` + `anthropic-version: 2023-06-01` | No, paid credits |
| OpenRouter | https://openrouter.ai/keys | `https://openrouter.ai/api/v1` | `Authorization: Bearer sk-or-...` | Some `:free` models, rate-limited |
| Groq | https://console.groq.com/keys | `https://api.groq.com/openai/v1` | `Authorization: Bearer gsk_...` | Yes, see below |
| xAI | https://console.x.ai/ | `https://api.x.ai/v1` | `Authorization: Bearer xai-...` | No, paid credits |
| Custom | your server | any `http(s)` base ending in a version | usually `Authorization: Bearer` | Depends on the server |

`http` (not `https`) is accepted only for loopback hosts, so a local llama.cpp or vLLM server
works without TLS while a remote endpoint cannot send a key in clear text.

The provider catalog (`provider_catalog`) reports documented max context and capability metadata for known preset models and fills per-model limits from `/models` responses when the endpoint supplies them (OpenRouter, LiteLLM). Known limits feed `CloudTarget.providerMaxContext`; custom endpoints without metadata stay `null`.

Press **Fetch models** in Settings → Cloud to ask the endpoint for the ids it accepts; the same
call proves the stored key works. If the endpoint has no `/models` route, type one id per line
instead.

## Groq free plan

Groq's free plan does not include the Llama 3 models; those are Enterprise ("Contact Sales").
Free-plan text models, verified 2026-12-13:

- `openai/gpt-oss-20b`
- `openai/gpt-oss-120b`
- `openai/gpt-oss-safeguard-20b`
- `qwen/qwen3.8-27b`

The Groq preset in Slate ships all four. Rate limits are per organisation
(requests and tokens per minute/day); a `429` means you hit them, so wait before retrying.
Sources: https://console.groq.com/docs/models and https://console.groq.com/docs/rate-limits.

## OpenAI

Key page: https://platform.openai.com/api-keys. Keys start with `sk-` and are billed per
token against prepaid credits. Any chat model id works; newer reasoning models may reject some
sampling parameters, which Slate does not send.

## Anthropic

Key page: https://console.anthropic.com/settings/keys. Keys start with `sk-ant-`. Slate sends
`POST /v1/messages` with `x-api-key` and a fixed `anthropic-version: 2023-06-01` header.
Thinking deltas map onto the same thinking block local models use.

## OpenRouter

Key page: https://openrouter.ai/keys. Keys start with `sk-or-`. Use the provider's own model
ids (for example `openai/gpt-4o-mini`); models whose id ends in `:free` are rate-limited but do
not need credits.

## Custom OpenAI-compatible

Point the base URL at the server's version root (for example `http://localhost:8000/v1`). Slate
appends `/chat/completions` and `/models`. A key is optional for a local server; if you leave
it empty the Fetch button is disabled, so add a placeholder only if the server requires one.
