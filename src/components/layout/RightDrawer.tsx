import { Activity, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useLayer } from '../../primitives/LayerStackProvider';
import { Tabs, TabsList, TabsTrigger } from '../../primitives/Tabs';
import type { RightDrawerTab } from '../../shared/bindings';
import { inspectorVisible, panelMode, resolvedInspectorWidth } from '../../store/slices/layout';
import { useAppStore } from '../../store/StoreProvider';
import { EmptyState } from './EmptyState';
import s from './Shell.module.css';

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
              {p.id === 'changes' && <EmptyState glyph="all-reviewed" title="No changes yet" hint="Edits Karen makes in this session appear here, ready to keep or revert." />}
              {p.id === 'preview' && <EmptyState glyph="no-results" title="Nothing to preview" hint="Open a file from the tree or a message to preview it." />}
              {p.id === 'run' && <EmptyState glyph="terminal-empty" title="No dev server running" hint="Start your project's dev server to see it live here." />}
              {p.id === 'session' && <EmptyState glyph="thinking-glyph" title="No model loaded" hint="Runtime, context use and speed show up once a reply streams." />}
            </div>
          </Activity>
        ))}
      </div>
    </aside>
  );
}
