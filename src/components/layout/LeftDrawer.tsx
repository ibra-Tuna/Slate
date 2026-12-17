import { Suspense } from 'react';
import type { CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { lazyPreload } from '../../lib/lazyPreload';
import { IconButton } from '../../primitives/IconButton';
import { useLayer } from '../../primitives/LayerStackProvider';
import { SkeletonRows } from '../../primitives/Skeleton';
import type { LeftPane } from '../../shared/uiTypes';
import { drawerVisible, leftPaneOf, panelMode, resolvedDrawerWidth } from '../../store/slices/layout';
import { useAppStore } from '../../store/StoreProvider';
import { ThreadsPane } from '../threads/ThreadsPane';
import { usePanelClosing } from './usePanelClosing';
import s from './Shell.module.css';

const FilesPaneLazy = lazyPreload(() => import('../files/FilesPane').then(m => ({ default: m.FilesPane })));
const HistoryPaneLazy = lazyPreload(() => import('../history/HistoryPane').then(m => ({ default: m.HistoryPane })));
const FilesPane = FilesPaneLazy.Component;
const HistoryPane = HistoryPaneLazy.Component;
export const preloadFilesPane = FilesPaneLazy.preload;
export const preloadHistoryPane = HistoryPaneLazy.preload;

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
  const overlay = mode === 'overlay';
  const closing = usePanelClosing(open, !overlay);
  useLayer(overlay && open, { kind: 'panel', onEscape: closeOverlay });
  const cls = [s.panel, s.drawer, overlay ? s.overlay : s.docked].join(' ');
  return (
    <aside
      className={cls}
      aria-label={TITLES[pane]}
      hidden={!overlay && !open && !closing}
      inert={!open}
      data-open={open ? '' : undefined}
      data-closing={closing ? '' : undefined}
      style={{ '--panel-w': `${width}px` } as CSSProperties}
    >
      <div className={s.panelInner}>
        {pane !== 'threads' && (
          <div className={s.panelHead}>
            <h2 className={s.panelTitle}>{TITLES[pane]}</h2>
            <IconButton icon="x" iconSize={14} size="sm" label="Close panel" shortcut="Mod+B" onClick={toggleDrawer} />
          </div>
        )}
        {pane === 'threads' && <ThreadsPane />}
        {pane === 'history' && (
          <div className={s.paneScroll}>
            <Suspense fallback={<SkeletonRows label="Loading history" count={4} rowHeight={48} />}><HistoryPane /></Suspense>
          </div>
        )}
        {pane === 'files' && (
          <div className={s.paneScroll}>
            <Suspense fallback={<SkeletonRows label="Loading files" count={8} rowHeight={22} gap={4} />}><FilesPane /></Suspense>
          </div>
        )}
      </div>
    </aside>
  );
}
