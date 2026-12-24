import type { OllamaStreamChunk } from '../shared/bindings';
import { isTerminal } from './applyChunks';

export interface FrameScheduler {
  request: (cb: () => void) => number;
  cancel: (id: number) => void;
}

const defaultScheduler: FrameScheduler = {
  request: cb => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => cb()) : (setTimeout(cb, 16) as unknown as number)),
  cancel: id => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id)),
};

export interface StreamController {
  /** Buffers a chunk; the buffer is committed once per animation frame. Terminal chunks commit at once. */
  push: (chunk: OllamaStreamChunk) => void;
  /** Commits whatever is buffered now. */
  flush: () => void;
  /** Drops the buffer and ignores further chunks (stop / thread switch). */
  dispose: () => void;
  /** Reopens a controller closed by a terminal chunk (multi-round agent streams). */
  reopen: () => void;
  readonly closed: boolean;
}

/**
 * Channel → rAF batch → store (§5.13, STREAM-1). `commit` receives every chunk that arrived
 * since the last frame, in order, so a burst of 300 deltas is one store update.
 */
export function createStreamController(
  commit: (chunks: OllamaStreamChunk[]) => void,
  scheduler: FrameScheduler = defaultScheduler,
): StreamController {
  let buffer: OllamaStreamChunk[] = [];
  let frame: number | null = null;
  let closed = false;

  const flush = () => {
    if (frame != null) { scheduler.cancel(frame); frame = null; }
    if (!buffer.length) return;
    const batch = buffer;
    buffer = [];
    commit(batch);
  };

  return {
    push(chunk) {
      if (closed) return;
      buffer.push(chunk);
      if (isTerminal(chunk)) {
        closed = true;
        flush();
        return;
      }
      if (frame == null) frame = scheduler.request(() => { frame = null; flush(); });
    },
    flush,
    dispose() {
      closed = true;
      buffer = [];
      if (frame != null) { scheduler.cancel(frame); frame = null; }
    },
    reopen() { closed = false; },
    get closed() { return closed; },
  };
}
