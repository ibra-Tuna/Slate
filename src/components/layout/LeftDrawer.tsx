import { lazy, Suspense } from 'react';
import type { CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Icon } from '../../design/icons/Icon';
import { useCommand } from '../../lib/CommandsContext';
import { isEnabled } from '../../lib/commands';
import { Button } from '../../primitives/Button';
import { IconButton } from '../../primitives/IconButton';
import { useLayer } from '../../primitives/LayerStackProvider';
import type { LeftPane } from '../../shared/uiTypes';
import { drawerVisible, leftPaneOf, panelMode, resolvedDrawerWidth } from '../../store/slices/layout';
import { useAppStore } from '../../store/StoreProvider';
import { EmptyState } from './EmptyState';
import s from './Shell.module.css';

const FilesPane = lazy(() => import('../files/FilesPane').then(m => ({ default: m.FilesPane })));
const HistoryPane = lazy(() => import('../history/HistoryPane').then(m => ({ default: m.HistoryPane })));

const TITLES: Record<LeftPane, string> = { threads: 'Threads', history: 'History', files: 'Files' };

/**
 * Left drawer shell (§5.6 LeftDrawer). Panes are placeholders until Tasks 1.1 (threads),
 * 3.6 (history) and 2.1 (files). Docked ≥1061px; ≤1060px it is an overlay above a scrim
 * (Esc and the scrim close it). Hidden panels are `hidden`/`inert`, never just transparent.
 */
export function LeftDrawer() {
  const { open, mode, pane, width, toggleDrawer, closeOverlay } = useAppStore(useShallow(st => ({
    open: drawerVisible(st), mode: panelMode(st), pane: leftPaneOf(st), width: resolvedDrawerWidth(st),
    toggleDrawer: st.toggleDrawer, closeOverlay: st.closeOverlayPanel,
  })));
  const newSession = useCommand('session.new');
  const overlay = mode === 'overlay';
  useLayer(overlay && open, { kind: 'panel', onEscape: closeOverlay });
  const cls = [s.panel, s.drawer, overlay ? s.overlay : s.docked].join(' ');
  return (
    <aside
      className={cls}
      aria-label={TITLES[pane]}
      hidden={!overlay && !open}
      inert={overlay && !open}
      data-open={open ? '' : undefined}
      style={{ '--panel-w': `${width}px` } as CSSProperties}
    >
      <div className={s.panelInner}>
        <div className={s.panelHead}>
          <h2 className={s.panelTitle}>{TITLES[pane]}</h2>
          <IconButton icon="x" iconSize={12} size="sm" label="Close panel" shortcut="Mod+B" onClick={toggleDrawer} />
        </div>
        {pane === 'threads' && (
          <>
            <label className={s.search}>
              <Icon name="search" size={13} />
              <input className={s.searchInput} placeholder="Search threads…" aria-label="Search threads" />
            </label>
            <Button
              className={s.newSession}
              variant="secondary"
              icon="plus"
              disabled={!newSession || !isEnabled(newSession)}
              title={newSession?.pending}
              onClick={() => newSession?.run()}
            >
              New session
            </Button>
            <div className={s.paneScroll}>
              <div className={s.sectionLabel}>Today</div>
              <EmptyState glyph="empty-chat" title="No threads yet" hint="Conversations you start appear here." />
            </div>
          </>
        )}
        {pane === 'history' && (
          <div className={s.paneScroll}>
            <Suspense fallback={null}><HistoryPane /></Suspense>
          </div>
        )}
        {pane === 'files' && (
          <div className={s.paneScroll}>
            <Suspense fallback={null}><FilesPane /></Suspense>
          </div>
        )}
      </div>
    </aside>
  );
}
