import { Activity, useEffect, type CSSProperties, lazy, Suspense } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { openFileInPreview, registerFileOpener } from '../../lib/openFile';
import { useLayer } from '../../primitives/LayerStackProvider';
import { Tabs, TabsList, TabsTrigger } from '../../primitives/Tabs';
import type { RightDrawerTab } from '../../shared/bindings';
import { inspectorVisible, panelMode, resolvedInspectorWidth } from '../../store/slices/layout';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { SessionPane } from '../telemetry/SessionPane';
import { EmptyState } from './EmptyState';
import s from './Shell.module.css';

const SessionChanges = lazy(() => import('../changes/SessionChanges').then(m => ({ default: m.SessionChanges })));
const PreviewPane = lazy(() => import('../preview/PreviewPane').then(m => ({ default: m.PreviewPane })));

const PANES: { id: RightDrawerTab; label: string }[] = [
  { id: 'changes', label: 'Changes' },
  { id: 'preview', label: 'Preview' },
  { id: 'run', label: 'Run' },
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
      <div className={s.panelInner}>
        <Tabs value={pane} onValueChange={v => setPane(v as RightDrawerTab)} activationMode="automatic">
          <div className={s.inspTabs}>
            <TabsList aria-label="Inspector views">
              {PANES.map(p => <TabsTrigger key={p.id} value={p.id}>{p.label}</TabsTrigger>)}
            </TabsList>
          </div>
        </Tabs>
        {PANES.map(p => (
          <Activity key={p.id} mode={p.id === pane ? 'visible' : 'hidden'}>
            <div className={s.inspPane} role="tabpanel" aria-label={p.label}>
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
