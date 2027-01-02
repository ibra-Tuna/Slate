import { Channel } from '@tauri-apps/api/core';
import { commands, type ApiMessage, type AppErrorView, type ChatMessage, type ChatRequest, type MessageBlock, type OllamaStreamChunk } from '../shared/bindings';
import type { PendingAttachment, QueuedMessage } from '../shared/uiTypes';
import type { AppStore } from '../store/createAppStore';
import { activeConversationId, messagesOf } from '../store/slices/chat';
import { composerOf } from '../store/slices/composer';
import { activeModelOf } from '../store/slices/models';
import { providerReady, cloudTargetFor, toCloudTarget } from './cloudTarget';
import { setPlanModeForTab } from './planMode';
import { isBusy, streamOf } from '../store/slices/stream';
import { flushPersistence, persistConversation } from '../store/persistence';
import { confirmOrUndo } from '../lib/confirmOrUndo';
import { copyText } from '../lib/clipboard';
import { applyChunks, isTerminal, type RunClock } from './applyChunks';
import {
  beginPromptVariant, beginReplyVariant, makeAssistantMessage, makeUserMessage, messageText, newId,
  storeActiveReply, switchPromptVariant, switchReplyVariant, titleFrom, toApiMessages,
} from './messages';
import { createStreamController, type FrameScheduler, type StreamController } from './streamController';
import { parseCloudModel, cloudModelId } from '../store/slices/cloud';
import { inspectorVisible } from '../store/slices/layout';
import { startAgentRun, toAgentHistory, type AgentHandle } from '../agent/agentClient';
import { thinkingSettingOf } from './thinking';
import { canAttachImages, canUseAgentTools } from './modelRoles';
import { cancelCompaction, compactedMessages, runCompaction, scheduleAutoCompaction } from './compactionCore';

export interface ChatDeps {
  streamChat: (request: ChatRequest, channel: Channel<OllamaStreamChunk>) => Promise<unknown>;
  abortStream: (tabId: string) => Promise<unknown>;
  makeChannel: () => Channel<OllamaStreamChunk>;
  scheduler?: FrameScheduler;
  now?: () => number;
  /** Delay before a queued follow-up goes out after a reply finishes (CHAT-8). */
  queueDelayMs?: number;
}

const defaultDeps: ChatDeps = {
  streamChat: (req, ch) => commands.streamChat(req, ch),
  abortStream: tabId => commands.abortStream(tabId),
  makeChannel: () => new Channel<OllamaStreamChunk>(),
};

interface Run {
  id: string;
  tabId: string;
  conversationId: string;
  messageId: string;
  ctl: StreamController;
  settled: boolean;
  agent?: AgentHandle;
}

/** Appended to the latest user message only for voice-mode turns (keeps the frozen system prompt intact). */
export const VOICE_TURN_GUIDANCE = 'Voice mode: reply in one or two short, direct sentences of plain spoken text. Be concrete and useful out loud. Never use emojis, Markdown, headings, lists, links or code blocks; describe code or file changes briefly instead of reading them aloud.';
const withVoiceGuidance = (message: ApiMessage): ApiMessage => ({
  ...message,
  content: message.content.trim() ? `${message.content}\n\n${VOICE_TURN_GUIDANCE}` : VOICE_TURN_GUIDANCE,
});

export interface SendInput {
  text?: string;
  attachments?: PendingAttachment[];
  source?: 'typed' | 'voice';
  mentions?: string[];
  /** Target conversation (voice stays bound to its owner even when another chat is active). */
  conversationId?: string;
}
export type SendResult = 'sent' | 'queued' | 'empty' | 'blocked';

