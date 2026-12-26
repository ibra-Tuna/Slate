import type { Hydration } from '../bootstrap';
import { commands } from '../shared/bindings';
import type { AppStore } from '../store/createAppStore';
import { preloadOverlays } from '../components/layout/AppShell';

/** Warms the IPC data the panels read on mount so opening them has no cold wait. */
export async function prefetchPanelData(store: AppStore, hydration: Pick<Hydration, 'daemon' | 'cloud'>): Promise<void> {
  // SPEED-1: model daemon, cloud key status and telemetry must never hold up the start. They
  // begin in the background and the shell is usable as soon as settings + workspace are ready.
  void Promise.resolve(hydration.daemon).catch(() => undefined);
  void Promise.resolve(hydration.cloud).catch(() => undefined);
  // CODE-28: drop snapshot copies older than 30 days that no open change uses.
  void commands.pruneOldSnapshots(30).catch(() => undefined);
  // Warm the overlay chunks after boot so dialogs open with no cold chunk fetch.
  void preloadOverlays().catch(() => undefined);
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
