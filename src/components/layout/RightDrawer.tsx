import { Activity, useEffect, useState, type CSSProperties, Suspense } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useSlidingIndicator } from '../../hooks/useSlidingIndicator';
import { lazyPreload } from '../../lib/lazyPreload';
import { isAvailable, unavailableReason } from '../../lib/capabilities';
import { openFileInPreview, registerFileOpener } from '../../lib/openFile';
import { SkeletonRows } from '../../primitives/Skeleton';
import { useLayer } from '../../primitives/LayerStackProvider';
import * as RTabs from '@radix-ui/react-tabs';
import type { RightDrawerTab } from '../../shared/bindings';
import { inspectorVisible, panelMode, resolvedInspectorWidth } from '../../store/slices/layout';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { EmptyState } from './EmptyState';
import { usePanelClosing } from './usePanelClosing';
import s from './Shell.module.css';
import r from './RightDrawer.module.css';

const SessionChangesLazy = lazyPreload(() => import('../changes/SessionChanges').then(m => ({ default: m.SessionChanges })));
const PreviewPaneLazy = lazyPreload(() => import('../preview/PreviewPane').then(m => ({ default: m.PreviewPane })));
const SessionPaneLazy = lazyPreload(() => import('../telemetry/SessionPane').then(m => ({ default: m.SessionPane })));
const GatedPaneLazy = lazyPreload(() => import('./GatedPane').then(m => ({ default: m.GatedPane })));
const SessionChanges = SessionChangesLazy.Component;
const PreviewPane = PreviewPaneLazy.Component;
const SessionPane = SessionPaneLazy.Component;
const GatedPane = GatedPaneLazy.Component;
export const preloadSessionChanges = SessionChangesLazy.preload;
export const preloadPreviewPane = PreviewPaneLazy.preload;
export const preloadSessionPane = SessionPaneLazy.preload;
export const preloadGatedPane = GatedPaneLazy.preload;

/**
 * Segmented labels map the four panes: Review = Changes, Files = Preview, Run = dev-server
 * preview (gated until the backend serves it), Session = runtime stats. The bottom panel is the
 * only "Terminal", so the labels never collide.
 */
const PANES: { id: RightDrawerTab; label: string }[] = [
  { id: 'changes', label: 'Review' },
  { id: 'preview', label: 'Files' },
  { id: 'run', label: 'Run' },
  { id: 'session', label: 'Session' },
];

const Loading = ({ label, rows = 4, rowHeight = 48 }: { label: string; rows?: number; rowHeight?: number }) => (
  <div className={r.loading}><SkeletonRows label={label} count={rows} rowHeight={rowHeight} /></div>
);

/**
 * Inspector (Changes · Preview · Run · Session). Tabs drive `tab.rightDrawerTab`; panes sit in
 * <Activity> so their state survives tab switches. Contents land in Tasks 1.5, 2.5, 3.3, 4.2.
 */
export function RightDrawer() {
  const { open, mode, width, pane, setPane, closeOverlay } = useAppStore(useShallow(st => ({
    open: inspectorVisible(st), mode: panelMode(st), width: resolvedInspectorWidth(st),
    pane: st.tabs.find(t => t.id === st.activeTabId)?.rightDrawerTab ?? 'changes',
    setPane: st.setRightDrawerTab, closeOverlay: st.closeOverlayPanel,
  })));
  const store = useAppStoreApi();
  const [seen, setSeen] = useState<ReadonlySet<RightDrawerTab>>(() => new Set());
  useEffect(() => {
    if (!open) return;
    setSeen(prev => (prev.has(pane) ? prev : new Set(prev).add(pane)));
  }, [open, pane]);
  useEffect(() => {
    registerFileOpener(path => openFileInPreview(store, path));
    return () => registerFileOpener(null);
  }, [store]);
  const overlay = mode === 'overlay';
  const closing = usePanelClosing(open, !overlay);
  useLayer(overlay && open, { kind: 'panel', onEscape: closeOverlay });
  const activePane = Math.max(0, PANES.findIndex(p => p.id === pane));
  const { containerRef: tabsRef, box: tabBox } = useSlidingIndicator<HTMLDivElement>(activePane);
  return (
    <aside
      className={[s.panel, s.inspector, overlay ? s.overlay : s.docked].join(' ')}
      aria-label="Inspector"
      hidden={!overlay && !open && !closing}
      inert={!open}
      data-open={open ? '' : undefined}
      data-closing={closing ? '' : undefined}
      style={{ '--panel-w': `${width}px` } as CSSProperties}
    >
      <div className={`${s.panelInner} ${r.card}`}>
        <RTabs.Root value={pane} onValueChange={v => setPane(v as RightDrawerTab)} activationMode="automatic" className={r.tabsRoot}>
          <div className={r.head}>
            <RTabs.List ref={tabsRef} aria-label="Inspector views" className={r.seg}>
              {tabBox && <span className={r.indicator} aria-hidden="true" style={{ transform: `translateX(${tabBox.x}px)`, width: tabBox.w }} />}
              {PANES.map(p => <RTabs.Trigger key={p.id} value={p.id} className={r.tab} data-sliding-item="">{p.label}</RTabs.Trigger>)}
            </RTabs.List>
          </div>
        </RTabs.Root>
        {PANES.map(p => (
          <Activity key={p.id} mode={p.id === pane ? 'visible' : 'hidden'}>
            <div className={r.pane} role="tabpanel" aria-label={p.label}>
              {seen.has(p.id) && (p.id === 'changes' ? (
                <Suspense fallback={<Loading label="Loading changes" rows={3} rowHeight={96} />}><SessionChanges /></Suspense>
              ) : p.id === 'preview' ? (
                <Suspense fallback={<Loading label="Loading files" rows={5} rowHeight={36} />}><PreviewPane /></Suspense>
              ) : p.id === 'run' ? (
                <Suspense fallback={<Loading label="Loading Run" rows={2} rowHeight={48} />}>
                  {isAvailable('devServer')
                    ? <EmptyState glyph="terminal-empty" title="No dev server running" hint="Start your project's dev server to see it live here." />
                    : <GatedPane glyph="terminal-empty" title="Run is not available yet" reason={unavailableReason('devServer')} />}
                </Suspense>
              ) : (
                <Suspense fallback={<Loading label="Loading session" rows={6} rowHeight={36} />}><SessionPane visible={p.id === pane && open} /></Suspense>
              ))}
            </div>
          </Activity>
        ))}
      </div>
    </aside>
  );
}