/** Fenced block with a fence longer than any backtick run in the body. */
function fencedText(label: string, text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map(m => m.length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${label}\n${fence}text\n${text}\n${fence}`;
}

/** Maps an AppError kind to one cause the user can act on (§5.6 Error row). */
export function errorCopy(e: AppErrorView | null | undefined): { cause: string; action: string } {
  switch (e?.kind) {
    case 'OllamaUnavailable': return { cause: 'Ollama is not running', action: 'Retry' };
    case 'ModelNotFound': return { cause: 'Model not loaded', action: 'Retry' };
    case 'GpuBudget': return { cause: 'Not enough GPU memory for this model', action: 'Retry' };
    case 'Busy': return { cause: 'Another reply is still running in this tab', action: 'Retry' };
    case 'ToolLoopDetected': return { cause: 'Slate repeated the same tool call and was stopped', action: 'Continue anyway' };
    case 'StepLimitExceeded': return { cause: 'Reached the tool step limit for this turn', action: 'Continue anyway' };
    case 'Http': return { cause: 'The model connection failed', action: 'Retry' };
    default: return { cause: e?.message?.trim() || 'Something went wrong', action: 'Retry' };
  }
}

function toErrorView(err: unknown): AppErrorView {
  if (err && typeof err === 'object' && 'kind' in err) {
    const e = err as { kind: unknown; message?: unknown };
    return { kind: String(e.kind), message: typeof e.message === 'string' ? e.message : '' };
  }
  return { kind: 'Internal', message: typeof err === 'string' ? err : 'Unexpected error' };
}

const errorKindOf = (err: unknown) => (err && typeof err === 'object' && 'kind' in err ? String((err as { kind: unknown }).kind) : null);

/**
 * Chat orchestration (§5.8 stream state machine): sends, streams through
 * `Channel<OllamaStreamChunk>` + the rAF controller, stops, queues follow-ups, regenerates
 * into versions, continues stopped replies, edits, rewinds. Plain chat only; Task 3.1 adds
 * agent runs (`agent_run`) beside it.
 */
export const isOsActionText = (text: string) => /^\s*(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?(open|launch|start|create|make|mkdir|run|execute|install|uninstall|rename|move|copy|delete|remove)\b|\b(new (folder|directory))\b|\b(open|launch|start|create|make)\s+(the\s+|a\s+|an\s+)?(app|application|folder|directory|file|notepad|explorer|calculator|powershell|cmd|terminal)\b|^\s*(?:(?:can|could|would|will)\s+you\s+)?(list|show)\s+(the\s+|me\s+)?(files|folder|directory)\b/i.test(text);
const looksLikeOsAction = (m: Parameters<typeof messageText>[0]) => isOsActionText(messageText(m));

export function createChatController(store: AppStore, deps: Partial<ChatDeps> = {}) {
  const d: ChatDeps = { ...defaultDeps, ...deps };
  const now = d.now ?? (() => Date.now());
  const runs = new Map<string, Run>();
  const queueTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const S = () => store.getState();

  const save = (conversationId: string) => {
    if (S().conversationOf(conversationId)) void persistConversation(store, conversationId);
  };

  /* ---------------- runs ---------------- */

  function settle(run: Run, status: ChatMessage['status'], error: AppErrorView | null = null) {
    if (run.settled) return;
    run.settled = true;
    run.ctl.dispose();
    if (runs.get(run.tabId) === run) runs.delete(run.tabId);
    S().patchMessage(run.conversationId, run.messageId, m => {
      // A terminal chunk may already have set the final state.
      let next = m;
      if (status === 'stopped' && m.status !== 'error') next = applyChunks(m, [{ type: 'error', data: { kind: 'StreamAborted', message: '' } }], { thinkingStartedAt: null }, now());
      else if (status === 'error' && m.status !== 'error') next = { ...m, status: 'error', error };
      else if (status === 'complete' && m.status !== 'error' && m.status !== 'stopped') next = { ...m, status: 'complete' };
      // Stopped or failed: close thinking blocks and every open tool step (CODE-54, CODE-105).
      const closing = status === 'stopped' || status === 'error';
      next = {
        ...next,
        blocks: next.blocks.map(b => {
          if (b.type === 'thinking' && !b.isComplete) return { ...b, isComplete: true };
          if (closing && b.type === 'toolCall' && (b.status === 'running' || b.status === 'pendingApproval')) {
            return { ...b, status: b.status === 'pendingApproval' ? 'notRun' as const : 'stopped' as const };
          }
          return b;
        }),
      };
      return storeActiveReply(next);
    });
    const final = messagesOf(S(), run.conversationId).find(m => m.id === run.messageId);
    const activeStream = streamOf(S(), run.tabId);
    // A late chunk from an older run must never reset the stream of a newer run in this tab.
    if (activeStream.runId === run.id || activeStream.messageId === run.messageId) S().resetStream(run.tabId);
    // After Stop, a write may still have completed; refresh Review so the change is visible (CODE-105).
    if (status === 'stopped') {
      void commands.listChanges(run.tabId, null).then(list => S().setChanges(run.tabId, list), () => {});
    }
    // Refresh the thread summary (updatedAt / preview) once per turn.
    S().setMessages(run.conversationId, messagesOf(S(), run.conversationId));
    save(run.conversationId);
    settleQueue(run.tabId, run.conversationId, final?.status !== 'complete');
    if (status === 'complete') scheduleAutoCompaction(store, run.tabId, run.conversationId);
  }

  function startRun(tabId: string, conversationId: string, messageId: string, opts: { continuation?: boolean; forceAgent?: boolean; continueText?: string; mentions?: string[] } = {}) {
    const list = messagesOf(S(), conversationId);
    const idx = list.findIndex(m => m.id === messageId);
    const msg = list[idx];
    if (!msg) return;
    const mentions = opts.mentions ?? [];
    const model = msg.model ?? activeModelOf(S());
    const history = list.slice(0, opts.continuation || opts.forceAgent ? idx + 1 : idx);
    const rawCompaction = S().compactions[conversationId] ?? null;
    const compactedHistory = compactedMessages(history, rawCompaction);
    const historyForRequest = compactedHistory.messages;
    const compaction = compactedHistory.compaction ? { summary: compactedHistory.compaction.summary } : null;
    const clock: RunClock = { thinkingStartedAt: null };
    const runId = newId('run');
    const startedAt = now();

    const ctl = createStreamController(chunks => {
      if (run.settled) return;
      const t = now();
      // One store commit per frame (STREAM-1): message + stream counters together.
      store.setState(st => {
        const msgs = st.messages[conversationId];
        if (!msgs) return {};
        const i = msgs.findIndex(m => m.id === messageId);
        if (i < 0) return {};
        const copy = msgs.slice();
        copy[i] = applyChunks(msgs[i]!, chunks, clock, t);
        const prev = st.streams[tabId];
        const textArrived = chunks.some(c => c.type === 'textDelta' || c.type === 'thinkingDelta');
        return {
          messages: { ...st.messages, [conversationId]: copy },
          streams: prev ? { ...st.streams, [tabId]: { ...prev, chunkCount: prev.chunkCount + chunks.length, lastChunkAt: t, firstTokenAt: prev.firstTokenAt ?? (textArrived ? t : null) } } : st.streams,
        };
      });
      const last = chunks[chunks.length - 1]!;
      if (isTerminal(last)) {
        if (last.type === 'done') settle(run, 'complete');
        else if (last.type === 'error') settle(run, last.data.kind === 'StreamAborted' ? 'stopped' : 'error', last.data);
      }
    }, d.scheduler);
    const run: Run = { id: runId, tabId, conversationId, messageId, ctl, settled: false };
    runs.set(tabId, run);

    S().patchMessage(conversationId, messageId, m => ({ ...m, model, status: 'complete', error: null }));
    S().setRoute(tabId, null);
    S().setStream(tabId, { status: 'streaming', conversationId, messageId, runId, chunkCount: 0, startedAt, firstTokenAt: null, lastChunkAt: null, error: null });

    if (!model) {
      settle(run, 'error', { kind: 'ModelNotFound', message: 'No model is installed yet. Pull one in Settings → Models.' });
      return;
    }

    // A cloud model goes through Rust too (Task 5.3): same channel and abort path. The key
    // stays in the OS keychain, so the webview never sees it.
    const cloud = parseCloudModel(model) ? cloudTargetFor(S().cloud.providers, model) : null;
    if (parseCloudModel(model) && !cloud) {
      settle(run, 'error', { kind: 'Config', message: 'The cloud provider for this model has no API key. Add one in Settings → Cloud.' });
      return;
    }

    // Tool-capable model (native) or a role-provided directed tool caller: Rust runs the agent
    // loop and picks the tool-calling mode. Workspace tabs always use the agent; no-folder tabs
    // use it for OS action requests (create folder/open app/run…) so those execute instead of
    // printing instructions. Plain conversation in a no-folder tab keeps using fast chat (which
    // still carries the <env> OS context).
    const tab = S().tabs.find(t => t.id === tabId);
    const lastUser = [...history].reverse().find(m => m.role === 'user');
    const voiceTurn = lastUser?.source === 'voice';
    const actionRequest = !!lastUser && looksLikeOsAction(lastUser);
    const think = thinkingSettingOf(S().settings);
    // Agent continuations (stopped with tool calls, step limit, loop guard) include the partial
    // reply in history and use an explicit continuation prompt so the router keeps tools on
    // (CODE-5, CODE-50).
    if (!cloud && (opts.forceAgent || (!opts.continuation && lastUser && canUseAgentTools(S(), model) && (tab?.workspaceRoot || actionRequest)))) {
      const baseMessage: ApiMessage | undefined = opts.forceAgent && opts.continueText
        ? { role: 'user', content: opts.continueText, thinking: null, images: [], toolCalls: null, toolName: null }
        : (lastUser ? toApiMessages([lastUser]).slice(-1)[0] : undefined);
      const userMessage = baseMessage && voiceTurn ? withVoiceGuidance(baseMessage) : baseMessage;
      // Earlier turns (visible variants only); for a continuation the partial reply is included.
      const priorSource = opts.forceAgent
        ? list.slice(0, idx + 1)
        : list.slice(0, lastUser ? list.indexOf(lastUser) : idx);
      const priorCompacted = compactedMessages(priorSource, rawCompaction);
      const prior = toAgentHistory(priorCompacted.messages);
      if (userMessage) {
        run.agent = startAgentRun(store, {
          tabId, conversationId, messageId, model, userMessage, history: prior, think, now, scheduler: d.scheduler,
          mentions,
          compaction: priorCompacted.compaction ? { summary: priorCompacted.compaction.summary } : null,
          planMode: !!S().planModeTabs[tabId],
          onSettle: (status, error) => settle(run, status, error),
        });
        return;
      }
    }

    const channel = d.makeChannel();
    channel.onmessage = chunk => ctl.push(chunk);
    const request: ChatRequest = {
      tabId, conversationId, model,
      messages: (() => {
        const messages = toApiMessages(historyForRequest);
        if (!voiceTurn) return messages;
        for (let i = messages.length - 1; i >= 0; i -= 1) {
          if (messages[i]!.role === 'user') { messages[i] = withVoiceGuidance(messages[i]!); break; }
        }
        return messages;
      })(),
      contextLength: S().settings.contextLength,
      think,
      cloud: cloud ? toCloudTarget(cloud) : null,
      compaction,
    };
    const launch = (req: ChatRequest) => d.streamChat(req, channel).then(
      () => { if (!run.settled) { ctl.flush(); settle(run, 'complete'); } },
      err => {
        if (run.settled) return;
        ctl.flush();
        if (run.settled) return;
        if (errorKindOf(err) === 'StreamAborted') settle(run, 'stopped');
        else settle(run, 'error', toErrorView(err));
      },
    );
    // Plain and cloud chat still receive explicitly picked @file contents (FEAT-1).
    if (mentions.length > 0) {
      void (async () => {
        const extra: string[] = [];
        for (const path of mentions.slice(0, 8)) {
          try {
            const file = await commands.readFile(tabId, path, null, null);
            if (!file.binary) {
              const body = file.content.slice(0, 120_000);
              const note = `[Mentioned file: ${path}]${file.truncated || file.content.length > body.length ? ' (first 120,000 characters)' : ''}`;
              extra.push(fencedText(note, body));
            }
          } catch { /* missing or unreadable mention is skipped */ }
        }
        if (extra.length === 0) { await launch(request); return; }
        const messages = request.messages.slice();
        const lastIdx = messages.length - 1;
        if (lastIdx >= 0 && messages[lastIdx]!.role === 'user') {
          messages[lastIdx] = { ...messages[lastIdx]!, content: [messages[lastIdx]!.content, ...extra].filter(Boolean).join('\n\n') };
        }
        await launch({ ...request, messages });
      })().catch(err => {
        if (!run.settled) settle(run, 'error', toErrorView(err));
      });
    } else {
      void launch(request);
    }
  }

  /* ---------------- queue (CHAT-8) ---------------- */

  function settleQueue(tabId: string, conversationId: string, interrupted: boolean) {
    const q = composerOf(S(), tabId).queued;
    if (!q) return;
    if (interrupted || activeConversationId(S(), tabId) !== conversationId) { restoreQueued(tabId); return; }
    clearTimeout(queueTimers.get(tabId));
    queueTimers.set(tabId, setTimeout(() => {
      queueTimers.delete(tabId);
      const cur = composerOf(S(), tabId).queued;
      if (!cur || isBusy(streamOf(S(), tabId))) return;
      if (activeConversationId(S(), tabId) !== conversationId) { restoreQueued(tabId); return; }
      const r = send(tabId, { text: cur.text, attachments: cur.attachments, mentions: cur.mentions, source: cur.source });
      if (r === 'sent') S().setQueued(tabId, null);
      else if (r === 'empty') S().setQueued(tabId, null);
      else restoreQueued(tabId);
    }, d.queueDelayMs ?? 260));
  }

  /** Hands a queued follow-up back to the composer (Stop, error or thread switch never lose it). */
  function restoreQueued(tabId: string) {
    const q = composerOf(S(), tabId).queued;
    if (!q) return;
    clearTimeout(queueTimers.get(tabId));
    queueTimers.delete(tabId);
    const c = composerOf(S(), tabId);
    S().setQueued(tabId, null);
    S().setDraft(tabId, [q.text, c.draft].filter(Boolean).join('\n\n'));
    if (q.attachments.length) S().addAttachments(tabId, q.attachments);
    for (const m of q.mentions ?? []) S().addMention(tabId, m);
  }

  function queue(tabId: string, text: string, attachments: PendingAttachment[], mentions: string[] = [], conversationId?: string, source?: 'typed' | 'voice') {
    const prev = composerOf(S(), tabId).queued;
    const target = conversationId ?? activeConversationId(S(), tabId) ?? undefined;
    const q: QueuedMessage = prev
      ? { text: [prev.text, text].filter(Boolean).join('\n\n'), attachments: [...prev.attachments, ...attachments], queuedAt: prev.queuedAt, conversationId: prev.conversationId ?? target, mentions: [...new Set([...(prev.mentions ?? []), ...mentions])], source: prev.source ?? source }
      : { text, attachments, queuedAt: now(), conversationId: target, mentions, source: source ?? 'typed' };
    S().setQueued(tabId, q);
  }

  /* ---------------- public actions ---------------- */

  /* ---------------- compaction ---------------- */

  function availableModelIds(): string[] {
    const st = S();
    const local = st.models.map(m => m.name);
    const cloud = st.cloud.providers
      .filter(providerReady)
      .flatMap(p => p.models.map(m => cloudModelId(p.id, m)));
    return [...local, ...cloud];
  }

  function resolveModelArg(arg: string): string | null {
    const st = S();
    const ids = availableModelIds();
    if (ids.includes(arg)) return arg;
    const matches = st.cloud.providers
      .filter(providerReady)
      .flatMap(p => p.models
        .filter(m => m === arg || `${p.name} · ${m}` === arg)
        .map(m => cloudModelId(p.id, m)));
    return matches.length === 1 ? matches[0]! : null;
  }

  function send(tabId: string, input?: SendInput): SendResult {
    const fromComposer = !input || (input.text === undefined && input.attachments === undefined);
    const explicitConversationId = !fromComposer && input?.conversationId && S().convMeta[input.conversationId]
      ? input.conversationId
      : undefined;
    const comp = composerOf(S(), tabId);
    let rawText = (fromComposer ? comp.draft : input?.text ?? '').trim();
    const attachments = fromComposer ? comp.attachments : input?.attachments ?? [];
    const rawMentions = fromComposer ? (comp.mentions ?? []) : (input?.mentions ?? []);
    // Only explicitly picked paths still present in the draft are sent (FEAT-1).
    const mentions = rawMentions.filter(m => rawText.includes(`@${m}`));
    if (!rawText && attachments.length === 0) return 'empty';
    if (attachments.some(a => a.status !== 'ready')) return 'blocked';
    // A new user turn takes priority over an in-flight summarization for this tab.
    cancelCompaction(store, tabId);

    // Built-in slash actions reuse the composer without invoking an external skill host.
    const slash = !explicitConversationId && attachments.length === 0 ? /^\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(rawText) : null;
    if (slash) {
      const name = slash[1]!.toLowerCase();
      const arg = (slash[2] ?? '').trim();
      const clear = () => {
        if (fromComposer) {
          S().clearComposer(tabId);
          void flushPersistence(store);
        }
      };
      if (name === 'plan' && !arg) {
        const next = !S().planModeTabs[tabId];
        setPlanModeForTab(store, tabId, next);
        S().pushToast({ message: next ? 'Plan mode on: this tab is read-only; edits and commands are blocked.' : 'Plan mode off: Build mode restored.', tone: 'neutral' });
        clear();
        return 'sent';
      }
      if (name === 'review' && !arg) {
        S().setRightDrawerTab('changes', tabId);
        if (!inspectorVisible(S())) S().toggleInspector();
        clear();
        return 'sent';
      }
      if (name === 'model') {
        if (!arg) {
          const cur = activeModelOf(S()) ?? 'none';
          S().pushToast({ message: `Current model: ${cur}. Available: ${availableModelIds().join(', ') || 'none'}. Use /model <name>.`, tone: 'neutral', ms: 8000 });
        } else {
          const resolved = resolveModelArg(arg);
          if (resolved) {
            const fallback = S().settings.defaultModel ?? S().models[0]?.name ?? null;
            S().setTabModel(tabId, resolved === fallback ? null : resolved);
            S().pushToast({ message: `Model for this tab: ${resolved}`, tone: 'neutral' });
          } else {
            S().pushToast({ message: `Unknown model "${arg}". Available: ${availableModelIds().join(', ') || 'none'}.`, tone: 'danger', ms: 8000 });
          }
        }
        clear();
        return 'sent';
      }
      if ((name === 'compact' || name === 'new') && !arg) {
        if (isBusy(streamOf(S(), tabId))) {
          S().pushToast({ message: 'Stop the current reply before using that command.', tone: 'neutral' });
          return 'empty';
        }
        if (name === 'compact') {
          void runCompaction(store, tabId, 'manual');
        } else {
          S().newConversation(tabId);
          S().pushToast({ message: 'Started a new session.', tone: 'neutral' });
        }
        clear();
        return 'sent';
      }
      if (name === 'init') {
        if (S().planModeTabs[tabId]) {
          S().pushToast({ message: 'Turn off Plan mode before running /init.', tone: 'neutral' });
          clear();
          return 'sent';
        }
        const tab = S().tabs.find(t => t.id === tabId);
        if (!tab?.workspaceRoot) {
          S().pushToast({ message: 'Open a project folder before initializing AGENTS.md.', tone: 'neutral' });
          clear();
          return 'sent';
        }
        const base = 'Create an AGENTS.md file in this project folder. Document the repository structure, build and test commands, coding conventions, architecture notes, and safety rules. Keep it concise and accurate.';
        rawText = arg ? `${base}\n\nAdditional instructions: ${arg}` : base;
      }
    }

    const model = activeModelOf(S());
    const images = attachments.filter(a => a.kind === 'image');
    if (images.length && !canAttachImages(S(), model)) return 'blocked';
    if (isBusy(streamOf(S(), tabId))) {
      queue(tabId, rawText, attachments, mentions, explicitConversationId, input?.source);
      if (fromComposer) {
        S().clearComposer(tabId);
        void flushPersistence(store);
      }
      return 'queued';
    }

    // Pasted text and attached UTF-8 files ride along as fenced text after the prompt (FEAT-1).
    const pasted = attachments
      .filter(a => a.kind === 'pastedText' && a.text)
      .map(a => fencedText(`[Pasted text (${a.fileName})]`, a.text!));
    const fileTexts = attachments
      .filter(a => a.kind === 'file' && a.text != null)
      .map(a => fencedText(`[Attached file: ${a.fileName} (${a.mimeType})]`, a.text!)
        + (a.textTruncated ? `\n[Attachment text was truncated to the first ${a.text!.length.toLocaleString('en-US')} characters.]` : ''));
    // Ready binary file chips that carry no text still tell the model their name.
    const fileNotes = attachments
      .filter(a => a.kind === 'file' && a.text == null)
      .map(a => `[Attached file: ${a.fileName} (${a.mimeType})]`);
    const text = [rawText, ...pasted, ...fileTexts, ...fileNotes].filter(Boolean).join('\n\n');
    const blocks: MessageBlock[] = attachments
      .filter(a => a.kind !== 'pastedText')
      .map(a => ({ type: 'imageAttachment' as const, id: newId('b'), attachmentId: a.attachmentId ?? a.localId, fileName: a.fileName, mimeType: a.mimeType }));
    const imageIds = blocks
      .filter((b): b is Extract<MessageBlock, { type: 'imageAttachment' }> => b.type === 'imageAttachment' && b.mimeType.startsWith('image/'))
      .map(b => b.attachmentId);
    const conversationId = explicitConversationId ?? S().ensureConversation(tabId);
    const first = messagesOf(S(), conversationId).length === 0;
    const user = makeUserMessage(text, { blocks, attachmentIds: imageIds, source: input?.source });
    const assistant = makeAssistantMessage(model);
    S().appendMessages(conversationId, user, assistant);
    if (first) S().renameConversation(conversationId, titleFrom(rawText || attachments.map(a => a.fileName).join(', ')));
    if (fromComposer) {
      S().clearComposer(tabId);
      void flushPersistence(store);
    }
    save(conversationId);
    startRun(tabId, conversationId, assistant.id, { mentions });
    return 'sent';
  }

  /** Stop (Esc / Stop button): keeps the partial reply, marks it stopped. */
  function stop(tabId: string) {
    const run = runs.get(tabId);
    if (!run) return;
    S().setStream(tabId, { status: 'stopping' });
    if (run.agent) run.agent.cancel();
    else void d.abortStream(tabId).catch(() => {});
    settle(run, 'stopped');
  }

  function current(tabId: string) {
    const conversationId = activeConversationId(S(), tabId);
    return { conversationId, list: messagesOf(S(), conversationId) };
  }

  function stopThen(tabId: string, fn: () => void) {
    stop(tabId);
    fn();
  }

  /**
   * Regenerate / Try again: the reply becomes version N+1 of its turn (CHAT-11). Later turns are
   * kept with the old reply version and restored when switching back; ask first when they exist
   * (CODE-47).
   */
  async function regenerate(tabId: string, messageId: string): Promise<boolean> {
    if (isBusy(streamOf(S(), tabId))) return false;
    const { conversationId, list } = current(tabId);
    if (!conversationId) return false;
    const idx = list.findIndex(m => m.id === messageId);
    const msg = list[idx];
    if (!msg || msg.role !== 'assistant') return false;
    const later = list.slice(idx + 1);
    const apply = () => {
      if (S().compactions[conversationId]) S().setCompaction(conversationId, null);
      const next = beginReplyVariant(msg, activeModelOf(S()), later);
      S().setMessages(conversationId, [...list.slice(0, idx), next]);
      startRun(tabId, conversationId, msg.id);
    };
    if (later.length === 0) { apply(); return true; }
    const before = list;
    const restore = () => {
      S().setMessages(conversationId, before);
      save(conversationId);
    };
    return confirmOrUndo(store, {
      title: 'Regenerate this reply?',
      body: `The ${later.length === 1 ? 'message' : `${later.length} messages`} after it will be kept with the old reply version and hidden until you switch back to it.`,
      verb: 'Regenerate',
      doneMessage: 'Regenerating; the later turns stay with the previous version',
      run: apply,
      undo: () => { if (!isBusy(streamOf(S(), tabId))) restore(); else stopThen(tabId, restore); },
    });
  }

  /** Continue a stopped/failed reply in place, keeping agent tools when any were used (CODE-50). */
  function continueReply(tabId: string, messageId: string) {
    if (isBusy(streamOf(S(), tabId))) return;
    const { conversationId, list } = current(tabId);
    const msg = list.find(m => m.id === messageId);
    if (!conversationId || !msg || msg.role !== 'assistant' || (msg.status !== 'stopped' && msg.status !== 'error')) return;
    const idx = list.indexOf(msg);
    const original = [...list.slice(0, idx)].reverse().find(m => m.role === 'user');
    const originalText = original ? messageText(original) : '';
    const continuePrompt = `Continue this task from where you stopped: ${originalText || 'finish the current task'}`;
    const isContinueError = msg.error?.kind === 'StepLimitExceeded' || msg.error?.kind === 'ToolLoopDetected';
    if (msg.status === 'error' && isContinueError) {
      startRun(tabId, conversationId, messageId, { forceAgent: true, continueText: continuePrompt });
      return;
    }
    if (msg.status === 'error') { void regenerate(tabId, messageId); return; }
    const usedTools = msg.blocks.some(b => b.type === 'toolCall' || b.type === 'toolResult' || b.type === 'fileDiff');
    if (usedTools) {
      startRun(tabId, conversationId, messageId, { forceAgent: true, continueText: continuePrompt });
    } else {
      startRun(tabId, conversationId, messageId, { continuation: messageText(msg).length > 0 });
    }
  }

  function selectVariant(tabId: string, messageId: string, index: number) {
    if (isBusy(streamOf(S(), tabId))) return;
    const { conversationId, list } = current(tabId);
    if (!conversationId) return;
    const idx = list.findIndex(m => m.id === messageId);
    const msg = list[idx];
    if (!msg) return;
    if (msg.role === 'assistant') {
      const sw = switchReplyVariant(msg, index, list.slice(idx + 1));
      if (sw) {
        if (S().compactions[conversationId]) S().setCompaction(conversationId, null);
        S().setMessages(conversationId, [...list.slice(0, idx), sw.message, ...sw.tail]);
        save(conversationId);
      }
      return;
    }
    const sw = switchPromptVariant(msg, list.slice(idx + 1), index);
    if (sw) {
      if (S().compactions[conversationId]) S().setCompaction(conversationId, null);
      S().setMessages(conversationId, [...list.slice(0, idx), sw.message, ...sw.tail]);
      save(conversationId);
    }
  }

  /** Edit & resend a prompt; the old prompt and its replies stay as a version (CHAT-11). */
  function editAndResend(tabId: string, messageId: string, text: string) {
    if (isBusy(streamOf(S(), tabId))) return;
    const { conversationId, list } = current(tabId);
    if (!conversationId) return;
    const idx = list.findIndex(m => m.id === messageId);
    const msg = list[idx];
    if (!msg || msg.role !== 'user') return;
    const trimmed = text.trim();
    S().setEditing(null);
    if (!trimmed && msg.attachmentIds.length === 0 && !msg.blocks.some(b => b.type === 'imageAttachment')) return;
    if (trimmed === messageText(msg)) return;
    if (S().compactions[conversationId]) S().setCompaction(conversationId, null);
    const next = beginPromptVariant(msg, list.slice(idx + 1), trimmed);
    const assistant = makeAssistantMessage(activeModelOf(S()));
    S().setMessages(conversationId, [...list.slice(0, idx), next, assistant]);
    startRun(tabId, conversationId, assistant.id);
  }

  /** Rewind to a reply: removes only the later turns (CHAT-12), confirm or undo (CHAT-13). */
  async function rewind(tabId: string, messageId: string): Promise<boolean> {
    if (isBusy(streamOf(S(), tabId))) return false;
    const { conversationId, list } = current(tabId);
    if (!conversationId) return false;
    const idx = list.findIndex(m => m.id === messageId);
    if (idx < 0 || idx === list.length - 1) return false;
    const before = list;
    return confirmOrUndo(store, {
      title: 'Rewind to this reply?',
      body: `The ${list.length - idx - 1 === 1 ? 'turn' : `${list.length - idx - 1} messages`} after it will be removed.`,
      verb: 'Rewind',
      doneMessage: 'Rewound to this reply',
      run: () => {
        if (S().compactions[conversationId]) S().setCompaction(conversationId, null);
        S().setMessages(conversationId, list.slice(0, idx + 1));
        save(conversationId);
      },
      undo: () => { S().setMessages(conversationId, before); save(conversationId); },
    });
  }

  async function clearThread(tabId: string): Promise<boolean> {
    const { conversationId, list } = current(tabId);
    if (!conversationId || list.length === 0) return false;
    const before = list;
    return confirmOrUndo(store, {
      title: 'Clear this thread?',
      body: 'All messages in this conversation will be removed.',
      verb: 'Clear',
      doneMessage: 'Thread cleared',
      run: () => {
        if (isBusy(streamOf(S(), tabId))) stop(tabId);
        if (S().compactions[conversationId]) S().setCompaction(conversationId, null);
        S().setMessages(conversationId, []);
        save(conversationId);
      },
      undo: () => { S().setMessages(conversationId, before); save(conversationId); },
    });
  }

  async function copyMessage(message: ChatMessage): Promise<boolean> {
    return copyText(messageText(message));
  }

  function lastAssistant(tabId: string): ChatMessage | null {
    const { list } = current(tabId);
    return [...list].reverse().find(m => m.role === 'assistant' && messageText(m)) ?? null;
  }

  const sendQueuedNow = (tabId: string) => {
    const q = composerOf(S(), tabId).queued;
    if (!q) return;
    clearTimeout(queueTimers.get(tabId));
    queueTimers.delete(tabId);
    if (q.conversationId && activeConversationId(S(), tabId) !== q.conversationId) {
      restoreQueued(tabId);
      return;
    }
    S().setQueued(tabId, null);
    if (isBusy(streamOf(S(), tabId))) stop(tabId);
    // stop() restores a queued message to the composer only while one is queued; it was cleared above.
    const r = send(tabId, { text: q.text, attachments: q.attachments, mentions: q.mentions, source: q.source });
    if (r === 'blocked') S().setQueued(tabId, q);
  };

  function removeQueued(tabId: string) {
    const q = composerOf(S(), tabId).queued;
    if (!q) return;
    S().setQueued(tabId, null);
    S().pushToast({ message: 'Queued message removed', action: { label: 'Undo', run: () => { if (!composerOf(S(), tabId).queued) S().setQueued(tabId, q); } } });
  }

  /** Thread switch / new session: a queued follow-up goes back to the composer. */
  function onConversationChange(tabId: string) {
    cancelCompaction(store, tabId);
    if (!isBusy(streamOf(S(), tabId))) restoreQueued(tabId);
  }

  return {
    send, stop, regenerate, continueReply, selectVariant, editAndResend, rewind, clearThread,
    copyMessage, lastAssistant, sendQueuedNow, removeQueued, restoreQueued, onConversationChange,
    /** Test hook. */
    isRunning: (tabId: string) => runs.has(tabId),
  };
}

export type ChatController = ReturnType<typeof createChatController>;

const controllers = new WeakMap<AppStore, ChatController>();
/** One controller per store (the store is per app / per test). */
export function chatControllerFor(store: AppStore, deps?: Partial<ChatDeps>): ChatController {
  let c = controllers.get(store);
  if (!c) { c = createChatController(store, deps); controllers.set(store, c); }
  return c;
}
