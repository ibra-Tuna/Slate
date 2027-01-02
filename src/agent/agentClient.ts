import { Channel } from '@tauri-apps/api/core';
import {
  commands,
  type AgentEvent, type AgentRunRequest, type ApiMessage, type ApprovalDecision, type AppErrorView, type ChatMessage, type MessageBlock, type MessageStatus, type OllamaStreamChunk,
} from '../shared/bindings';
import { applyChunks, type RunClock } from '../chat/applyChunks';
import { newId } from '../chat/messages';
import { createStreamController, type FrameScheduler } from '../chat/streamController';
import { persistConversation } from '../store/persistence';
import type { AppStore } from '../store/createAppStore';

/** Backend seam. Defaults call the generated bindings (agent_run / agent_abort / agent_resolve_approval). */
export interface AgentDeps {
  run: (request: AgentRunRequest, channel: Channel<AgentEvent>) => Promise<string>;
  cancel: (runId: string) => Promise<unknown>;
  respond: (runId: string, callId: string, decision: ApprovalDecision) => Promise<unknown>;
  makeChannel: () => Channel<AgentEvent>;
}

const defaultDeps: AgentDeps = {
  run: (request, channel) => commands.agentRun(request, channel),
  cancel: runId => commands.agentAbort(runId),
  respond: (runId, callId, decision) => commands.agentResolveApproval(runId, callId, decision),
  makeChannel: () => new Channel<AgentEvent>(),
};
let deps: AgentDeps = defaultDeps;
/** Test seam. */
export function setAgentDeps(next: Partial<AgentDeps> | null) { deps = next ? { ...defaultDeps, ...next } : defaultDeps; }

const upsertTool = (blocks: MessageBlock[], callId: string, patch: Partial<Extract<MessageBlock, { type: 'toolCall' }>>, init: () => MessageBlock): MessageBlock[] => {
  const i = blocks.findIndex(b => b.type === 'toolCall' && b.callId === callId);
  if (i < 0) return [...blocks, init()];
  return blocks.map((b, j) => (j === i && b.type === 'toolCall' ? { ...b, ...patch } : b));
};

const closeThinking = (blocks: MessageBlock[]): MessageBlock[] =>
  blocks.map(b => (b.type === 'thinking' && !b.isComplete ? { ...b, isComplete: true } : b));

/** Pure reducer for the non-stream agent events (stream chunks go through applyChunks). */
export function applyAgentEvent(m: ChatMessage, ev: Exclude<AgentEvent, { type: 'stream' }>): ChatMessage {
  const blocks = closeThinking(m.blocks);
  switch (ev.type) {
    case 'toolCall': {
      const d = ev.data;
      return { ...m, blocks: upsertTool(blocks, d.callId, { status: d.status, resolvedTarget: d.resolvedTarget ?? null, argumentsJson: d.argumentsJson },
        () => ({ type: 'toolCall', id: newId('b'), callId: d.callId, name: d.name, argumentsJson: d.argumentsJson, status: d.status, category: d.category, resolvedTarget: d.resolvedTarget ?? null })) };
    }
    case 'approvalRequired': {
      const d = ev.data;
      return { ...m, blocks: upsertTool(blocks, d.callId, { status: 'pendingApproval', resolvedTarget: d.resolvedTarget ?? null },
        () => ({ type: 'toolCall', id: newId('b'), callId: d.callId, name: d.name, argumentsJson: d.argumentsJson, status: 'pendingApproval', category: d.category, resolvedTarget: d.resolvedTarget ?? null })) };
    }
    case 'toolResult': {
      const d = ev.data;
      const withStatus = blocks.map(b => (b.type === 'toolCall' && b.callId === d.callId ? { ...b, status: b.status === 'denied' ? b.status : d.isError ? 'error' as const : 'completed' as const } : b));
      return { ...m, blocks: [...withStatus, { type: 'toolResult', id: newId('b'), callId: d.callId, output: d.output, isError: d.isError, truncated: d.truncated }] };
    }
    case 'fileChanged': {
      const r = ev.data;
      if (blocks.some(b => b.type === 'fileDiff' && b.changeId === r.id)) return { ...m, blocks };
      return { ...m, blocks: [...blocks, { type: 'fileDiff', id: newId('b'), changeId: r.id, filePath: r.filePath, preEditHash: r.preEditHash, hunks: r.hunks }] };
    }
    case 'stepLimitExceeded': return { ...m, blocks, status: 'error', error: { kind: 'StepLimitExceeded', message: `Stopped after ${ev.data.steps} tool steps.` } };
    case 'toolLoopDetected': return { ...m, blocks, status: 'error', error: { kind: 'ToolLoopDetected', message: `Repeated ${ev.data.name} call.` } };
    case 'checkpointFailed': return { ...m, blocks };
    case 'finished': return { ...m, blocks, status: ev.data.status, tokenUsage: ev.data.usage ?? m.tokenUsage };
    default: return { ...m, blocks };
  }
}

