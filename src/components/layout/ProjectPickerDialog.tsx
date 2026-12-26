import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Icon } from '../../design/icons/Icon';
import { openProjectFolder } from '../../lib/projectActions';
import { recentProjects } from '../../lib/recentProjects';
import { Button } from '../../primitives/Button';
import { Dialog } from '../../primitives/Dialog';
import { commands } from '../../shared/bindings';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { useMainView } from '../settings/viewStore';
import s from './ProjectPicker.module.css';

const baseName = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
const errorText = (e: unknown, fallback: string) =>
  e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : fallback;

interface Props { open: boolean; onClose: () => void }

/** Searchable project switcher: open project tabs, recent folders and folder actions. */
export function ProjectPickerDialog({ open, onClose }: Props) {
  const store = useAppStoreApi();
  const { tabs, activeTabId } = useAppStore(useShallow(st => ({ tabs: st.tabs, activeTabId: st.activeTabId })));
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [recents, setRecents] = useState<string[]>(() => recentProjects());
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setBusy(false);
    setRecents(recentProjects());
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  const openRoots = useMemo(() => new Set(tabs.map(t => (t.workspaceRoot ?? '').toLowerCase()).filter(Boolean)), [tabs]);
  const needle = q.trim().toLowerCase();
  const matches = (name: string, path: string) => !needle || `${name}\n${path}`.toLowerCase().includes(needle);

  const openProjects = tabs.filter(t => matches(t.title || 'New project', t.workspaceRoot || ''));
  const recentFolders = recents.filter(path => !openRoots.has(path.toLowerCase()) && matches(baseName(path), path));

  const closeView = () => useMainView.getState().closeView();
  const switchTab = (id: string) => {
    closeView();
    store.getState().setActiveTab(id);
    onClose();
  };
  const openPath = async (path?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const tab = await openProjectFolder(store, path);
      if (tab) onClose();
    } catch (e) {
      store.getState().pushToast({ message: errorText(e, 'Could not open that folder'), tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  const openUserFolder = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const home = await commands.homeFolder();
      const tab = await openProjectFolder(store, home);
      if (tab) onClose();
    } catch (e) {
      store.getState().pushToast({ message: errorText(e, 'Could not open your user folder'), tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const firstRecent = recentFolders[0];
      const firstOpen = openProjects[0];
      if (needle && firstRecent) void openPath(firstRecent);
      else if (needle && firstOpen) switchTab(firstOpen.id);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Projects"
      description="Switch between open projects or open a folder on this computer."
      footer={
        <>
          <Button size="sm" variant="ghost" icon="home" disabled={busy} onClick={() => void openUserFolder()}>Use my user folder</Button>
          <Button size="sm" variant="primary" icon="folder-open" disabled={busy} onClick={() => void openPath()}>Open folder…</Button>
        </>
      }
    >
      <div className={s.pane} data-testid="project-picker">
        <label className={s.search}>
          <Icon name="search" size={14} />
          <input
            ref={inputRef}
            className={s.searchInput}
            value={q}
            onChange={e => setQ(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search projects…"
            data-autofocus
            aria-label="Search projects"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <div className={s.results}>
          {openProjects.length > 0 && (
            <section className={s.section} aria-label="Open projects">
              <h3 className={s.sectionTitle}>Open projects</h3>
              <ul className={s.list}>
                {openProjects.map(t => (
                  <li key={t.id}>
                    <button type="button" className={s.row} data-active={t.id === activeTabId ? '' : undefined} aria-current={t.id === activeTabId ? 'true' : undefined} onClick={() => switchTab(t.id)}>
                      <span className={s.rowIcon} aria-hidden="true"><Icon name={t.workspaceRoot ? 'folder' : 'panel'} size={14} /></span>
                      <span className={s.rowText}>
                        <span className={s.rowName}>{t.title || 'New project'}</span>
                        <span className={s.rowPath}>{t.workspaceRoot || 'No folder open'}</span>
                      </span>
                      {t.id === activeTabId && <span className={s.current}>Current</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {recentFolders.length > 0 && (
            <section className={s.section} aria-label="Recent folders">
              <h3 className={s.sectionTitle}>Recent folders</h3>
              <ul className={s.list}>
                {recentFolders.map(path => (
                  <li key={path}>
                    <button type="button" className={s.row} disabled={busy} onClick={() => void openPath(path)}>
                      <span className={s.rowIcon} aria-hidden="true"><Icon name="folder" size={14} /></span>
                      <span className={s.rowText}>
                        <span className={s.rowName}>{baseName(path)}</span>
                        <span className={s.rowPath}>{path}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {openProjects.length === 0 && recentFolders.length === 0 && (
            <p className={s.empty} role="status">{needle ? 'No matching projects.' : 'No projects yet. Open a folder to get started.'}</p>
          )}
        </div>
      </div>
    </Dialog>
  );
}
