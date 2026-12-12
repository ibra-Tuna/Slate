import type { ApiMessage, OllamaStreamChunk, TokenUsage } from '../shared/bindings';
import { parseCloudModel, type CloudProvider } from '../store/slices/cloud';

export interface CloudTarget { provider: CloudProvider; model: string }

/** Resolves a `cloud:<provider>:<model>` id against the configured providers. */
export function cloudTargetFor(providers: readonly CloudProvider[], id: string | null): CloudTarget | null {
  const parsed = parseCloudModel(id);
  if (!parsed) return null;
  const provider = providers.find(p => p.id === parsed.providerId);
  if (!provider || !provider.apiKey.trim()) return null;
  return { provider, model: parsed.model };
}

class CloudRequestError extends Error {
  kind = 'Http';
  constructor(message: string) { super(message); }
}

const endpoint = (p: CloudProvider, path: string) => `${p.baseUrl.replace(/\/+$/, '')}${path}`;

function headersFor(p: CloudProvider): Record<string, string> {
  if (p.kind === 'anthropic') {
    return {
      'content-type': 'application/json',
      'x-api-key': p.apiKey,
      'anthropic-version': '2023-06-01',
      // Anthropic blocks browser origins unless this header opts in.
      'anthropic-dangerous-direct-browser-access': 'true',
    };
  }
  return {
    'content-type': 'application/json',
    authorization: `Bearer ${p.apiKey}`,
  };
}

function bodyFor(target: CloudTarget, messages: ApiMessage[]): string {
  const chat = messages
    .filter(m => m.role === 'user' || m.role === 'assistant')
    .map(m => ({ role: m.role, content: m.content || '' }))
    .filter(m => m.content.trim().length > 0);
  if (target.provider.kind === 'anthropic') {
    return JSON.stringify({ model: target.model, max_tokens: 4096, messages: chat, stream: true });
  }
  return JSON.stringify({
    model: target.model,
    messages: chat,
    stream: true,
    stream_options: { include_usage: true },
  });
}

const usage = (prompt: number, completion: number): TokenUsage => ({
  promptEvalCount: prompt,
  evalCount: completion,
  totalDurationNs: 0,
  evalDurationNs: 0,
});

const asMessage = (e: unknown): string => {
  if (e && typeof e === 'object') {
    const o = e as { error?: { message?: unknown }; message?: unknown };
    if (o.error && typeof o.error.message === 'string') return o.error.message;
    if (typeof o.message === 'string') return o.message;
  }
  return 'The cloud provider rejected the request.';
};

/**
 * Streams a cloud reply as the same chunk union the Ollama path uses, so the transcript
 * reducer, stop button and token meter need no special cases. Tool use and images are not
 * sent; cloud replies are plain text (with thinking when the provider streams it).
 */
export async function streamCloudReply(opts: {
  target: CloudTarget;
  messages: ApiMessage[];
  signal: AbortSignal;
  push: (chunk: OllamaStreamChunk) => void;
}): Promise<void> {
  const { target, messages, signal, push } = opts;
  const p = target.provider;
  const url = endpoint(p, p.kind === 'anthropic' ? '/messages' : '/chat/completions');
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: headersFor(p), body: bodyFor(target, messages), signal });
  } catch (err) {
    if (signal.aborted) throw { kind: 'StreamAborted', message: '' };
    const raw = err instanceof Error ? err.message : '';
    throw new CloudRequestError(
      /failed to fetch|networkerror|load failed/i.test(raw)
        ? 'Could not reach the provider. Check the base URL and that the endpoint accepts browser requests.'
        : raw || 'Could not reach the provider.',
    );
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    let message = raw.slice(0, 300);
    try { message = asMessage(JSON.parse(raw)); } catch { /* plain text error */ }
    throw new CloudRequestError(message || `HTTP ${res.status}`);
  }
  if (!res.body) throw new CloudRequestError('The provider returned no stream.');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let promptTokens = 0;
  let completionTokens = 0;
  let stopped = false;

  const handle = (block: string) => {
    const data = block.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
    if (!data || data === '[DONE]') { if (data === '[DONE]') stopped = true; return; }
    let json: Record<string, unknown>;
    try { json = JSON.parse(data) as Record<string, unknown>; } catch { return; }
    if (p.kind === 'anthropic') {
      const type = json.type;
      if (type === 'content_block_delta') {
        const delta = (json.delta ?? {}) as { type?: string; text?: string; thinking?: string };
        if (delta.type === 'text_delta' && delta.text) push({ type: 'textDelta', data: delta.text });
        else if (delta.type === 'thinking_delta' && delta.thinking) push({ type: 'thinkingDelta', data: delta.thinking });
      } else if (type === 'message_start') {
        const u = (json.message as { usage?: { input_tokens?: number } } | undefined)?.usage;
        promptTokens = u?.input_tokens ?? 0;
      } else if (type === 'message_delta') {
        completionTokens = (json.usage as { output_tokens?: number } | undefined)?.output_tokens ?? 0;
      } else if (type === 'error') {
        throw new CloudRequestError(asMessage(json));
      }
      return;
    }
    const usageRaw = json.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
    if (usageRaw) {
      promptTokens = usageRaw.prompt_tokens ?? promptTokens;
      completionTokens = usageRaw.completion_tokens ?? completionTokens;
    }
    const choices = (json.choices ?? []) as { delta?: { content?: string; reasoning?: string } }[];
    const delta = choices[0]?.delta;
    if (delta?.reasoning) push({ type: 'thinkingDelta', data: delta.reasoning });
    if (delta?.content) push({ type: 'textDelta', data: delta.content });
  };

  try {
    while (!stopped) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let at: number;
      while ((at = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        handle(block);
      }
    }
  } catch (err) {
    if (signal.aborted) throw { kind: 'StreamAborted', message: '' };
    if (err instanceof CloudRequestError) throw err;
    throw new CloudRequestError(err instanceof Error ? err.message : 'The stream ended unexpectedly.');
  } finally {
    void reader.cancel().catch(() => {});
  }
  push({ type: 'done', data: usage(promptTokens, completionTokens) });
}
