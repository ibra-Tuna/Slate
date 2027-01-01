import { describe, expect, it, vi } from 'vitest';
import type { Channel } from '@tauri-apps/api/core';
import { fireEvent, renderWithStore, screen, waitFor } from '../test/render';
import type { AgentEvent, FileChangeRecord } from '../shared/bindings';
import { createAppStore } from '../store/createAppStore';
import { makeAssistantMessage, makeUserMessage } from '../chat/messages';
import { ActivityTray } from '../components/chat/ActivityTray';
import { ToolApprovalCard } from '../components/chat/ToolApprovalCard';
import { applyAgentEvent, setAgentDeps, startAgentRun, toAgentHistory } from './agentClient';

const approval = (callId: string, over = {}) => ({
  runId: 'r1', callId, tabId: 't', conversationId: 'c', toolName: 'run_terminal_command', category: 'shell' as const,
  argumentsJson: '{}', resolvedTarget: '/home/dev/slate-demo', argv: ['npm', 'test', '--', 'src/a b.ts'], tainted: false, requestedAt: 1, ...over,
});

describe('ToolApprovalCard', () => {
  it('shows the absolute target and full argv', () => {
    const { container } = renderWithStore(<ToolApprovalCard approval={approval('a')} />);
    expect(screen.getByTestId('approval-target')).toHaveTextContent('/home/dev/slate-demo');
    expect(screen.getByTestId('approval-argv')).toHaveTextContent('npm test -- "src/a b.ts"');
    expect(container.querySelector('[data-approval="r1:a"]')).not.toBeNull();
  });

  it('Enter allows once, Esc denies, A allows for the session, only from the focused card', async () => {
    const respond = vi.fn(async () => null);
    setAgentDeps({ respond });
    const { store } = renderWithStore(<ToolApprovalCard approval={approval('a', { category: 'edit', toolName: 'edit_file' })} />);
    store.getState().addApproval(approval('a', { category: 'edit', toolName: 'edit_file' }));
    const card = screen.getByRole('group', { name: /Approval needed/ });
    card.focus();
    fireEvent.keyDown(card, { key: 'Enter' });
    expect(respond).toHaveBeenLastCalledWith('r1', 'a', 'allowOnce');
    fireEvent.keyDown(card, { key: 'a' });
    expect(respond).toHaveBeenLastCalledWith('r1', 'a', 'allowSession');
    fireEvent.keyDown(card, { key: 'Escape' });
    expect(respond).toHaveBeenLastCalledWith('r1', 'a', 'deny');
    // A key pressed inside a button does not trigger the card shortcut.
    respond.mockClear();
    fireEvent.keyDown(screen.getByRole('button', { name: /^Deny/ }), { key: 'a' });
    expect(respond).not.toHaveBeenCalled();
    // The card is removed after the core accepts the decision (failed responses keep it).
    await waitFor(() => expect(store.getState().approvals).toHaveLength(0));
    setAgentDeps(null);
  });

  it('keeps the approval card and reports a failure when the decision cannot be delivered', async () => {
    const respond = vi.fn(async () => { throw { kind: 'Busy', message: 'run ended' }; });
    setAgentDeps({ respond });
    const { store } = renderWithStore(<ToolApprovalCard approval={approval('fail', { category: 'edit', toolName: 'edit_file' })} />);
    store.getState().addApproval(approval('fail', { category: 'edit', toolName: 'edit_file' }));
    fireEvent.click(screen.getByRole('button', { name: /^Approve/ }));
    await waitFor(() => expect(store.getState().toasts.some(t => t.tone === 'danger')).toBe(true));
    expect(store.getState().approvals).toHaveLength(1);
    setAgentDeps(null);
  });

  it('offers Always only for safe opens and create_folder inside the workspace', () => {
    const store = createAppStore();
    const tabId = store.getState().addTab({ title: 'T', workspaceRoot: 'C:\\ws' });
    const open = renderWithStore(
      <ToolApprovalCard approval={approval('open', { tabId, toolName: 'open_path', category: 'system', resolvedTarget: 'C:\\Users\\dev\\a.txt', argv: null })} />,
      { store },
    );
    expect(screen.getByRole('button', { name: 'Always' })).toBeInTheDocument();
    open.unmount();
    const shell = renderWithStore(
      <ToolApprovalCard approval={approval('shell', { tabId, toolName: 'run_shell', category: 'system' })} />,
      { store },
    );
    expect(screen.queryByRole('button', { name: 'Always' })).toBeNull();
    shell.unmount();
    const outside = renderWithStore(
      <ToolApprovalCard approval={approval('out', { tabId, toolName: 'create_folder', category: 'system', resolvedTarget: 'C:\\Users\\dev\\Documents\\new', argv: null })} />,
      { store },
    );
    expect(screen.queryByRole('button', { name: 'Always' })).toBeNull();
    outside.unmount();
    renderWithStore(
      <ToolApprovalCard approval={approval('in', { tabId, toolName: 'create_folder', category: 'system', resolvedTarget: 'C:\\ws\\new', argv: null })} />,
      { store },
    );
    expect(screen.getByRole('button', { name: 'Always' })).toBeInTheDocument();
  });

  it('Enter in the composer is not captured by the card', () => {
    const respond = vi.fn(async () => null);
    setAgentDeps({ respond });
    renderWithStore(<><ToolApprovalCard approval={approval('a')} /><textarea aria-label="Message Slate" /></>);
    const box = screen.getByRole('textbox', { name: 'Message Slate' });
    const onEnter = vi.fn();
    box.addEventListener('keydown', onEnter);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onEnter).toHaveBeenCalled();
    expect(respond).not.toHaveBeenCalled();
    setAgentDeps(null);
  });
});

