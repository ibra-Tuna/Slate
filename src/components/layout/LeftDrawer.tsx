import { Activity, Suspense, useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { lazyPreload } from '../../lib/lazyPreload';
import { useLayer } from '../../primitives/LayerStackProvider';
import { SkeletonRows } from '../../primitives/Skeleton';
import type { LeftPane } from '../../shared/uiTypes';
import { drawerVisible, leftPaneOf, panelMode, resolvedDrawerWidth } from '../../store/slices/layout';
import { useAppStore } from '../../store/StoreProvider';
import { usePanelPresence } from './usePanelPresence';
import s from './Shell.module.css';

const ThreadsPaneLazy = lazyPreload(() => import('../threads/ThreadsPane').then(m => ({ default: m.ThreadsPane })));
const FilesPaneLazy = lazyPreload(() => import('../files/FilesPane').then(m => ({ default: m.FilesPane })));
const HistoryPaneLazy = lazyPreload(() => import('../history/HistoryPane').then(m => ({ default: m.HistoryPane })));
const ThreadsPane = ThreadsPaneLazy.Component;
const FilesPane = FilesPaneLazy.Component;
const HistoryPane = HistoryPaneLazy.Component;
export const preloadThreadsPane = ThreadsPaneLazy.preload;
export const preloadFilesPane = FilesPaneLazy.preload;
export const preloadHistoryPane = HistoryPaneLazy.preload;

const TITLES: Record<LeftPane, string> = { threads: 'Threads', history: 'History', files: 'Files' };

/**
 * Left drawer shell (§5.6 LeftDrawer): hosts the Threads, History and Files panes.
 * Docked ≥1061px; ≤1060px it is an overlay above a scrim (Esc and the scrim close it).
 * Hidden panels are `hidden`/`inert`, never just transparent.
 */
export function LeftDrawer() {
  const { open, mode, pane, width, closeOverlay } = useAppStore(useShallow(st => ({
    open: drawerVisible(st), mode: panelMode(st), pane: leftPaneOf(st), width: resolvedDrawerWidth(st),
    closeOverlay: st.closeOverlayPanel,
  })));
  const overlay = mode === 'overlay';
  const presence = usePanelPresence(open, !overlay);
  const [seen, setSeen] = useState<ReadonlySet<LeftPane>>(() => new Set<LeftPane>([pane]));
  useEffect(() => {
    if (!open) return;
    setSeen(prev => (prev.has(pane) ? prev : new Set(prev).add(pane)));
  }, [open, pane]);
  useLayer(overlay && open, { kind: 'panel', onEscape: closeOverlay });
  const cls = [s.panel, s.drawer, overlay ? s.overlay : s.docked].join(' ');
  return (
    <aside
      className={cls}
      aria-label={TITLES[pane]}
      hidden={!presence.mounted}
      inert={!open}
      data-open={presence.open ? '' : undefined}
      data-closing={presence.closing ? '' : undefined}
      style={{ '--panel-w': `${width}px` } as CSSProperties}
    >
      <div className={s.panelInner}>
        <Activity mode={pane === 'threads' ? 'visible' : 'hidden'}>
          <div className={s.leftPane}>
            {seen.has('threads') && (
              <Suspense fallback={<SkeletonRows label="Loading threads" count={6} rowHeight={56} />}><ThreadsPane /></Suspense>
            )}
          </div>
        </Activity>
        <Activity mode={pane === 'history' ? 'visible' : 'hidden'}>
          <div className={s.leftPane}>
            <div className={s.panelHead}>
              <h2 className={s.panelTitle}>{TITLES.history}</h2>
            </div>
            <div className={`${s.paneScroll} ${s.paneScrollFade}`}>
              {seen.has('history') && (
                <Suspense fallback={<SkeletonRows label="Loading history" count={4} rowHeight={48} />}><HistoryPane /></Suspense>
              )}
            </div>
          </div>
        </Activity>
        <Activity mode={pane === 'files' ? 'visible' : 'hidden'}>
          <div className={s.leftPane}>
            <div className={s.panelHead}>
              <h2 className={s.panelTitle}>{TITLES.files}</h2>
            </div>
            <div className={s.paneScroll}>
              {seen.has('files') && (
                <Suspense fallback={<SkeletonRows label="Loading files" count={8} rowHeight={22} gap={4} />}><FilesPane /></Suspense>
              )}
            </div>
          </div>
        </Activity>
      </div>
    </aside>
  );
}
