import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { AnimatePresence, m, useIsPresent } from 'motion/react';
import { useShallow } from 'zustand/react/shallow';
import { Icon } from '../../design/icons/Icon';
import { displayTitle, singleLineTitle } from '../../lib/sessionTitle';
import { requestCloseTab } from '../../lib/tabActions';
import { IconButton } from '../../primitives/IconButton';
import { Menu } from '../../primitives/Menu';
import type { ProjectTabState } from '../../shared/bindings';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { useMainView } from '../settings/viewStore';
import s from './ProjectTabs.module.css';

/**
 * Project tabs: title, worktree badge, close on hover/focus, middle-click closes,
 * arrow roving focus, overflow menu. Motion handles tab layout/enter/exit and the shared
 * active highlight (layoutId) so opening tabs and the indicator stay aligned.
 */
export function ProjectTabs() {
  const { tabs, activeTabId, unavailableTabs, setActiveTab, addTab } = useAppStore(
    useShallow(st => ({ tabs: st.tabs, activeTabId: st.activeTabId, unavailableTabs: st.unavailableTabs, setActiveTab: st.setActiveTab, addTab: st.addTab })),
  );
  const store = useAppStoreApi();
  const stripRef = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [settled, setSettled] = useState(0);
  const titlesKey = tabs.map(t => t.title).join('\u0000');

  const requestClose = (id: string) => {
    void requestCloseTab(store, id);
  };

  useLayoutEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const check = () => {
      if (tabs.length <= 1) { setOverflow(false); return; }
      setOverflow(el.scrollWidth > el.clientWidth + 1);
    };
    check();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(check) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [tabs.length, settled, titlesKey]);

  useLayoutEffect(() => {
    stripRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeTabId]);

  const focusTab = (i: number) => {
    const n = tabs.length ? ((i % tabs.length) + tabs.length) % tabs.length : -1;
    const target = tabs[n];
    if (!target) return;
    const btn = [...(stripRef.current?.querySelectorAll<HTMLElement>('[data-tab-id]') ?? [])]
      .find(el => el.getAttribute('data-tab-id') === target.id)
      ?.querySelector<HTMLButtonElement>('[role="tab"]');
    btn?.focus();
    setActiveTab(target.id);
  };
  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const tab = tabs[i];
    if (!tab) return;
    const to = ({ ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 } as Record<string, number>)[e.key];
    if (to !== undefined) { e.preventDefault(); focusTab(to); }
    else if (e.key === 'Delete') { e.preventDefault(); requestClose(tab.id); }
  };
  const onAux = (e: MouseEvent, id: string) => {
    if (e.button === 1) { e.preventDefault(); requestClose(id); }
  };

  return (
    <div className={s.wrap}>
      <div ref={stripRef} className={s.strip} role="tablist" aria-label="Project tabs" data-tauri-drag-region data-overflow={overflow ? '' : undefined}>
        <AnimatePresence initial={false} onExitComplete={() => setSettled(n => n + 1)}>
          {tabs.map((t, i) => (
            <ProjectTabItem
              key={t.id}
              tab={t}
              index={i}
              active={t.id === activeTabId}
              unavailable={!!unavailableTabs[t.id]}
              canClose={tabs.length > 1}
              onActivate={() => { useMainView.getState().closeView(); setActiveTab(t.id); }}
              onClose={() => requestClose(t.id)}
              onKeyDown={onKeyDown}
              onAux={onAux}
            />
          ))}
        </AnimatePresence>
      </div>
      {overflow && (
        <Menu
          label="All project tabs"
          align="end"
          trigger={<IconButton icon="chevron-down" iconSize={16} size="sm" label="All tabs" />}
          items={[{
            type: 'radio', id: 'tabs', value: activeTabId ?? '',
            options: tabs.map(t => ({ value: t.id, label: displayTitle(t.title, 'New project') })),
            onChange: id => { useMainView.getState().closeView(); setActiveTab(id); },
          }]}
        />
      )}
      <IconButton icon="plus" iconSize={16} size="sm" label="New project tab" shortcut="Mod+T" onClick={() => addTab()} />
    </div>
  );
}

function ProjectTabItem({
  tab: t, index, active, unavailable, canClose, onActivate, onClose, onKeyDown, onAux,
}: {
  tab: ProjectTabState;
  index: number;
  active: boolean;
  unavailable: boolean;
  canClose: boolean;
  onActivate: () => void;
  onClose: () => void;
  onKeyDown: (e: KeyboardEvent, i: number) => void;
  onAux: (e: MouseEvent, id: string) => void;
}) {
  const present = useIsPresent();
  const fullTitle = singleLineTitle(t.title, 'New project');
  const shownTitle = displayTitle(t.title, 'New project');
  const branch = displayTitle(t.worktreeBranch, 'worktree', 24);
  const tooltip = unavailable
    ? `Folder not found: ${t.workspaceRoot} — open Files to locate it`
    : (t.workspaceRoot ? `${fullTitle} — ${t.workspaceRoot}` : fullTitle);
  return (
    <m.div
      layout="position"
      role="presentation"
      className={[s.tab, active ? s.active : ''].filter(Boolean).join(' ')}
      data-tab-id={t.id}
      data-unavailable={unavailable ? '' : undefined}
      data-exiting={present ? undefined : ''}
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      onAuxClick={e => onAux(e, t.id)}
      onMouseDown={e => { if (e.button === 1) e.preventDefault(); }}
    >
      {active && present && <m.span layoutId="project-tab-highlight" className={s.activePill} aria-hidden="true" />}
      <button
        type="button"
        role="tab"
        aria-selected={active}
        aria-label={unavailable ? `${fullTitle} — folder unavailable` : undefined}
        tabIndex={active ? 0 : -1}
        className={s.tabBtn}
        title={tooltip}
        onClick={onActivate}
        onKeyDown={e => onKeyDown(e, index)}
      >
        <span className={s.title}>{shownTitle}</span>
        {unavailable && (
          <span className={s.warn} aria-hidden="true"><Icon name="alert-circle" size={12} /></span>
        )}
        {t.isWorktree && (
          <span className={s.wt} title={singleLineTitle(t.worktreeBranch, 'worktree')}>
            <Icon name="branch" size={12} animate />
            <span className={s.wtBranch}>{branch}</span>
          </span>
        )}
      </button>
      {/* Pointer affordance only: the tablist may contain tabs, and the keyboard path is
          Delete on a focused tab (plus the app context menu's "Close tab"). Hidden when
          it is the last tab: the window always keeps one project tab. */}
      {canClose && (
        <span className={s.closeBtn} aria-hidden="true" onClick={onClose}>
          <Icon name="x" size={14} />
        </span>
      )}
    </m.div>
  );
}
