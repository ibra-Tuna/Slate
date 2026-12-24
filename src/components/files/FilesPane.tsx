import { open } from '@tauri-apps/plugin-dialog';
import { useState } from 'react';
import { Button } from '../../primitives/Button';
import { commands } from '../../shared/bindings';
import { openFileInPreview } from '../../lib/openFile';
import { composerOf } from '../../store/slices/composer';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { EmptyState } from '../layout/EmptyState';
import { FileTree } from './FileTree';

/** Files pane of the left drawer: the open folder's tree, or an "Open folder" prompt. */
export function FilesPane() {
  const tab = useAppStore(st => st.tabs.find(t => t.id === st.activeTabId));
  const unavailable = useAppStore(st => (tab ? st.unavailableTabs[tab.id] : undefined));
  const addTab = useAppStore(st => st.addTab);
  const setActiveTab = useAppStore(st => st.setActiveTab);
  const useStore = useAppStoreApi();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const openFolder = async () => {
    setError(null);
    try {
      const picked = await open({ directory: true, multiple: false });
      if (typeof picked !== 'string') return;
      const opened = await commands.openWorkspaceTab(picked);
      if (useStore.getState().tabs.some(t => t.id === opened.id)) setActiveTab(opened.id);
      else addTab(opened);
    } catch (e) {
      setError(e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not open that folder');
    }
  };

  const repairFolder = async () => {
    if (!tab) return;
    setError(null);
    setBusy(true);
    try {
      const picked = await open({ directory: true, multiple: false });
      if (typeof picked !== 'string') return;
      const before = useStore.getState();
      const broken = before.tabs.find(t => t.id === tab.id);
      if (!broken) return;
      const opened = await commands.openWorkspaceTab(picked);
      const alreadyOpen = before.tabs.some(t => t.id === opened.id && t.id !== broken.id);
      const draft = composerOf(before, broken.id).draft;
      if (alreadyOpen) {
        await commands.closeTab(broken.id).catch(() => {});
        useStore.getState().closeTab(broken.id);
        if (draft && !composerOf(useStore.getState(), opened.id).draft) useStore.getState().setDraft(opened.id, draft);
        setActiveTab(opened.id);
      } else {
        // Drop the broken root in Rust first so the next save_workspace cannot re-add it.
        await commands.closeTab(broken.id).catch(() => {});
        useStore.getState().replaceTab(broken.id, opened);
      }
    } catch (e) {
      setError(e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not locate that folder');
    } finally {
      setBusy(false);
    }
  };

  if (tab && unavailable) {
    return (
      <EmptyState
        glyph="files-empty"
        title="Folder unavailable"
        hint={error ?? `The saved folder for this tab was not found: ${tab.workspaceRoot}`}
      >
        <Button variant="ghost" icon="folder" disabled={busy} onClick={() => void repairFolder()}>
          Locate folder…
        </Button>
      </EmptyState>
    );
  }
  if (tab?.workspaceRoot) return <FileTree key={tab.id} tabId={tab.id} onOpenFile={path => openFileInPreview(useStore, path, tab.id)} />;
  return (
    <EmptyState glyph="files-empty" title="No folder open" hint={error ?? 'Open a folder to browse its files.'}>
      <Button variant="ghost" icon="folder" onClick={() => void openFolder()}>Open folder</Button>
    </EmptyState>
  );
}