describe('ActivityTray', () => {
  it('shows approvals and Ctrl+Shift+A focuses the oldest card', async () => {
    const store = createAppStore();
    const tabId = store.getState().addTab({ title: 'T' });
    const a1 = approval('first', { tabId, requestedAt: 1 });
    const a2 = approval('second', { tabId, requestedAt: 2 });
    store.getState().addApproval(a1);
    store.getState().addApproval(a2);
    renderWithStore(<><ActivityTray /><ToolApprovalCard approval={a1} /><ToolApprovalCard approval={a2} /></>, { store });
    const tray = screen.getByTestId('activity-tray');
    expect(tray).toHaveTextContent('2 approvals');
    expect(screen.getByRole('button', { name: /Review/ })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'A', ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-approval="r1:first"]')));
  });
});

describe('agent events', () => {
  const rec: FileChangeRecord = { id: 'chg1', tabId: 't', conversationId: 'c', filePath: 'a.ts', snapshotPath: 's', preEditHash: 'h', timestamp: '', hunks: [] };
  it('builds tool call, result and diff blocks', () => {
    let m = makeAssistantMessage('m');
    m = applyAgentEvent(m, { type: 'approvalRequired', data: { callId: 'x', name: 'edit_file', category: 'edit', argumentsJson: '{}', resolvedTarget: '/r/a.ts', tainted: false } });
    expect(m.blocks[0]).toMatchObject({ type: 'toolCall', status: 'pendingApproval' });
    m = applyAgentEvent(m, { type: 'toolCall', data: { callId: 'x', name: 'edit_file', argumentsJson: '{}', category: 'edit', status: 'running' } });
    m = applyAgentEvent(m, { type: 'fileChanged', data: rec });
    m = applyAgentEvent(m, { type: 'toolResult', data: { callId: 'x', output: 'ok', isError: false, truncated: false } });
    expect(m.blocks.filter(b => b.type === 'toolCall')).toHaveLength(1);
    expect(m.blocks.find(b => b.type === 'toolCall')).toMatchObject({ status: 'completed' });
    expect(m.blocks.map(b => b.type)).toEqual(['toolCall', 'fileDiff', 'toolResult']);
  });

  it('startAgentRun stores route telemetry and clears approvals on cancel', async () => {
    const store = createAppStore();
    const tabId = store.getState().addTab({ title: 'T' });
    const conversationId = store.getState().ensureConversation(tabId);
    const msg = makeAssistantMessage('m');
    store.getState().appendMessages(conversationId, msg);
    let ch!: { onmessage: (e: AgentEvent) => void };
    const cancel = vi.fn(async () => null);
    setAgentDeps({ makeChannel: () => (ch = { onmessage: () => {} }) as unknown as Channel<AgentEvent>, run: async () => 'run7', cancel });
    const handle = startAgentRun(store, { tabId, conversationId, messageId: msg.id, model: 'm', userMessage: { role: 'user', content: 'hi', thinking: null, images: [], toolCalls: null, toolName: null }, onSettle: vi.fn() });
    const route = { route: 'tool' as const, source: 'router', mode: 'auto' as const, routerModel: 'slate-router', executor: 'slate-chat', toolModel: 'slate-tool', toolMode: 'directed' as const, tools: true, thinking: 'off' };
    ch.onmessage({ type: 'route', data: route });
    expect(store.getState().routes[tabId]).toEqual(route);
    store.getState().addApproval(approval('c1', { runId: 'run7', tabId }));
    await Promise.resolve(); await Promise.resolve();
    handle.cancel();
    await Promise.resolve(); await Promise.resolve();
    expect(cancel).toHaveBeenCalledWith('run7');
    expect(store.getState().approvals).toHaveLength(0);
    setAgentDeps(null);
  });

  it('startAgentRun routes approvals into the store and settles on finished', async () => {
    const store = createAppStore();
    const tabId = store.getState().addTab({ title: 'T' });
    const conversationId = store.getState().ensureConversation(tabId);
    const msg = makeAssistantMessage('m');
    store.getState().appendMessages(conversationId, msg);
    let ch!: { onmessage: (e: AgentEvent) => void };
    setAgentDeps({ makeChannel: () => (ch = { onmessage: () => {} }) as unknown as Channel<AgentEvent>, run: async () => 'run9', cancel: vi.fn(async () => null) });
    const settle = vi.fn();
    const frames: (() => void)[] = [];
    startAgentRun(store, { tabId, conversationId, messageId: msg.id, model: 'm', userMessage: { role: 'user', content: 'hi', images: [] }, onSettle: settle, scheduler: { request: cb => frames.push(cb), cancel: () => {} } });
    ch.onmessage({ type: 'approvalRequired', data: { callId: 'c1', name: 'edit_file', category: 'edit', argumentsJson: '{}', resolvedTarget: '/r/a.ts', tainted: true } });
    await Promise.resolve(); await Promise.resolve();
    expect(store.getState().approvals).toMatchObject([{ runId: 'run9', callId: 'c1', tainted: true, resolvedTarget: '/r/a.ts' }]);
    ch.onmessage({ type: 'finished', data: { status: 'complete', usage: null } });
    expect(settle).toHaveBeenCalledWith('complete', null);
    expect(store.getState().approvals).toHaveLength(0);
    setAgentDeps(null);
  });

  it('auto-denies approvals when the tab switched to Plan mode mid-run', async () => {
    const store = createAppStore();
    const tabId = store.getState().addTab({ title: 'T' });
    const conversationId = store.getState().ensureConversation(tabId);
    const msg = makeAssistantMessage('m');
    store.getState().appendMessages(conversationId, msg);
    store.getState().setPlanMode(tabId, true);
    let ch!: { onmessage: (e: AgentEvent) => void };
    const respond = vi.fn(async () => null);
    setAgentDeps({ makeChannel: () => (ch = { onmessage: () => {} }) as unknown as Channel<AgentEvent>, run: async () => 'run-plan', cancel: vi.fn(async () => null), respond });
    startAgentRun(store, { tabId, conversationId, messageId: msg.id, model: 'm', userMessage: { role: 'user', content: 'hi', images: [] }, onSettle: vi.fn() });
    ch.onmessage({ type: 'approvalRequired', data: { callId: 'c1', name: 'edit_file', category: 'edit', argumentsJson: '{}', resolvedTarget: '/r/a.ts', tainted: false } });
    await Promise.resolve(); await Promise.resolve();
    expect(store.getState().approvals).toHaveLength(0);
    expect(respond).toHaveBeenCalledWith('run-plan', 'c1', 'deny');
    setAgentDeps(null);
  });

  it('keeps receiving stream rounds after a tool step ends with done', async () => {
    const store = createAppStore();
    const tabId = store.getState().addTab({ title: 'T' });
    const conversationId = store.getState().ensureConversation(tabId);
    const msg = makeAssistantMessage('m');
    store.getState().appendMessages(conversationId, msg);
    let ch!: { onmessage: (e: AgentEvent) => void };
    setAgentDeps({ makeChannel: () => (ch = { onmessage: () => {} }) as unknown as Channel<AgentEvent>, run: async () => 'run10', cancel: vi.fn(async () => null) });
    const settle = vi.fn();
    startAgentRun(store, { tabId, conversationId, messageId: msg.id, model: 'm', userMessage: { role: 'user', content: 'hi', images: [] }, onSettle: settle });
    const done = { type: 'done' as const, data: { promptEvalCount: 1, promptEvalCachedCount: 0, evalCount: 1, totalDurationNs: 1, evalDurationNs: 1 } };
    ch.onmessage({ type: 'stream', data: { type: 'toolCallRequest', data: { callId: 'c1', name: 'read_file', argumentsJson: '{"path":"a.ts"}' } } });
    ch.onmessage({ type: 'stream', data: done });
    ch.onmessage({ type: 'toolCall', data: { callId: 'c1', name: 'read_file', argumentsJson: '{"path":"a.ts"}', category: 'read', resolvedTarget: '/r/a.ts', status: 'running' } });
    ch.onmessage({ type: 'toolResult', data: { callId: 'c1', output: 'hello', isError: false, truncated: false } });
    ch.onmessage({ type: 'stream', data: { type: 'textDelta', data: 'The file says hello.' } });
    ch.onmessage({ type: 'stream', data: done });
    ch.onmessage({ type: 'finished', data: { status: 'complete', usage: null } });
    const blocks = store.getState().messages[conversationId]!.find(m => m.id === msg.id)!.blocks;
    expect(blocks.some(b => b.type === 'text' && b.content === 'The file says hello.')).toBe(true);
    expect(settle).toHaveBeenCalledWith('complete', null);
    setAgentDeps(null);
  });
});

