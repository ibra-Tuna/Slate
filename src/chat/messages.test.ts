import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../shared/bindings';
import { createAppStore } from '../store/createAppStore';
import { activeConversationId, messagesOf } from '../store/slices/chat';
import { createChatController } from './chatController';
import { beginPromptVariant, makeAssistantMessage, makeUserMessage, messageText, switchPromptVariant } from './messages';

const textOf = (m: ChatMessage) => m.blocks.filter(b => b.type === 'text').map(b => (b as { content: string }).content).join('');

describe('CODE-59: structured/deduplicated variant tails', () => {
  it('12 nested prompt edits stay under 100 KB and still switch versions', () => {
    // 12 questions and answers (~7 KB total).
    const question = 'Question about the component state and styling details? '.repeat(3);
    let list: ChatMessage[] = [];
    for (let i = 0; i < 12; i++) {
      list.push(makeUserMessage(`${question} #${i}`));
      const a = makeAssistantMessage('m');
      a.blocks = [{ type: 'text', id: `a${i}`, content: `Answer ${i}: ${'detail '.repeat(70)}` }];
      list.push(a);
    }
    // Edit prompts from the last question to the first.
    for (let i = 11; i >= 0; i--) {
      const idx = i * 2;
      const msg = list[idx]!;
      const tail = list.slice(idx + 1);
      const next = beginPromptVariant(msg, tail, `Edited question #${i}`);
      const assistant = makeAssistantMessage('m');
      assistant.blocks = [{ type: 'text', id: `e${i}`, content: `Edited answer ${i}: ${'detail '.repeat(70)}` }];
      list = [...list.slice(0, idx), next, assistant];
      expect(JSON.stringify(list).length).toBeLessThan(100 * 1024);
    }
    expect(JSON.stringify(list).length).toBeLessThan(100 * 1024);
    // Switching the oldest message back to version 0 restores its old prompt.
    const first = list[0]!;
    expect(first.variants.length).toBe(2);
    const restored = switchPromptVariant(first, list.slice(1), 0)!;
    expect(messageText(restored.message)).toContain('#0');
    expect(restored.tail.length).toBeGreaterThan(0);
  });
});

describe('CODE-47: regenerate keeps later turns in reply variants', () => {
  function harness() {
    const store = createAppStore();
    store.getState().updateSettings({ ui: { confirmDestructive: false } });
    const tabId = store.getState().addTab({ title: 'T' });
    store.getState().setModels([{ name: 'qwen3:4b', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
    let channel: { onmessage: (c: unknown) => void } | null = null;
    let finish!: () => void;
    const scheduler = { request: (cb: () => void) => { cb(); return 0; }, cancel: () => {} };
    const ctl = createChatController(store, {
      scheduler,
      makeChannel: () => ({ onmessage: () => {} }) as never,
      streamChat: (_req, ch) => {
        channel = ch as unknown as { onmessage: (c: unknown) => void };
        return new Promise(res => { finish = () => res(null); });
      },
      abortStream: async () => null,
      queueDelayMs: 0,
    });
    const emit = (...chunks: unknown[]) => chunks.forEach(c => channel!.onmessage(c));
    const done = { type: 'done', data: { promptEvalCount: 1, promptEvalCachedCount: 0, evalCount: 1, totalDurationNs: 1, evalDurationNs: 1 } };
    const msgs = () => messagesOf(store.getState(), activeConversationId(store.getState(), tabId));
    return { store, tabId, ctl, emit, finish, done, msgs };
  }

  it('three turns, regenerate the first, switch back to version 1 restores all six messages', async () => {
    const h = harness();
    for (const q of ['q1', 'q2', 'q3']) {
      h.ctl.send(h.tabId, { text: q });
      h.emit({ type: 'textDelta', data: `r-${q}` }, h.done);
    }
    expect(h.msgs().map(messageText)).toEqual(['q1', 'r-q1', 'q2', 'r-q2', 'q3', 'r-q3']);
    const firstReplyId = h.msgs()[1]!.id;
    await h.ctl.regenerate(h.tabId, firstReplyId);
    expect(h.msgs().map(messageText)).toEqual(['q1', '']);
    h.emit({ type: 'textDelta', data: 'r-new' }, h.done);
    expect(h.msgs().map(messageText)).toEqual(['q1', 'r-new']);
    h.ctl.selectVariant(h.tabId, firstReplyId, 0);
    expect(h.msgs().map(messageText)).toEqual(['q1', 'r-q1', 'q2', 'r-q2', 'q3', 'r-q3']);
    h.ctl.selectVariant(h.tabId, firstReplyId, 1);
    expect(h.msgs().map(messageText)).toEqual(['q1', 'r-new']);
    expect(textOf(h.msgs()[1]!)).toBe('r-new');
  });
});
