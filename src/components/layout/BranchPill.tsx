import { useShallow } from 'zustand/react/shallow';
import { useEffect, useState } from 'react';
import { Icon } from '../../design/icons/Icon';
import { commands } from '../../shared/bindings';
import type { GitStatus } from '../../shared/bindings';
import { useAppStore } from '../../store/StoreProvider';
import s from './TitleBar.module.css';

const baseName = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;

/** "workspace / branch" from `git_status` of the active tab; hidden outside a git repository. */
export function BranchPill() {
  const { tabId, name, rooted } = useAppStore(useShallow(st => {
    const t = st.tabs.find(x => x.id === st.activeTabId);
    return { tabId: st.activeTabId, name: t?.workspaceRoot ? baseName(t.workspaceRoot) : (t?.title ?? ''), rooted: !!t?.workspaceRoot };
  }));
  const [git, setGit] = useState<GitStatus | null>(null);
  useEffect(() => {
    setGit(null);
    if (!tabId || !rooted) return;
    let alive = true;
    const load = () => { commands.gitStatus(tabId).then(g => alive && setGit(g)).catch(() => alive && setGit(null)); };
    load();
    window.addEventListener('focus', load);
    return () => { alive = false; window.removeEventListener('focus', load); };
  }, [tabId, rooted]);
  if (!git?.isRepo || !git.branch) return null;
  return (
    <div className={s.pill} role="group" aria-label={`Workspace ${name}, branch ${git.branch}`} data-testid="branch-pill">
      <Icon name="branch" size={14} />
      <span className={s.pillName}>{name}</span>
      <span className={s.pillSep} aria-hidden="true">/</span>
      <span className={s.pillBranch}>{git.branch}</span>
    </div>
  );
}
