import type { ChatMessage, MessageBlock, OllamaStreamChunk } from '../shared/bindings';
import { newId, toolCategory } from './messages';

/** Per-run state the pure reducer needs (thinking timing). */
export interface RunClock {
  thinkingStartedAt: number | null;
}

function completeThinking(blocks: MessageBlock[], clock: RunClock, now: number): MessageBlock[] {
  const last = blocks[blocks.length - 1];
  if (!last || last.type !== 'thinking' || last.isComplete) return blocks;
  const durationMs = clock.thinkingStartedAt != null ? Math.max(0, now - clock.thinkingStartedAt) : null;
  clock.thinkingStartedAt = null;
  return [...blocks.slice(0, -1), { ...last, isComplete: true, durationMs }];
}

/**
 * Applies a batch of stream chunks to the live assistant message in one pass (one store
 * commit per frame, STREAM-1). Terminal chunks set `status`; `done` *replaces* tokenUsage.
 */
export function applyChunks(m: ChatMessage, chunks: readonly OllamaStreamChunk[], clock: RunClock, now: number): ChatMessage {
  let blocks = m.blocks;
  let next: ChatMessage = m;
  for (const c of chunks) {
    switch (c.type) {
      case 'thinkingDelta': {
        const last = blocks[blocks.length - 1];
        if (last && last.type === 'thinking' && !last.isComplete) {
          blocks = [...blocks.slice(0, -1), { ...last, content: last.content + c.data }];
        } else {
          clock.thinkingStartedAt ??= now;
          blocks = [...blocks, { type: 'thinking', id: newId('b'), content: c.data, durationMs: null, isComplete: false }];
        }
        break;
      }
      case 'textDelta': {
        if (!c.data) break;
        blocks = completeThinking(blocks, clock, now);
        const last = blocks[blocks.length - 1];
        if (last && last.type === 'text') blocks = [...blocks.slice(0, -1), { ...last, content: last.content + c.data }];
        else blocks = [...blocks, { type: 'text', id: newId('b'), content: c.data.replace(/^\n+/, '') }];
        break;
      }
      case 'toolCallRequest': {
        blocks = completeThinking(blocks, clock, now);
        const { callId, name, argumentsJson } = c.data;
        blocks = [...blocks, { type: 'toolCall', id: newId('b'), callId, name, argumentsJson, status: 'running', category: toolCategory(name), resolvedTarget: null }];
        break;
      }
      case 'done':
        blocks = completeThinking(blocks, clock, now);
        next = { ...next, tokenUsage: c.data, status: 'complete', error: null };
        break;
      // CODE-26: tell the user when the oldest whole turns had to be left out of the request.
      case 'historyTrimmed': {
        const n = c.data.droppedTurns;
        const note = `_(${n} older ${n === 1 ? 'turn was' : 'turns were'} left out of the request to fit the model's context window.)_\n\n`;
        const firstText = blocks.findIndex(b => b.type === 'text');
        if (firstText !== 0) blocks = [{ type: 'text', id: newId('b'), content: note }, ...blocks];
        break;
      }
      case 'error':
        blocks = completeThinking(blocks, clock, now);
        next = c.data.kind === 'StreamAborted'
          ? { ...next, status: 'stopped', error: null }
          : { ...next, status: 'error', error: c.data };
        break;
    }
  }
  return blocks === m.blocks && next === m ? m : { ...next, blocks };
}

export const isTerminal = (c: OllamaStreamChunk) => c.type === 'done' || c.type === 'error';
