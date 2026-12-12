/**
 * Layer stack (§5.5, §5.9). Every open overlay (menu, popover, dialog, palette, sheet,
 * overlay panel, later Settings and the voice stage) registers here while open.
 * - Esc goes to the topmost layer only (one capture-phase listener).
 * - The opener is captured at push; focus returns to it on pop (A11Y-3).
 * - A layer opened from inside a menu returns focus to that menu's trigger.
 * One instance per app (created by LayerStackProvider), never a module singleton.
 */
export type LayerKind = 'menu' | 'popover' | 'dialog' | 'palette' | 'sheet' | 'panel' | 'settings' | 'voiceStage' | 'imageViewer';

export interface LayerOptions {
  kind: LayerKind;
  /** Called when Esc reaches this layer (it is the top). */
  onEscape: () => void;
  /** Return focus to the opener on pop (default true; Radix menus restore focus themselves). */
  returnFocus?: boolean;
  /** Explicit opener; defaults to document.activeElement at push time. */
  opener?: HTMLElement | null;
  /** Let Esc through to the component's own handler (uncontrolled Radix context menus). */
  passEscape?: boolean;
}

export interface LayerEntry extends Required<Omit<LayerOptions, 'opener'>> {
  id: number;
  opener: HTMLElement | null;
}

type Listener = (entries: readonly LayerEntry[]) => void;

export class LayerStack {
  private entries: LayerEntry[] = [];
  private listeners = new Set<Listener>();
  private nextId = 1;

  constructor(private readonly doc: Document = document) {}

  get size() {
    return this.entries.length;
  }
  top(): LayerEntry | undefined {
    return this.entries[this.entries.length - 1];
  }
  list(): readonly LayerEntry[] {
    return this.entries;
  }

  /** Registers an open layer. Returns `pop`, which is idempotent. */
  push(opts: LayerOptions): () => void {
    const entry: LayerEntry = {
      id: this.nextId++,
      kind: opts.kind,
      onEscape: opts.onEscape,
      returnFocus: opts.returnFocus ?? true,
      passEscape: opts.passEscape ?? false,
      opener: opts.opener !== undefined ? opts.opener : this.resolveOpener(),
    };
    this.entries.push(entry);
    this.emit();
    let popped = false;
    return () => {
      if (popped) return;
      popped = true;
      this.remove(entry);
    };
  }

  /** Esc handler: routes to the topmost layer. Returns true when a layer took it. */
  handleEscape(): boolean {
    const top = this.top();
    if (!top || top.passEscape) return false;
    top.onEscape();
    return true;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private remove(entry: LayerEntry) {
    const idx = this.entries.indexOf(entry);
    if (idx < 0) return;
    this.entries.splice(idx, 1);
    this.emit();
    if (!entry.returnFocus) return;
    const target = entry.opener;
    // Restore when the closed layer was the top one; a layer closing underneath a newer one
    // (a menu that launched a dialog) must not steal focus from it.
    const wasTop = idx === this.entries.length;
    if (wasTop && target && target.isConnected && !target.closest('[inert]')) target.focus({ preventScroll: true });
  }

  private resolveOpener(): HTMLElement | null {
    const active = this.doc.activeElement as HTMLElement | null;
    if (!active || active === this.doc.body) {
      return this.lastMenuOpener();
    }
    // launched from a menu item: return to that menu's trigger (A11Y-3)
    if (active.closest('[role="menu"],[role="menubar"] [role="menu"]')) {
      return this.lastMenuOpener() ?? active;
    }
    return active;
  }

  private lastMenuOpener(): HTMLElement | null {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i]!;
      if (e.kind === 'menu' && e.opener) return e.opener;
    }
    return null;
  }

  private emit() {
    for (const fn of this.listeners) fn(this.entries);
  }
}
