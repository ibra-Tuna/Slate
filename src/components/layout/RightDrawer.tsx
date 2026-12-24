import { Activity, useEffect, useState, type CSSProperties, Suspense } from 'react';
import { m } from 'motion/react';
import { useShallow } from 'zustand/react/shallow';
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
import { usePanelPresence } from './usePanelPresence';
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
  const presence = usePanelPresence(open, !overlay);
  useLayer(overlay && open, { kind: 'panel', onEscape: closeOverlay });
  return (
    <aside
      className={[s.panel, s.inspector, overlay ? s.overlay : s.docked].join(' ')}
      aria-label="Inspector"
      hidden={!presence.mounted}
      inert={!open}
      data-open={presence.open ? '' : undefined}
      data-closing={presence.closing ? '' : undefined}
      style={{ '--panel-w': `${width}px` } as CSSProperties}
    >
      <div className={`${s.panelInner} ${r.card}`}>
        <RTabs.Root value={pane} onValueChange={v => setPane(v as RightDrawerTab)} activationMode="automatic" className={r.tabsRoot}>
          <div className={r.head}>
            <RTabs.List aria-label="Inspector views" className={r.seg}>
              {PANES.map(p => (
                <RTabs.Trigger key={p.id} value={p.id} className={r.tab}>
                  {p.id === pane && <m.span layoutId="inspector-tab-indicator" className={r.indicator} aria-hidden="true" />}
                  {p.label}
                </RTabs.Trigger>
              ))}
            </RTabs.List>
          </div>
          {PANES.map(p => (
            <RTabs.Content key={p.id} value={p.id} forceMount hidden={p.id !== pane} aria-label={p.label} className={r.pane}>
              <Activity mode={p.id === pane ? 'visible' : 'hidden'}>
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
              </Activity>
            </RTabs.Content>
          ))}
        </RTabs.Root>
      </div>
    </aside>
  );
}
