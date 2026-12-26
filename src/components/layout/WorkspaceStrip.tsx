import { useEffect, useState } from 'react';
import { lazyPreload } from '../../lib/lazyPreload';
import { commands, type GitStatus } from '../../shared/bindings';
import { useAppStore } from '../../store/StoreProvider';
import s from './WorkspaceStrip.module.css';

const ProjectPickerDialogLazy = lazyPreload(() => import('./ProjectPickerDialog').then(m => ({ default: m.ProjectPickerDialog })));
const ProjectPickerDialog = ProjectPickerDialogLazy.Component;
export const preloadProjectPicker = ProjectPickerDialogLazy.preload;

/**
 * Compact strip under the composer: Slate version + active git branch on the left, the active
 * workspace path on the right. Pressing it opens the searchable project picker.
 */
export function WorkspaceStrip() {
  const tabId = useAppStore(st => st.activeTabId);
  const tab = useAppStore(st => st.tabs.find(t => t.id === st.activeTabId) ?? null);
  const root = tab?.workspaceRoot ?? '';
  const [git, setGit] = useState<GitStatus | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setGit(null);
    if (!tabId || !root) return;
    let alive = true;
    const load = () => { commands.gitStatus(tabId).then(g => { if (alive) setGit(g); }, () => { if (alive) setGit(null); }); };
    load();
    window.addEventListener('focus', load);
    return () => { alive = false; window.removeEventListener('focus', load); };
  }, [tabId, root]);

  const branch = git?.isRepo ? git.branch : null;
  const label = `Open project picker. Slate version ${__APP_VERSION__}${branch ? `, branch ${branch}` : ''}. ${root || 'No folder open'}`;

  return (
    <>
      <button
        type="button"
        className={s.strip}
        data-testid="workspace-strip"
        aria-label={label}
        title={root || 'Open a project folder'}
        onClick={() => setOpen(true)}
      >
        <span className={s.left}>
          <span className={s.version}>Slate v{__APP_VERSION__}</span>
          {branch && (
            <>
              <span className={s.sep} aria-hidden="true">·</span>
              <span className={s.branch}>{branch}</span>
            </>
          )}
        </span>
        <span className={s.path}>{root || 'No folder open'}</span>
      </button>
      {open && <ProjectPickerDialog open onClose={() => setOpen(false)} />}
    </>
  );
}
