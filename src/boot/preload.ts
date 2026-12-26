import type { Hydration } from '../bootstrap';
import { commands } from '../shared/bindings';
import type { AppStore } from '../store/createAppStore';
import { preloadOverlays } from '../components/layout/AppShell';
import { preloadAttachmentPreview } from '../components/chat/composer/attachmentPreviewLazy';

/**
 * Every lazy panel/markdown/terminal/overlay chunk, awaited during boot. Once these resolve the
 * preloadable wrappers render the real component synchronously on first click.
 */
export async function preloadChunks(): Promise<void> {
  const [chat, left, right, terminal, messages, preview, previewer, strip] = await Promise.all([
    import('../components/layout/ChatStage'),
    import('../components/layout/LeftDrawer'),
    import('../components/layout/RightDrawer'),
    import('../components/layout/BottomTerminal'),
    import('../components/chat/MessageItem'),
    import('../components/preview/PreviewPane'),
    import('../components/preview/FilePreviewer'),
    import('../components/layout/WorkspaceStrip'),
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
    strip.preloadProjectPicker(),
    preloadAttachmentPreview(),
    preloadOverlays(),
  ]);
}

/** Warms the IPC data the panels read on mount so opening them has no cold wait. */
export async function prefetchPanelData(store: AppStore, hydration: Pick<Hydration, 'daemon' | 'cloud'>): Promise<void> {
  // SPEED-1: model daemon, cloud key status and telemetry must never hold up the start. They
  // begin in the background and the shell is usable as soon as settings + workspace are ready.
  void Promise.resolve(hydration.daemon).catch(() => undefined);
  void Promise.resolve(hydration.cloud).catch(() => undefined);
  // CODE-28: drop snapshot copies older than 30 days that no open change uses.
  void commands.pruneOldSnapshots(30).catch(() => undefined);
  void import('../components/telemetry/telemetryStore').then(m => m.pollTelemetry()).catch(() => undefined);
  const tabId = store.getState().activeTabId;
  const tab = tabId ? store.getState().tabs.find(t => t.id === tabId) : undefined;
  const jobs: Promise<unknown>[] = [];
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
