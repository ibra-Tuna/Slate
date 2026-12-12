import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiMessage, OllamaStreamChunk } from '../shared/bindings';
import type { CloudProvider } from '../store/slices/cloud';
import { cloudTargetFor, streamCloudReply } from './cloudClient';

const provider = (over: Partial<CloudProvider> = {}): CloudProvider => ({
  id: 'cp1', name: 'OpenAI', kind: 'openai', baseUrl: 'https://api.example/v1', apiKey: 'sk-test', models: ['m'], ...over,
});

const user = (content: string): ApiMessage => ({ role: 'user', content, images: [] });

function sse(chunks: string[]): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) { for (const s of chunks) c.enqueue(enc.encode(s)); c.close(); },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const collect = async (res: Response, target = provider()) => {
  vi.stubGlobal('fetch', vi.fn(async () => res));
  const out: OllamaStreamChunk[] = [];
  await streamCloudReply({ target: cloudTargetFor([target], 'cloud:cp1:m')!, messages: [user('hi')], signal: new AbortController().signal, push: c => out.push(c) });
  return out;
};

afterEach(() => vi.unstubAllGlobals());

describe('cloudClient', () => {
  it('resolves only configured providers', () => {
    expect(cloudTargetFor([provider()], 'cloud:cp1:m')?.model).toBe('m');
    expect(cloudTargetFor([provider({ apiKey: '' })], 'cloud:cp1:m')).toBeNull();
    expect(cloudTargetFor([provider()], 'llama3')).toBeNull();
  });

  it('streams OpenAI deltas split across reads and ends with usage', async () => {
    const chunks = await collect(sse([
      'data: {"choices":[{"delta":{"content":"Hel',
      'lo"}}]}\n\ndata: {"choices":[{"delta":{"content":" there"}}],"usage":{"prompt_tokens":4,"completion_tokens":2}}\n\n',
      'data: [DONE]\n\n',
    ]));
    expect(chunks.filter(c => c.type === 'textDelta').map(c => (c as { data: string }).data).join('')).toBe('Hello there');
    const done = chunks.at(-1);
    expect(done?.type).toBe('done');
    expect((done as { data: { promptEvalCount: number; evalCount: number } }).data).toMatchObject({ promptEvalCount: 4, evalCount: 2 });
  });

  it('reads Anthropic text and thinking deltas', async () => {
    const chunks = await collect(sse([
      'data: {"type":"message_start","message":{"usage":{"input_tokens":3}}}\n\n',
      'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hmm"}}\n\n',
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n',
      'data: {"type":"message_delta","usage":{"output_tokens":1}}\n\n',
    ]), provider({ kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' }));
    expect(chunks[0]).toEqual({ type: 'thinkingDelta', data: 'hmm' });
    expect(chunks[1]).toEqual({ type: 'textDelta', data: 'Hi' });
    expect((chunks.at(-1) as { data: { promptEvalCount: number } }).data.promptEvalCount).toBe(3);
  });

  it('turns an HTTP error body into a readable message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 })));
    await expect(streamCloudReply({
      target: cloudTargetFor([provider()], 'cloud:cp1:m')!, messages: [user('hi')],
      signal: new AbortController().signal, push: () => {},
    })).rejects.toMatchObject({ kind: 'Http', message: 'bad key' });
  });
});
