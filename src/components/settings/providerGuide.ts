/**
 * Provider guide data (v0.2.0). Mirrors docs/PROVIDERS.md; update both together.
 *
 * Only free-plan Groq ids are listed: Llama 3.x moved to Groq's Enterprise plan, so a free
 * key cannot use them. Verified 2026-12-13 against console.groq.com/docs/models and
 * /docs/rate-limits.
 */
export interface ProviderGuideEntry {
  name: string;
  keyUrl: string;
  baseUrl: string;
  keyHint: string;
  auth: string;
  free: string;
}

export const PROVIDER_GUIDE_VERIFIED = '2026-12-13';

export const PROVIDER_GUIDE: ProviderGuideEntry[] = [
  {
    name: 'OpenAI',
    keyUrl: 'https://platform.openai.com/api-keys',
    baseUrl: 'https://api.openai.com/v1',
    keyHint: 'sk-\u2026',
    auth: 'Authorization: Bearer',
    free: 'Paid credits only',
  },
  {
    name: 'Anthropic',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    baseUrl: 'https://api.anthropic.com/v1',
    keyHint: 'sk-ant-\u2026',
    auth: 'x-api-key + anthropic-version: 2023-06-01',
    free: 'Paid credits only',
  },
  {
    name: 'OpenRouter',
    keyUrl: 'https://openrouter.ai/keys',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyHint: 'sk-or-\u2026',
    auth: 'Authorization: Bearer',
    free: 'Some :free models, rate-limited',
  },
  {
    name: 'Groq',
    keyUrl: 'https://console.groq.com/keys',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyHint: 'gsk_\u2026',
    auth: 'Authorization: Bearer',
    free: 'Free plan: openai/gpt-oss-20b, openai/gpt-oss-120b, openai/gpt-oss-safeguard-20b, qwen/qwen3.8-27b',
  },
  {
    name: 'xAI',
    keyUrl: 'https://console.x.ai/',
    baseUrl: 'https://api.x.ai/v1',
    keyHint: 'xai-\u2026',
    auth: 'Authorization: Bearer',
    free: 'Paid credits only',
  },
  {
    name: 'Custom OpenAI-compatible',
    keyUrl: '',
    baseUrl: 'http://localhost:8000/v1',
    keyHint: 'depends on the server',
    auth: 'usually Authorization: Bearer',
    free: 'Plain http is allowed on this machine only',
  },
];
