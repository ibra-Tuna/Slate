import type { Hydration } from '../bootstrap';
import { commands } from '../shared/bindings';
import type { AppStore } from '../store/createAppStore';
import { preloadOverlays } from '../components/layout/AppShell';

/**
 * Every lazy panel/markdown/terminal/overlay chunk, awaited during boot. Once these resolve the
 * preloadable wrappers render the real component synchronously on first click.
 */
export async function preloadChunks(): Promise<void> {
  const [chat, left, right, terminal, messages, preview, previewer] = await Promise.all([
    import('../components/layout/ChatStage'),
    import('../components/layout/LeftDrawer'),
    import('../components/layout/RightDrawer'),
    import('../components/layout/BottomTerminal'),
    import('../components/chat/MessageItem'),
    import('../components/preview/PreviewPane'),
    import('../components/preview/FilePreviewer'),
  ]);
  await Promise.all([
    chat.preloadModelsView(),
    chat.preloadSettingsView(),
    left.preloadThreadsPane(),
    left.preloadFilesPane(),
    left.preloadHistoryPane(),
    right.preloadSessionChanges(),
    right.preloadPreviewPane(),
    right.preloadSessionPane(),
    right.preloadGatedPane(),
    terminal.preloadTerminalView(),
    messages.preloadMessageMarkdown(),
    preview.preloadFilePreviewer(),
    previewer.preloadCodeView(),
    previewer.preloadFilePreviewerMarkdown(),
    preloadOverlays(),
  ]);
}

/** Warms the IPC data the panels read on mount so opening them has no cold wait. */
export async function prefetchPanelData(store: AppStore, hydration: Pick<Hydration, 'daemon' | 'cloud'>): Promise<void> {
  const tabId = store.getState().activeTabId;
  const tab = tabId ? store.getState().tabs.find(t => t.id === tabId) : undefined;
  const jobs: Promise<unknown>[] = [
    hydration.daemon,
    hydration.cloud,
    import('../components/telemetry/telemetryStore').then(m => m.pollTelemetry()),
  ];
  if (tabId) {
    jobs.push(
      commands.listChanges(tabId, null).then(list => store.getState().setChanges(tabId, list), () => undefined),
      commands.gitStatus(tabId).catch(() => undefined),
    );
    if (tab?.workspaceRoot) {
      jobs.push(
        commands.listCheckpoints(tabId).catch(() => undefined),
        commands.readDirectory(tabId, '', 1).catch(() => undefined),
      );
    }
  }
  await Promise.allSettled(jobs);
}
