import type { ApiMessage, AppErrorView, ChatMessage, MessageBlock, MessageSource, TokenUsage, ToolCategory } from '../shared/bindings';

let seq = 0;
/** Locally unique id (messages and blocks are created in the webview, persisted by Rust). */
export function newId(prefix = 'm'): string {
  const rnd = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${(++seq).toString(36)}-${rnd}`;
}

export const nowIso = () => new Date().toISOString();

export function makeUserMessage(text: string, opts: { attachmentIds?: string[]; blocks?: MessageBlock[]; source?: MessageSource } = {}): ChatMessage {
  const blocks: MessageBlock[] = [...(opts.blocks ?? [])];
  if (text) blocks.push({ type: 'text', id: newId('b'), content: text });
  return {
    id: newId('u'), role: 'user', timestamp: nowIso(), model: null, blocks, tokenUsage: null,
    attachmentIds: opts.attachmentIds ?? [], status: 'complete', error: null, variants: [], activeVariant: 0,
    source: opts.source ?? 'typed',
  };
}

export function makeAssistantMessage(model: string | null): ChatMessage {
  return {
    id: newId('a'), role: 'assistant', timestamp: nowIso(), model, blocks: [], tokenUsage: null,
    attachmentIds: [], status: 'complete', error: null, variants: [], activeVariant: 0, source: 'typed',
  };
}

/** Text the message carries (Markdown source for assistant replies; the prompt as typed for users). */
export function messageText(m: ChatMessage): string {
  return m.blocks.filter(b => b.type === 'text').map(b => (b as { content: string }).content).join('\n\n').trim();
}

export function messageThinking(m: ChatMessage): string {
  return m.blocks.filter(b => b.type === 'thinking').map(b => (b as { content: string }).content).join('\n\n');
}

/** CHAT-10: what Copy puts on the clipboard: the Markdown source, never UI chrome. */
export const copyTextOf = messageText;

export function toolCategory(name: string): ToolCategory {
  if (/^mcp__/.test(name)) return 'mcp';
  if (/^(read_file|list_directory|grep_search|read_directory)$/.test(name)) return 'read';
  if (/^(create_folder|open_app|open_path|run_shell)$/.test(name)) return 'system';
  if (/(shell|terminal|command)/.test(name)) return 'shell';
  return 'edit';
}

/* ---------------------------------------------------------------------------------------
 * Variants (CHAT-11/12). `ChatMessage.variants` is a list of JSON snapshots, one per version
 * of the turn, and `activeVariant` indexes the one currently in `blocks`. An unversioned
 * message has `variants: []`. Assistant snapshots hold the reply; user snapshots (Edit &
 * resend) hold the prompt *and* the turns that followed it, so switching restores the branch.
 * ------------------------------------------------------------------------------------- */
export interface ReplySnapshot {
  blocks: MessageBlock[];
  tokenUsage: TokenUsage | null;
  model: string | null;
  status: ChatMessage['status'];
  error: AppErrorView | null;
  timestamp: string;
}
export interface PromptSnapshot { blocks: MessageBlock[]; attachmentIds: string[]; tail: ChatMessage[] }

export const variantCount = (m: ChatMessage) => Math.max(1, m.variants.length);

export function replySnapshot(m: ChatMessage): ReplySnapshot {
  return { blocks: m.blocks, tokenUsage: m.tokenUsage ?? null, model: m.model ?? null, status: m.status, error: m.error ?? null, timestamp: m.timestamp };
}

function parseSnapshot<T>(raw: string | undefined): T | null {
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}

/** Writes the visible reply back into its variant slot (after a stream ends). */
export function storeActiveReply(m: ChatMessage): ChatMessage {
  if (m.variants.length === 0) return m;
  const variants = m.variants.slice();
  variants[m.activeVariant] = JSON.stringify(replySnapshot(m));
  return { ...m, variants };
}

/**
 * Starts a new version of an assistant reply: the current one is kept (unless it failed:
 * failed replies are not kept as versions) and the message is reset for streaming.
 */
export function beginReplyVariant(m: ChatMessage, model: string | null): ChatMessage {
  let variants = m.variants.length ? m.variants.slice() : [JSON.stringify(replySnapshot(m))];
  if (m.variants.length) variants[m.activeVariant] = JSON.stringify(replySnapshot(m));
  if (m.status === 'error') variants.splice(m.variants.length ? m.activeVariant : 0, 1);
  const fresh: ReplySnapshot = { blocks: [], tokenUsage: null, model, status: 'complete', error: null, timestamp: nowIso() };
  variants = [...variants, JSON.stringify(fresh)];
  if (variants.length === 1) variants = [];
  return { ...m, ...fresh, variants, activeVariant: Math.max(0, variants.length - 1) };
}

export function switchReplyVariant(m: ChatMessage, idx: number): ChatMessage {
  if (idx < 0 || idx >= m.variants.length || idx === m.activeVariant) return m;
  const stored = storeActiveReply(m);
  const snap = parseSnapshot<ReplySnapshot>(stored.variants[idx]);
  if (!snap) return m;
  return { ...stored, ...snap, activeVariant: idx };
}

/** Edit & resend: keeps the old prompt and its later turns as a variant, returns the new message. */
export function beginPromptVariant(m: ChatMessage, tail: ChatMessage[], text: string): ChatMessage {
  const current: PromptSnapshot = { blocks: m.blocks, attachmentIds: m.attachmentIds, tail };
  const variants = m.variants.length ? m.variants.slice() : [''];
  variants[m.variants.length ? m.activeVariant : 0] = JSON.stringify(current);
  const keepNonText = m.blocks.filter(b => b.type !== 'text');
  const blocks: MessageBlock[] = [...keepNonText, ...(text ? [{ type: 'text' as const, id: newId('b'), content: text }] : [])];
  variants.push(JSON.stringify({ blocks, attachmentIds: m.attachmentIds, tail: [] } satisfies PromptSnapshot));
  return { ...m, blocks, variants, activeVariant: variants.length - 1, timestamp: nowIso() };
}

/** Switches a prompt variant: returns the message and the turns that belong after it. */
export function switchPromptVariant(m: ChatMessage, tail: ChatMessage[], idx: number): { message: ChatMessage; tail: ChatMessage[] } | null {
  if (idx < 0 || idx >= m.variants.length || idx === m.activeVariant) return null;
  const snap = parseSnapshot<PromptSnapshot>(m.variants[idx]);
  if (!snap) return null;
  const variants = m.variants.slice();
  variants[m.activeVariant] = JSON.stringify({ blocks: m.blocks, attachmentIds: m.attachmentIds, tail } satisfies PromptSnapshot);
  return { message: { ...m, blocks: snap.blocks, attachmentIds: snap.attachmentIds, variants, activeVariant: idx }, tail: snap.tail };
}

/* ---------------------------------------------------------------------------------------
 * Request history (ChatRequest.messages). Failed replies are left out; stopped replies keep
 * their partial text. Attachment ids ride along; Rust base64-encodes images at request time.
 * ------------------------------------------------------------------------------------- */
export function toApiMessages(history: readonly ChatMessage[]): ApiMessage[] {
  const out: ApiMessage[] = [];
  for (const m of history) {
    if (m.role === 'assistant') {
      if (m.status === 'error') continue;
      const content = messageText(m);
      const thinking = messageThinking(m);
      if (!content && !thinking) continue;
      out.push({ role: 'assistant', content, thinking: thinking || null, images: [], toolCalls: null, toolName: null });
    } else if (m.role === 'user') {
      out.push({ role: 'user', content: messageText(m), thinking: null, images: m.attachmentIds, toolCalls: null, toolName: null });
    }
  }
  return out;
}

/** Thread title from the first prompt (≤ 48 chars, one line). */
export function titleFrom(text: string): string {
  const clean = text.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return 'New session';
  return clean.length > 48 ? `${clean.slice(0, 47).trimEnd()}…` : clean;
}
