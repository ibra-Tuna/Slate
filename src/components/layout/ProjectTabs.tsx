import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Icon } from '../../design/icons/Icon';
import { useSlidingIndicator } from '../../hooks/useSlidingIndicator';
import { IconButton } from '../../primitives/IconButton';
import { Menu } from '../../primitives/Menu';
import { useAppStore } from '../../store/StoreProvider';
import s from './ProjectTabs.module.css';

/** Matches --dur-2; the tab shrinks out before it is removed from the store. */
const CLOSE_MS = 200;

/**
 * Project tabs (§5.1): title, worktree badge, close on hover/focus, middle-click closes,
 * ←/→ roving focus, overflow ▾ menu. Tabs slide in when created and shrink out when closed.
 * The strip background is a drag region; tabs are not.
 */
export function ProjectTabs() {
  const { tabs, activeTabId, setActiveTab, closeTab, addTab } = useAppStore(
    useShallow(st => ({ tabs: st.tabs, activeTabId: st.activeTabId, setActiveTab: st.setActiveTab, closeTab: st.closeTab, addTab: st.addTab })),
  );
  const stripRef = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [leaving, setLeaving] = useState<Record<string, true>>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const activeIndex = Math.max(0, tabs.findIndex(t => t.id === activeTabId));
  const { containerRef: measureRef, box: activeBox } = useSlidingIndicator<HTMLDivElement>(activeIndex);
  const setStripRef = useCallback((el: HTMLDivElement | null) => {
    stripRef.current = el;
    measureRef.current = el;
  }, [measureRef]);

  useEffect(() => () => { timers.current.forEach(clearTimeout); timers.current.clear(); }, []);

  const requestClose = (id: string) => {
    if (tabs.length <= 1 || leaving[id]) return;
    const animate = document.documentElement.dataset.motion === 'full';
    if (!animate) { closeTab(id); return; }
    setLeaving(v => ({ ...v, [id]: true }));
    const t = setTimeout(() => {
      timers.current.delete(id);
      closeTab(id);
      setLeaving(v => { const next = { ...v }; delete next[id]; return next; });
    }, CLOSE_MS);
    timers.current.set(id, t);
  };

  useLayoutEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const check = () => setOverflow(el.scrollWidth > el.clientWidth + 1);
    check();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(check) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [tabs.length]);

  useLayoutEffect(() => {
    stripRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeTabId]);

  const focusTab = (i: number) => {
    const btns = stripRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    if (!btns?.length) return;
    const n = (i + btns.length) % btns.length;
    btns[n]!.focus();
    setActiveTab(tabs[n]!.id);
  };
  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const to = ({ ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 } as Record<string, number>)[e.key];
    if (to !== undefined) { e.preventDefault(); focusTab(to); }
    else if (e.key === 'Delete') { e.preventDefault(); requestClose(tabs[i]!.id); }
  };
  const onAux = (e: MouseEvent, id: string) => {
    if (e.button === 1) { e.preventDefault(); requestClose(id); }
  };

  return (
    <div className={s.wrap}>
      <div ref={setStripRef} className={s.strip} role="tablist" aria-label="Project tabs" data-tauri-drag-region data-overflow={overflow ? '' : undefined}>
        {activeBox && <span className={s.activePill} aria-hidden="true" style={{ transform: `translate(${activeBox.x}px, -50%)`, width: activeBox.w }} />}
        {tabs.map((t, i) => {
          const active = t.id === activeTabId;
          return (
            <div key={t.id} role="presentation" className={[s.tab, active ? s.active : ''].filter(Boolean).join(' ')} data-tab-id={t.id} data-sliding-item="" data-leaving={leaving[t.id] ? '' : undefined} onAuxClick={e => onAux(e, t.id)} onMouseDown={e => { if (e.button === 1) e.preventDefault(); }}>
              <button
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                className={s.tabBtn}
                title={t.workspaceRoot || t.title}
                onClick={() => setActiveTab(t.id)}
                onKeyDown={e => onKeyDown(e, i)}
              >
                <span className={s.title}>{t.title}</span>
                {t.isWorktree && (
                  <span className={s.wt}><Icon name="branch" size={12} />{t.worktreeBranch}</span>
                )}
              </button>
              {/* Pointer affordance only: the tablist may contain tabs, and the keyboard path is
                  Delete on a focused tab (plus the app context menu's "Close tab"). Hidden when
                  it is the last tab: the window always keeps one project tab. */}
              {tabs.length > 1 && (
                <span className={s.closeBtn} aria-hidden="true" onClick={() => requestClose(t.id)}>
                  <Icon name="x" size={14} />
                </span>
              )}
            </div>
          );
        })}
      </div>
      {overflow && (
        <Menu
          label="All project tabs"
          align="end"
          trigger={<IconButton icon="chevron-down" iconSize={16} size="sm" label="All tabs" />}
          items={[{
            type: 'radio', id: 'tabs', value: activeTabId ?? '',
            options: tabs.map(t => ({ value: t.id, label: t.title })),
            onChange: setActiveTab,
          }]}
        />
      )}
      <IconButton icon="plus" iconSize={16} size="sm" label="New project tab" shortcut="Mod+T" onClick={() => addTab()} />
    </div>
  );
}
