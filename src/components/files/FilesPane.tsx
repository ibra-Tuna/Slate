import { open } from '@tauri-apps/plugin-dialog';
import { useState } from 'react';
import { Button } from '../../primitives/Button';
import { commands } from '../../shared/bindings';
import { openFileInPreview } from '../../lib/openFile';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { EmptyState } from '../layout/EmptyState';
import { FileTree } from './FileTree';

/** Files pane of the left drawer: the open folder's tree, or an "Open folder" prompt. */
export function FilesPane() {
  const tab = useAppStore(st => st.tabs.find(t => t.id === st.activeTabId));
  const addTab = useAppStore(st => st.addTab);
  const setActiveTab = useAppStore(st => st.setActiveTab);
  const useStore = useAppStoreApi();
  const [error, setError] = useState<string | null>(null);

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

  if (tab?.workspaceRoot) return <FileTree key={tab.id} tabId={tab.id} onOpenFile={path => openFileInPreview(useStore, path, tab.id)} />;
  return (
    <EmptyState glyph="files-empty" title="No folder open" hint={error ?? 'Open a folder to browse its files.'}>
      <Button variant="secondary" icon="folder" onClick={() => void openFolder()}>Open folder</Button>
    </EmptyState>
  );
}
