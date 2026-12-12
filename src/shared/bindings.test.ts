import { Channel } from '@tauri-apps/api/core';
import { describe, expect, it } from 'vitest';
import { emitToChannel, mockBackend } from '../test/ipc';
import { commands, type ChatRequest, type OllamaStreamChunk } from './bindings';

const request: ChatRequest = {
  tabId: 'tab-1',
  conversationId: 'c-1',
  model: 'qwen3:4b',
  messages: [{ role: 'user', content: 'hi', thinking: null, images: [], toolCalls: null, toolName: null }],
  contextLength: 32768,
  think: null,
};

describe('generated bindings (Task 0.2 Channel proof)', () => {
  it('streamChat passes a typed Channel and camelCase args', async () => {
    const calls = mockBackend({
      stream_chat: (args) => {
        emitToChannel<OllamaStreamChunk>(args.channel, [
          { type: 'textDelta', data: 'probe' },
          { type: 'done', data: { promptEvalCount: 1, promptEvalCachedCount: null, evalCount: 1, totalDurationNs: 10, evalDurationNs: 5 } },
        ]);
        return null;
      },
    });
    const received: OllamaStreamChunk[] = [];
    const channel = new Channel<OllamaStreamChunk>((m) => received.push(m));
    await commands.streamChat(request, channel);

    expect(calls[0]?.cmd).toBe('stream_chat');
    expect(calls[0]?.args.request).toEqual(request);
    expect(received.map((m) => m.type)).toEqual(['textDelta', 'done']);
  });

  it('abortStream sends tabId', async () => {
    const calls = mockBackend({ abort_stream: () => null });
    await commands.abortStream('tab-1');
    expect(calls[0]).toEqual({ cmd: 'abort_stream', args: { tabId: 'tab-1' } });
  });

  it('rejects with an AppError-shaped value', async () => {
    mockBackend({ abort_stream: () => Promise.reject({ kind: 'Busy', message: 'x' }) });
    await expect(commands.abortStream('t')).rejects.toEqual({ kind: 'Busy', message: 'x' });
  });
});
