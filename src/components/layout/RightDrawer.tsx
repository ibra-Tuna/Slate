import { Activity, useEffect, useState, type CSSProperties, lazy, Suspense } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { isAvailable, unavailableReason } from '../../lib/capabilities';
import { openFileInPreview, registerFileOpener } from '../../lib/openFile';
import { useLayer } from '../../primitives/LayerStackProvider';
import * as RTabs from '@radix-ui/react-tabs';
import type { RightDrawerTab } from '../../shared/bindings';
import { inspectorVisible, panelMode, resolvedInspectorWidth } from '../../store/slices/layout';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { EmptyState } from './EmptyState';
import s from './Shell.module.css';
import r from './RightDrawer.module.css';

const SessionChanges = lazy(() => import('../changes/SessionChanges').then(m => ({ default: m.SessionChanges })));
const PreviewPane = lazy(() => import('../preview/PreviewPane').then(m => ({ default: m.PreviewPane })));
const SessionPane = lazy(() => import('../telemetry/SessionPane').then(m => ({ default: m.SessionPane })));
const GatedPane = lazy(() => import('./GatedPane').then(m => ({ default: m.GatedPane })));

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

const Loading = ({ label }: { label: string }) => (
  <div className={r.loading} role="status" aria-busy="true">{label}</div>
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
  useLayer(overlay && open, { kind: 'panel', onEscape: closeOverlay });
  return (
    <aside
      className={[s.panel, s.inspector, overlay ? s.overlay : s.docked].join(' ')}
      aria-label="Inspector"
      hidden={!overlay && !open}
      inert={overlay && !open}
      data-open={open ? '' : undefined}
      style={{ '--panel-w': `${width}px` } as CSSProperties}
    >
      <div className={`${s.panelInner} ${r.card}`}>
        <RTabs.Root value={pane} onValueChange={v => setPane(v as RightDrawerTab)} activationMode="automatic" className={r.tabsRoot}>
          <div className={r.head}>
            <RTabs.List aria-label="Inspector views" className={r.seg}>
              {PANES.map(p => <RTabs.Trigger key={p.id} value={p.id} className={r.tab}>{p.label}</RTabs.Trigger>)}
            </RTabs.List>
          </div>
        </RTabs.Root>
        {PANES.map(p => (
          <Activity key={p.id} mode={p.id === pane ? 'visible' : 'hidden'}>
            <div className={r.pane} role="tabpanel" aria-label={p.label}>
              {seen.has(p.id) && (p.id === 'changes' ? (
                <Suspense fallback={<Loading label="Loading changes" />}><SessionChanges /></Suspense>
              ) : p.id === 'preview' ? (
                <Suspense fallback={<Loading label="Loading files" />}><PreviewPane /></Suspense>
              ) : p.id === 'run' ? (
                <Suspense fallback={<Loading label="Loading Run" />}>
                  {isAvailable('devServer')
                    ? <EmptyState glyph="terminal-empty" title="No dev server running" hint="Start your project's dev server to see it live here." />
                    : <GatedPane glyph="terminal-empty" title="Run is not available yet" reason={unavailableReason('devServer')} />}
                </Suspense>
              ) : (
                <Suspense fallback={<Loading label="Loading session" />}><SessionPane visible={p.id === pane && open} /></Suspense>
              ))}
            </div>
          </Activity>
        ))}
      </div>
    </aside>
  );
}
