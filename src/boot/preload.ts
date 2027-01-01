import type { Hydration } from '../bootstrap';
import { refreshModels } from '../chat/models';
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
    chat.preloadSettingsView(),
    chat.preloadVoicePanel(),
    chat.preloadSetupNotice(),
    chat.preloadWorkspaceStrip(),
    chat.preloadActivityTray(),
    chat.preloadChatHeader(),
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

/** Upper bound for the launch model warm-up; past this the shell opens and logs a warning. */
export const MODEL_WARM_TIMEOUT_MS = 5 * 60_000;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(`timed out after ${Math.round(ms / 1000)}s`)), ms);
    work.then(
      value => { window.clearTimeout(timer); resolve(value); },
      err => { window.clearTimeout(timer); reject(err); },
    );
  });
}

/**
 * Launch model warm-up: wait for the daemon, load/warm every installed local Ollama model and
 * the local voice engines, then load the model list/capabilities, cloud keys and telemetry so
 * the shell opens with real data instead of placeholders. Never throws: failures are logged and
 * boot still clears.
 */
export async function warmBootModels(store: AppStore, hydration: Pick<Hydration, 'cloud'>): Promise<void> {
  const cloud = Promise.resolve(hydration.cloud).catch(() => undefined);
  try {
    await withTimeout(commands.warmModels(), MODEL_WARM_TIMEOUT_MS);
  } catch (err) {
    console.warn('boot: local model warm-up did not finish cleanly', err);
  }
  await Promise.allSettled([
    refreshModels(store),
    cloud,
    import('../components/telemetry/telemetryStore').then(m => m.pollTelemetry()),
  ]);
}

/** Warms the IPC data the panels read on mount so opening them has no cold wait. */
export async function prefetchPanelData(store: AppStore): Promise<void> {
  // CODE-28: drop snapshot copies older than 30 days that no open change uses.
  void commands.pruneOldSnapshots(30).catch(() => undefined);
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
