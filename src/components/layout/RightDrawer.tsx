import { Activity, useEffect, type CSSProperties, lazy, Suspense } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { openFileInPreview, registerFileOpener } from '../../lib/openFile';
import { useLayer } from '../../primitives/LayerStackProvider';
import * as RTabs from '@radix-ui/react-tabs';
import type { RightDrawerTab } from '../../shared/bindings';
import { inspectorVisible, panelMode, resolvedInspectorWidth } from '../../store/slices/layout';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { SessionPane } from '../telemetry/SessionPane';
import { EmptyState } from './EmptyState';
import s from './Shell.module.css';
import r from './RightDrawer.module.css';

const SessionChanges = lazy(() => import('../changes/SessionChanges').then(m => ({ default: m.SessionChanges })));
const PreviewPane = lazy(() => import('../preview/PreviewPane').then(m => ({ default: m.PreviewPane })));

/** Segmented labels map the four panes: Review = Changes, Files = Preview, Terminal = Run, Session stays reachable as the last tab. */
const PANES: { id: RightDrawerTab; label: string }[] = [
  { id: 'changes', label: 'Review' },
  { id: 'preview', label: 'Files' },
  { id: 'run', label: 'Terminal' },
  { id: 'session', label: 'Session' },
];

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
              {p.id === 'changes' && <Suspense fallback={null}><SessionChanges /></Suspense>}
              {p.id === 'preview' && <Suspense fallback={null}><PreviewPane /></Suspense>}
              {p.id === 'run' && <EmptyState glyph="terminal-empty" title="No dev server running" hint="Start your project's dev server to see it live here." />}
              {p.id === 'session' && <SessionPane visible={p.id === pane && open} />}
            </div>
          </Activity>
        ))}
      </div>
    </aside>
  );
}
