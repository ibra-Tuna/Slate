import type { AppStore } from '../store/createAppStore';
import { drawerVisible, inspectorVisible, leftPaneOf } from '../store/slices/layout';

export type FocusRegion = 'rail' | 'drawer' | 'chat' | 'inspector' | 'terminal';

const REGION_ORDER: FocusRegion[] = ['rail', 'drawer', 'chat', 'inspector', 'terminal'];

function focusFirst(selector: string, root: ParentNode = document, tries = 8): boolean {
  for (let i = 0; i < tries; i++) {
    const el = root.querySelector<HTMLElement>(selector);
    if (el && !el.closest('[inert]')) {
      el.focus({ preventScroll: true });
      return true;
    }
  }
  return false;
}

/** Focuses the first useful control in a left pane (thread row, checkpoint row or file row). */
export function focusPaneFirst(pane: 'threads' | 'history' | 'files'): void {
  if (typeof document === 'undefined') return;
  const run = () => {
    if (typeof document === 'undefined') return false;
    const root = document.querySelector<HTMLElement>(`[data-pane="${pane}"]`);
    if (!root) return false;
    const preferred = root.querySelector<HTMLElement>('[data-pane-first]')
      ?? root.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')
      ?? root.querySelector<HTMLElement>('[role="treeitem"]')
      ?? root.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled])');
    if (!preferred || preferred.closest('[inert]')) return false;
    preferred.focus({ preventScroll: true });
    preferred.scrollIntoView?.({ block: 'nearest' });
    return true;
  };
  // Wait for the panel to mount/open (lazy panes and folder reads may need a few frames).
  // Stop quietly if the document is torn down (tests/unmount) so no timer outlives the page.
  let tries = 0;
  const attempt = () => {
    if (typeof document === 'undefined') return;
    if (run() || ++tries >= 25) return;
    setTimeout(attempt, 25);
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(attempt);
  else setTimeout(attempt, 0);
}

/** Focuses the file tree after opening a folder (CODE-81/UI-5). */
export function focusFileTree(): void {
  focusPaneFirst('files');
}

function regionAvailable(store: AppStore, region: FocusRegion): boolean {
  const st = store.getState();
  switch (region) {
    case 'rail': return true;
    case 'drawer': return drawerVisible(st);
    case 'chat': return true;
    case 'inspector': return inspectorVisible(st);
    case 'terminal': return true;
  }
}

function currentRegion(): FocusRegion | null {
  const el = document.activeElement;
  if (!(el instanceof Element)) return null;
  if (el.closest('nav[aria-label="Sections"]')) return 'rail';
  if (el.closest('aside[aria-label="Inspector"]')) return 'inspector';
  if (el.closest('section[aria-label="Terminal"]')) return 'terminal';
  if (el.closest('aside[aria-label="Threads"], aside[aria-label="History"], aside[aria-label="Files"]')) return 'drawer';
  if (el.closest('#chat-main')) return 'chat';
  return null;
}

function focusRegion(store: AppStore, region: FocusRegion): void {
  switch (region) {
    case 'rail': {
      const nav = document.querySelector<HTMLElement>('nav[aria-label="Sections"]');
      if (!nav) return;
      (nav.querySelector<HTMLElement>('button[aria-current="page"]') ?? nav.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
      return;
    }
    case 'drawer': {
      const pane = leftPaneOf(store.getState());
      focusPaneFirst(pane);
      return;
    }
    case 'chat': {
      const input = document.getElementById('composer-input');
      if (input) input.focus({ preventScroll: true });
      else document.getElementById('chat-main')?.focus({ preventScroll: true });
      return;
    }
    case 'inspector': {
      const aside = document.querySelector<HTMLElement>('aside[aria-label="Inspector"]');
      if (!aside) return;
      const target = aside.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
        ?? aside.querySelector<HTMLElement>('[role="tab"]')
        ?? aside.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled])');
      target?.focus({ preventScroll: true });
      return;
    }
    case 'terminal': {
      const section = document.querySelector<HTMLElement>('section[aria-label="Terminal"]');
      if (!section) return;
      const toggle = section.querySelector<HTMLElement>('button[aria-controls="terminal-body"]');
      if (toggle) {
        toggle.focus({ preventScroll: true });
        return;
      }
      focusFirst('button:not([disabled]), textarea, input', section);
      return;
    }
  }
}

/** F6 / Shift+F6: cycles rail → drawer → chat → inspector → terminal, skipping closed panels. */
export function cycleRegion(store: AppStore, dir: 1 | -1): void {
  const available = REGION_ORDER.filter(r => regionAvailable(store, r));
  if (!available.length) return;
  const current = currentRegion();
  const idx = current ? available.indexOf(current) : -1;
  const next = idx < 0
    ? (dir > 0 ? available[0]! : available[available.length - 1]!)
    : available[(idx + dir + available.length) % available.length]!;
  focusRegion(store, next);
}