describe("toAgentHistory", () => {
  const reply = () => {
    const m = makeAssistantMessage("m");
    m.blocks = [
      { type: "thinking", id: "t", content: "secret thoughts", isComplete: true },
      { type: "text", id: "x1", content: "reading" },
      { type: "toolCall", id: "c1", callId: "k1", name: "read_file", argumentsJson: "{\"path\":\"a.ts\"}", status: "completed", category: "read" },
      { type: "toolResult", id: "r1", callId: "k1", output: "let a = 1;", isError: false, truncated: false },
      { type: "toolCall", id: "c2", callId: "k2", name: "edit_file", argumentsJson: "{}", status: "error", category: "edit" },
      { type: "text", id: "x2", content: "done" },
    ];
    return m;
  };

  it("keeps order, drops thinking and unanswered calls, names tool results", () => {
    const u = makeUserMessage("hi", { attachmentIds: ["img1"] });
    const h = toAgentHistory([u, reply(), makeUserMessage("next")]);
    expect(h.map(m => [m.role, m.content, m.toolName ?? null])).toEqual([
      ["user", "hi", null], ["assistant", "reading", null], ["tool", "let a = 1;", "read_file"],
      ["assistant", "done", null], ["user", "next", null],
    ]);
    expect(h[0]!.images).toEqual(["img1"]);
    expect(h[1]!.toolCalls).toEqual([{ function: { name: "read_file", arguments: { path: "a.ts" } } }]);
    expect(h.every(m => !m.thinking)).toBe(true);
  });

  it("sends history with the request and never the in-flight reply", async () => {
    const store = createAppStore();
    const tabId = store.getState().addTab({ title: "T" });
    const conversationId = store.getState().ensureConversation(tabId);
    const run = vi.fn(async () => "run1");
    setAgentDeps({ makeChannel: () => ({ onmessage: () => {} }) as unknown as Channel<AgentEvent>, run, cancel: vi.fn(async () => null) });
    const history = toAgentHistory([makeUserMessage("a"), reply()]);
    startAgentRun(store, { tabId, conversationId, messageId: "m", model: "m", userMessage: { role: "user", content: "b", thinking: null, images: [], toolCalls: null, toolName: null }, history, onSettle: vi.fn() });
    const req = (run.mock.calls[0] as unknown as [{ history: unknown[]; userMessage: { content: string } }])[0];
    expect(req.history).toHaveLength(history.length);
    expect(req.userMessage.content).toBe("b");
    setAgentDeps(null);
  });
});