/**
 * Prior turns for `agent_run.history`: user turns with attachment ids, assistant text and
 * tool calls with their results as `role:"tool"` + `toolName`. Thinking is omitted; calls
 * without a result (aborted) and errored replies without content are dropped. Pass the visible
 * (active-variant) messages before the new prompt, never the in-flight reply.
 */
export function toAgentHistory(prior: readonly ChatMessage[]): ApiMessage[] {
  const out: ApiMessage[] = [];
  for (const m of prior) {
    if (m.role === 'user') {
      out.push({ role: 'user', content: textOf(m.blocks), thinking: null, images: m.attachmentIds, toolCalls: null, toolName: null });
      continue;
    }
    if (m.role !== 'assistant') continue;
    const results = new Map<string, string>();
    for (const b of m.blocks) if (b.type === 'toolResult') results.set(b.callId, b.output);
    let text = '';
    let calls: { callId: string; name: string; args: unknown }[] = [];
    const flush = () => {
      const done = calls.filter(c => results.has(c.callId));
      if (text || done.length) {
        out.push({ role: 'assistant', content: text, thinking: null, images: [], toolCalls: done.length ? done.map(c => ({ function: { name: c.name, arguments: c.args as never } })) : null, toolName: null });
        for (const c of done) out.push({ role: 'tool', content: results.get(c.callId)!, thinking: null, images: [], toolCalls: null, toolName: c.name });
      }
      text = ''; calls = [];
    };
    for (const b of m.blocks) {
      if (b.type === 'text') {
        if (calls.length) flush();
        text += (text ? '\n\n' : '') + b.content.trim();
      } else if (b.type === 'toolCall') {
        calls.push({ callId: b.callId, name: b.name, args: parseArgs(b.argumentsJson) });
      }
    }
    flush();
  }
  return out;
}

