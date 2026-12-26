import { Activity, type CSSProperties, Suspense, useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { lazyPreload } from '../../lib/lazyPreload';
import { ariaKeys } from '../../lib/shortcuts';
import { Button } from '../../primitives/Button';
import { IconButton } from '../../primitives/IconButton';
import { useLayerStack } from '../../primitives/LayerStackProvider';
import { SkeletonRows } from '../../primitives/Skeleton';
import { useFocusReturn } from '../../hooks/useFocusReturn';
import { prefersReducedMotion } from '../../lib/motionPref';
import { commands } from '../../shared/bindings';
import { useAppStore } from '../../store/StoreProvider';
import { forgetTab, useTerminalStatus } from '../terminal/sessions';
import { usePanelPresence } from './usePanelPresence';
import s from './BottomTerminal.module.css';

// xterm-style renderer chunk: preloaded during boot, lazy fallback for isolated tests.
const TerminalViewLazy = lazyPreload(() => import('../terminal/TerminalView'));
const TerminalView = TerminalViewLazy.Component;
export const preloadTerminalView = TerminalViewLazy.preload;

function statusText(state: string, code?: number | null): string {
  switch (state) {
    case 'starting': return '— starting';
    case 'running': return '— running';
    case 'exited': return code == null ? '— exited' : `— exited (${code})`;
    case 'error': return '— failed to start';
    default: return '— not started';
  }
}

/**
 * Terminal bar (36px, always visible) + collapsible body (grid rows 0fr→1fr; content stays
 * mounted in <Activity>). One PTY per project tab: collapsing never kills it; closing the
 * tab does (`kill_terminal`, and `close_tab` on the Rust side).
 */
export function BottomTerminal() {
  const { open, height, toggle, tabs, activeTabId } = useAppStore(useShallow(st => ({
    open: st.settings.ui.terminalOpen, height: st.terminalHeight, toggle: st.toggleTerminal, tabs: st.tabs, activeTabId: st.activeTabId,
  })));
  const [visited, setVisited] = useState<string[]>([]);
  const [settled, setSettled] = useState(open);
  const stack = useLayerStack();
  const presence = usePanelPresence(open, true);
  // Terminal content keeps one stable viewport size while the panel height animates; fitting and
  // PTY resizes wait until the open transition settles (reduced motion snaps immediately).
  useEffect(() => {
    if (!presence.open) { setSettled(false); return; }
    const timer = window.setTimeout(() => setSettled(true), prefersReducedMotion() ? 0 : 240);
    return () => window.clearTimeout(timer);
  }, [presence.open]);
  const bodyVisible = open || presence.phase === 'closing';
  const active = tabs.find(t => t.id === activeTabId) ?? null;
  const activeId = active?.id ?? null;
  const hasRoot = !!active?.workspaceRoot;
  const { status, controls } = useTerminalStatus(activeId);
  useFocusReturn(open);

  // Mount a view for every tab the terminal was opened on (their shells stay alive).
  if (open && hasRoot && active && !visited.includes(active.id)) setVisited([...visited, active.id]);

  // A closed tab loses its shell.
  useEffect(() => {
    const live = new Set(tabs.map(t => t.id));
    const gone = visited.filter(id => !live.has(id));
    if (gone.length === 0) return;
    for (const id of gone) {
      commands.killTerminal(id).catch(() => {});
      forgetTab(id);
    }
    setVisited(v => v.filter(id => live.has(id)));
  }, [tabs, visited]);

  // Ctrl+` toggles from anywhere (also while the terminal has focus), unless a layer is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // UI-27: a side panel is not a blocking layer for the terminal toggle either.
      if (e.defaultPrevented || stack.list().some(l => l.kind !== 'panel')) return;
      if (e.ctrlKey && !e.altKey && !e.metaKey && (e.key === '`' || e.code === 'Backquote')) {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [toggle, stack]);

  // Focus the shell when the terminal opens or another project tab is chosen (CODE-16):
  // do not depend on the tab object, which changes whenever a message or file opens.
  useEffect(() => {
    if (!open || !activeId) return;
    const id = setTimeout(() => controls?.focus(), 60);
    return () => clearTimeout(id);
  }, [open, activeId, controls]);

  const canRestart = hasRoot && !!controls;
  return (
    <section
      className={s.terminal}
      aria-label="Terminal"
      data-open={presence.open ? '' : undefined}
      data-closing={presence.closing ? '' : undefined}
      style={{ '--term-open-h': `${height}px` } as CSSProperties}
    >
      <div className={s.termBar}>
        <button type="button" className={s.termToggle} aria-expanded={open} aria-controls="terminal-body" aria-keyshortcuts={`${ariaKeys('Mod+J')} Control+\``} onClick={toggle}>
          <Icon name="terminal" size={14} animate />
          <span className={s.termLabel}>Terminal</span>
          <span className={s.termMeta} data-terminal-state={status.state}>{statusText(status.state, status.code)}</span>
        </button>
        <span className={s.termFill} onClick={toggle} aria-hidden="true" />
        <div className={s.termActions}>
          <Button size="sm" variant="ghost" disabled={!controls} onClick={() => controls?.clear()}>Clear</Button>
          <Button size="sm" variant="ghost" disabled={!canRestart} onClick={() => controls?.restart()}>Restart</Button>
          <IconButton
            icon="chevron-down"
            iconNode={<AnimatedIcon name="chevron-toggle" size={16} state={open ? 'expanded' : 'collapsed'} />}
            size="sm"
            className={s.termChev}
            label={open ? 'Collapse terminal' : 'Expand terminal'}
            shortcut="Mod+J"
            onClick={toggle}
          />
        </div>
      </div>
      <div className={s.termBody} id="terminal-body" inert={!open}>
        <div className={s.termBodyFill}>
          <Activity mode={bodyVisible ? 'visible' : 'hidden'}>
            {status.state === 'error' && (
              <div className={s.termError} role="alert">
                <AnimatedIcon name="warning" size={14} play={1} />
                <span className={s.termErrorText}>{status.message ?? 'The terminal could not start.'}</span>
                <Button size="sm" variant="ghost" icon="refresh" disabled={!canRestart} onClick={() => controls?.restart()}>Retry</Button>
              </div>
            )}
            <div className={s.termViews}>
              {visited.length === 0 && (
                hasRoot
                  ? <SkeletonRows className={s.termSkeleton} label="Starting terminal" count={7} rowHeight={16} gap={8} />
                  : <div className={s.termBodyInner}>Open a folder to start a terminal</div>
              )}
              <Suspense fallback={<SkeletonRows className={s.termSkeleton} label="Starting terminal" count={7} rowHeight={16} gap={8} />}>
                {visited.filter(id => tabs.some(t => t.id === id)).map(id => (
                  <TerminalView key={id} tabId={id} visible={id === activeTabId} settled={presence.open && settled} />
                ))}
              </Suspense>
            </div>
          </Activity>
        </div>
      </div>
    </section>
  );
}
