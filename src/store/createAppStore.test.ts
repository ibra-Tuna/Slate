import { createAppStore } from './createAppStore';
import { drawerVisible, inspectorVisible, panelMode } from './slices/layout';

describe('createAppStore', () => {
  it('add two tabs, close one → length 1 and the active tab falls back', () => {
    const store = createAppStore();
    const a = store.getState().addTab({ title: 'A' });
    const b = store.getState().addTab({ title: 'B' });
    expect(store.getState().activeTabId).toBe(b);
    store.getState().closeTab(b);
    expect(store.getState().tabs).toHaveLength(1);
    expect(store.getState().activeTabId).toBe(a);
  });

  it('closing a background tab keeps the active one; closing the last opens a fresh tab', () => {
    const store = createAppStore();
    const a = store.getState().addTab({ title: 'A' });
    const b = store.getState().addTab({ title: 'B' });
    store.getState().closeTab(a);
    expect(store.getState().activeTabId).toBe(b);
    store.getState().closeTab(b);
    expect(store.getState().tabs).toHaveLength(1);
    expect(store.getState().tabs[0]!.id).not.toBe(b);
    expect(store.getState().activeTabId).toBe(store.getState().tabs[0]!.id);
  });

  it('stores are isolated factories', () => {
    const one = createAppStore();
    one.getState().addTab();
    expect(createAppStore().getState().tabs).toHaveLength(0);
  });

  it('cycles tabs in both directions', () => {
    const store = createAppStore();
    const ids = ['A', 'B', 'C'].map(t => store.getState().addTab({ title: t }));
    store.getState().cycleTab(1);
    expect(store.getState().activeTabId).toBe(ids[0]);
    store.getState().cycleTab(-1);
    expect(store.getState().activeTabId).toBe(ids[2]);
  });

  it('debounces settings persistence (300 ms) and sends the merged settings', () => {
    vi.useFakeTimers();
    const persistSettings = vi.fn();
    const store = createAppStore({ backend: { persistSettings } });
    store.getState().setAppearance({ theme: 'sand' });
    store.getState().updateSettings({ ui: { showHints: false } });
    expect(persistSettings).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(persistSettings).toHaveBeenCalledTimes(1);
    const sent = persistSettings.mock.calls[0]![0];
    expect(sent.appearance.theme).toBe('sand');
    expect(sent.appearance.density).toBe('comfortable');
    expect(sent.ui.showHints).toBe(false);
    vi.useRealTimers();
  });

  it('docked panels live in settings.ui; ≤1060px they become one overlay at a time', () => {
    const store = createAppStore({ state: { viewportWidth: 1440 } });
    expect(panelMode(store.getState())).toBe('docked');
    expect(drawerVisible(store.getState())).toBe(true);
    store.getState().toggleDrawer();
    expect(store.getState().settings.ui.drawerOpen).toBe(false);

    store.getState().setViewportWidth(900);
    expect(panelMode(store.getState())).toBe('overlay');
    expect(drawerVisible(store.getState())).toBe(false);
    store.getState().toggleDrawer();
    expect(store.getState().overlayPanel).toBe('drawer');
    store.getState().toggleInspector();
    expect(store.getState().overlayPanel).toBe('inspector');
    expect(drawerVisible(store.getState())).toBe(false);
    expect(inspectorVisible(store.getState())).toBe(true);
    store.getState().setViewportWidth(1300);
    expect(store.getState().overlayPanel).toBeNull();
  });

  it('auto-collapses the drawer with a toast when the inspector would squeeze the chat below 420px', () => {
    const store = createAppStore({ state: { viewportWidth: 1100 } });
    store.getState().setDrawerWidth(400);
    store.getState().toggleInspector();
    const s = store.getState();
    expect(s.settings.ui.inspectorOpen).toBe(true);
    expect(s.settings.ui.drawerOpen).toBe(false);
    expect(s.toasts[0]?.message).toBe('Threads hidden to make room · Ctrl+B');
  });

  it('fits both docked panels only when the centre keeps its 420px minimum', () => {
    // 512px chrome + 272px drawer + 344px inspector = 1128px.
    const narrow = createAppStore({ state: { viewportWidth: 1120 } });
    narrow.getState().toggleInspector();
    expect(narrow.getState().settings.ui.drawerOpen).toBe(false);
    expect(narrow.getState().settings.ui.inspectorOpen).toBe(true);

    const wide = createAppStore({ state: { viewportWidth: 1140 } });
    wide.getState().toggleInspector();
    expect(wide.getState().settings.ui.drawerOpen).toBe(true);
    expect(wide.getState().settings.ui.inspectorOpen).toBe(true);
  });

  it('drops the drawer when a resize leaves no room for both docked panels', () => {
    const store = createAppStore({ state: { viewportWidth: 1300 } });
    store.getState().toggleInspector();
    expect(store.getState().settings.ui.inspectorOpen).toBe(true);
    store.getState().setViewportWidth(1100);
    expect(store.getState().settings.ui.inspectorOpen).toBe(true);
    expect(store.getState().settings.ui.drawerOpen).toBe(false);
  });

  it('keeps drag widths local until the splitter commits', () => {
    const store = createAppStore();
    store.getState().setDrawerWidth(360, false);
    expect(store.getState().drawerWidth).toBe(360);
    expect(store.getState().settings.ui.drawerWidth).toBe(280);
    store.getState().setDrawerWidth(360);
    expect(store.getState().settings.ui.drawerWidth).toBe(360);
  });

  it('restores persisted panel widths with hydrateLayout', () => {
    const store = createAppStore();
    store.getState().hydrateSettings({
      ...store.getState().settings,
      ui: { ...store.getState().settings.ui, drawerWidth: 360, inspectorWidth: 400, terminalHeight: 200 },
    });
    store.getState().hydrateLayout();
    expect(store.getState().drawerWidth).toBe(360);
    expect(store.getState().inspectorWidth).toBe(400);
    expect(store.getState().terminalHeight).toBe(200);
  });

  it('openPane switches panes and toggles closed on the active pane', () => {
    const store = createAppStore({ state: { viewportWidth: 1440 } });
    store.getState().openPane('files', { toggle: true });
    expect(store.getState().settings.ui.leftPane).toBe('files');
    expect(drawerVisible(store.getState())).toBe(true);
    store.getState().openPane('files', { toggle: true });
    expect(drawerVisible(store.getState())).toBe(false);
    store.getState().openPane('history');
    expect(drawerVisible(store.getState())).toBe(true);
  });

  it('clamps splitter sizes and null resets to the token default', () => {
    const store = createAppStore();
    store.getState().setDrawerWidth(10);
    expect(store.getState().drawerWidth).toBe(240);
    store.getState().setInspectorWidth(9999);
    expect(store.getState().inspectorWidth).toBe(480);
    store.getState().setDrawerWidth(null);
    expect(store.getState().drawerWidth).toBeNull();
    store.getState().setTerminalHeight(5000);
    expect(store.getState().settings.ui.terminalHeight).toBe(480);
  });

  it('keeps at most three toasts, newest first, 8 s hold with an action', () => {
    const store = createAppStore();
    for (const m of ['1', '2', '3', '4']) store.getState().pushToast({ message: m });
    expect(store.getState().toasts.map(t => t.message)).toEqual(['4', '3', '2']);
    store.getState().pushToast({ message: 'undo', action: { label: 'Undo', run: () => {} } });
    expect(store.getState().toasts[0]!.ms).toBe(8000);
    expect(store.getState().toasts[1]!.ms).toBe(4000);
  });

  it('requestConfirm resolves through settleConfirm', async () => {
    const store = createAppStore();
    const p = store.getState().requestConfirm({ title: 'Delete?', confirmLabel: 'Delete', danger: true });
    expect(store.getState().confirmRequest?.confirmLabel).toBe('Delete');
    store.getState().settleConfirm(true);
    await expect(p).resolves.toBe(true);
    expect(store.getState().confirmRequest).toBeNull();
  });

  it('deleteConversation calls conversation_delete and clears the session and its tab', async () => {
    const remove = vi.fn(() => Promise.resolve());
    const store = createAppStore({ backend: { deleteConversation: remove } });
    const tab = store.getState().addTab({ title: 'A' });
    const id = store.getState().ensureConversation(tab);
    store.getState().appendMessages(id, { id: 'm1', role: 'user', timestamp: new Date().toISOString(), blocks: [{ type: 'text', text: 'hi' }], attachmentIds: [], status: 'complete', variants: [], activeVariant: 0, source: 'user' } as never);
    expect(store.getState().conversations.some(c => c.id === id)).toBe(true);
    await store.getState().deleteConversation(id);
    expect(remove).toHaveBeenCalledWith(id);
    expect(store.getState().convMeta[id]).toBeUndefined();
    expect(store.getState().messages[id]).toBeUndefined();
    expect(store.getState().conversations.some(c => c.id === id)).toBe(false);
    expect(store.getState().tabs.find(t => t.id === tab)?.activeConversationId).toBeNull();
  });
});