const textOf = (blocks: readonly MessageBlock[]) => blocks.filter(b => b.type === 'text').map(b => (b as { content: string }).content).join('\n\n').trim();
function parseArgs(json: string): unknown {
  try { const v: unknown = JSON.parse(json); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

export interface AgentRunParams {
  tabId: string; conversationId: string; messageId: string; model: string;
  userMessage: ApiMessage; history?: ApiMessage[]; mentions?: string[]; think?: AgentRunRequest['think'];
  planMode?: boolean;
  compaction?: { summary: string } | null;
  scheduler?: FrameScheduler; now?: () => number;
  onSettle: (status: MessageStatus, error: AppErrorView | null) => void;
}
export interface AgentHandle { cancel: () => void; readonly runId: Promise<string> }

const toErr = (err: unknown): AppErrorView => err && typeof err === 'object' && 'kind' in err
  ? { kind: String((err as { kind: unknown }).kind), message: String((err as { message?: unknown }).message ?? '') }
  : { kind: 'Internal', message: typeof err === 'string' ? err : 'Unexpected error' };

/** Starts `agent_run`: Channel<AgentEvent> -> message blocks, approvals and changes in the store. */
export function startAgentRun(store: AppStore, p: AgentRunParams): AgentHandle {
  const S = () => store.getState();
  const now = p.now ?? (() => Date.now());
  const clock: RunClock = { thinkingStartedAt: null };
  let settled = false;
  let stoppedByUser = false;
  let lastStreamError: AppErrorView | null = null;
  let id: string | null = null;

  const patch = (fn: (m: ChatMessage) => ChatMessage) => store.setState(st => {
    const msgs = st.messages[p.conversationId];
    const i = msgs?.findIndex(m => m.id === p.messageId) ?? -1;
    if (!msgs || i < 0) return {};
    const copy = msgs.slice();
    copy[i] = fn(msgs[i]!);
    return { messages: { ...st.messages, [p.conversationId]: copy } };
  });

  const ctl = createStreamController((chunks: OllamaStreamChunk[]) => {
    if (settled || stoppedByUser) return;
    const t = now();
    patch(m => applyChunks(m, chunks.filter(c => c.type !== 'done' && c.type !== 'error'), clock, t));
    const prev = S().streams[p.tabId];
    if (prev) S().setStream(p.tabId, { chunkCount: prev.chunkCount + chunks.length, lastChunkAt: t, firstTokenAt: prev.firstTokenAt ?? t });
  }, p.scheduler);

  const finish = (status: MessageStatus, error: AppErrorView | null) => {
    if (settled) return;
    ctl.flush();
    settled = true;
    ctl.dispose();
    if (stoppedByUser) return; // the chat layer already settled this reply as stopped
    if (id) S().clearApprovals(id);
    // The run id can resolve after an early `finished` frame; clear any cards tied to it.
    void runIdP.then(r => S().clearApprovals(r)).catch(() => {});
    p.onSettle(status, error);
  };

  const handle = (ev: AgentEvent) => {
    if (settled) return;
    // After Stop, ignore text and approvals but keep handling late file changes and tool
    // results until the run's `finished` frame arrives (CODE-105).
    if (stoppedByUser) {
      if (ev.type === 'fileChanged') {
        S().upsertChange(ev.data);
      } else if (ev.type === 'toolResult') {
        patch(m => applyAgentEvent(m, ev));
        void runIdP.then(runId => S().removeApproval(runId, ev.data.callId)).catch(() => {});
        // SURV-2: a finished tool result is a good checkpoint for the running answer.
        void persistConversation(store, p.conversationId);
      } else if (ev.type === 'finished') {
        settled = true;
        ctl.dispose();
      }
      return;
    }
    if (ev.type === 'stream') {
      ctl.push(ev.data);
      if (ev.data.type === 'error') lastStreamError = ev.data.data;
      // Agent runs stream one model round per tool step: each round ends with `done`, but the
      // run itself ends with the non-stream `finished` frame. Keep the buffer open for the next
      // round so the post-tool reply is not dropped.
      if (ev.data.type === 'done') ctl.reopen();
      return;
    }
    ctl.flush();
    patch(m => applyAgentEvent(m, ev));
    switch (ev.type) {
      case 'route': S().setRoute(p.tabId, ev.data); break;
      case 'approvalRequired': {
        const d = ev.data;
        if (S().planModeTabs[p.tabId]) {
          // Plan mode may have been enabled after this Build-mode run started; never show an
          // actionable card for a mutation while the tab is read-only.
          void runIdP.then(runId => {
            if (settled) return;
            void deps.respond(runId, d.callId, 'deny').catch(() => {});
          });
          break;
        }
        void runIdP.then(runId => {
          if (settled) return;
          S().addApproval({ runId, callId: d.callId, tabId: p.tabId, conversationId: p.conversationId, toolName: d.name, category: d.category,
            argumentsJson: d.argumentsJson, resolvedTarget: d.resolvedTarget ?? null, argv: d.argv ?? null, tainted: d.tainted, replacesExisting: d.replacesExisting ?? false,
            canAlways: d.canAlways ?? null, requestedAt: now() });
        });
        break;
      }
      // CODE-22: a failed checkpoint waits for the user. Reuse the approval card with a clear
      // Deny / Continue choice; AllowOnce tells Rust to continue without a restore point.
      case 'checkpointFailed': {
        const d = ev.data;
        void runIdP.then(runId => {
          if (settled) return;
          S().addApproval({ runId, callId: d.callId, tabId: p.tabId, conversationId: p.conversationId, toolName: 'checkpoint', category: 'edit',
            argumentsJson: '{}', resolvedTarget: null, argv: null, tainted: false, canAlways: false, checkpointFailed: true, checkpointReason: d.reason, requestedAt: now() });
        });
        break;
      }
      case 'toolResult':
        void runIdP.then(runId => S().removeApproval(runId, ev.data.callId));
        // SURV-2: save the running answer right after each tool result.
        void persistConversation(store, p.conversationId);
        break;
      case 'fileChanged': S().upsertChange(ev.data); break;
      case 'stepLimitExceeded': finish('error', { kind: 'StepLimitExceeded', message: `Stopped after ${ev.data.steps} tool steps.` }); break;
      case 'toolLoopDetected': finish('error', { kind: 'ToolLoopDetected', message: `Repeated ${ev.data.name} call.` }); break;
      case 'finished': finish(ev.data.status === 'error' ? 'error' : ev.data.status, ev.data.status === 'error' ? lastStreamError : null); break;
    }
  };

  const channel = deps.makeChannel();
  channel.onmessage = handle;
  const think = p.think == null || p.think === '' ? 'off' : p.think;
  const request: AgentRunRequest = { tabId: p.tabId, conversationId: p.conversationId, model: p.model, userMessage: p.userMessage, history: p.history ?? [], mentions: p.mentions ?? [], think, planMode: !!p.planMode, compaction: p.compaction ?? null };
  const runIdP = deps.run(request, channel).then(r => { id = r; return r; });
  runIdP.catch(err => { const e = toErr(err); finish(e.kind === 'StreamAborted' ? 'stopped' : 'error', e.kind === 'StreamAborted' ? null : e); });
  // `agent_run` that resolves without a `finished` frame still ends the turn.
  void runIdP.then(() => { /* the run continues until `finished` */ }, () => {});

  return {
    runId: runIdP,
    cancel() {
      // Chat settles the reply as stopped immediately. Keep listening for late fileChanged and
      // toolResult frames until `finished` (CODE-105), but stop text chunks and approvals.
      if (settled || stoppedByUser) return;
      stoppedByUser = true;
      ctl.dispose();
      const sendCancel = (runId: string) => {
        S().clearApprovals(runId);
        return deps.cancel(runId).catch(() => {});
      };
      // Send the abort synchronously once the run id is known so a follow-up barge-in turn cannot
      // race the old run's active slot and be rejected as Busy.
      if (id) {
        void sendCancel(id);
      } else {
        void runIdP.then(sendCancel).catch(() => {});
      }
    },
  };
}

/** Allow once / Deny / Always: remove the card only after Rust accepts the decision. */
export async function respondApproval(store: AppStore, runId: string, callId: string, decision: ApprovalDecision): Promise<void> {
  try {
    await deps.respond(runId, callId, decision);
    store.getState().removeApproval(runId, callId);
  } catch (error) {
    const message = error && typeof error === 'object' && 'message' in error
      ? String((error as { message: unknown }).message)
      : 'The approval could not be delivered.';
    store.getState().pushToast({
      message: `Could not send that approval: ${message || 'the run may have ended.'}`,
      tone: 'danger',
      ms: 7000,
    });
  }
}
