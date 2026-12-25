import { isMac as defaultIsMac } from './platform';

/**
 * Shortcut model (§5.9). Canonical combos look like `Mod+Shift+K`: `Mod` is Ctrl on
 * Windows/Linux and ⌘ on macOS; modifier order is Mod, Alt, Shift; the key is upper-case
 * for letters, otherwise the KeyboardEvent key name (`Enter`, `Escape`, `F11`, `,`, `?`, `` ` ``).
 */
export type ShortcutScope = 'global' | 'composer' | 'voiceStage' | 'approval';

const MOD_ORDER = ['Mod', 'Alt', 'Shift'] as const;
const KEY_ALIASES: Record<string, string> = { ' ': 'Space', Esc: 'Escape', Spacebar: 'Space', Del: 'Delete' };
/** Shifted symbols whose key already implies Shift (so `?` is not `Shift+?`). */
const SHIFTED_SYMBOLS = new Set(['?', '!', '@', '#', '$', '%', '^', '&', '*', '(', ')', '_', '+', '{', '}', '|', ':', '"', '<', '>', '~']);

export function normalizeKey(key: string): string {
  const k = KEY_ALIASES[key] ?? key;
  return k.length === 1 ? k.toUpperCase() : k;
}

/** Parses and re-emits a combo in canonical order; returns null when it has no key. */
export function canonical(combo: string): string | null {
  const parts = combo.split('+').map(p => p.trim()).filter(Boolean);
  // "Mod++" style (plus key) is not supported; use "=".
  const mods = new Set<string>();
  let key: string | null = null;
  for (const p of parts) {
    const low = p.toLowerCase();
    if (low === 'mod' || low === 'ctrl' || low === 'cmd' || low === 'meta' || low === 'control') mods.add('Mod');
    else if (low === 'alt' || low === 'option') mods.add('Alt');
    else if (low === 'shift') mods.add('Shift');
    else key = normalizeKey(p);
  }
  if (!key) return null;
  if (SHIFTED_SYMBOLS.has(key)) mods.delete('Shift');
  return [...MOD_ORDER.filter(m => mods.has(m)), key].join('+');
}

/** Combo for a keydown, or null for a bare modifier press. */
export function eventToCombo(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'> & { code?: string }, mac = defaultIsMac): string | null {
  if (['Control', 'Meta', 'Alt', 'Shift', 'AltGraph', 'CapsLock'].includes(e.key)) return null;
  const parts: string[] = [];
  if (mac ? e.metaKey : e.ctrlKey) parts.push('Mod');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  // CODE-66: on Russian/Greek layouts e.key is not a Latin letter; use the physical key.
  let key = e.key;
  if (key.length === 1 && key.charCodeAt(0) > 127 && e.code && /^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  parts.push(key);
  return canonical(parts.join('+'));
}

export const matches = (e: KeyboardEvent, combo: string, mac = defaultIsMac) => eventToCombo(e, mac) === canonical(combo);

/** Key caps for display: ['Ctrl', 'Shift', 'K'] or ['⌘', '⇧', 'K']. */
export function comboKeys(combo: string, mac = defaultIsMac): string[] {
  const c = canonical(combo);
  if (!c) return [];
  return c.split('+').map(p => {
    if (p === 'Mod') return mac ? '⌘' : 'Ctrl';
    if (p === 'Alt') return mac ? '⌥' : 'Alt';
    if (p === 'Shift') return mac ? '⇧' : 'Shift';
    if (p === 'Escape') return 'Esc';
    if (p === 'ArrowUp') return '↑';
    if (p === 'ArrowDown') return '↓';
    if (p === 'ArrowLeft') return '←';
    if (p === 'ArrowRight') return '→';
    return p;
  });
}
/** "Ctrl K" style text for tooltips and menus. */
export const formatCombo = (combo: string, mac = defaultIsMac) => comboKeys(combo, mac).join(mac ? '' : ' ');
/** aria-keyshortcuts value ("Control+Shift+K"). */
export const ariaKeys = (combo: string, mac = defaultIsMac) =>
  (canonical(combo) ?? '').replace('Mod', mac ? 'Meta' : 'Control');

export interface Binding {
  id: string;
  combo: string;
  scope: ShortcutScope;
}
export interface Conflict {
  combo: string;
  scope: ShortcutScope;
  ids: string[];
}

/** A bare printable key (no Mod/Alt) is only allowed in the voice stage scope (§5.9 rules). */
export function isBareKey(combo: string): boolean {
  const c = canonical(combo);
  if (!c) return false;
  const parts = c.split('+');
  const key = parts[parts.length - 1]!;
  const mods = parts.slice(0, -1).filter(m => m !== 'Shift');
  return mods.length === 0 && (key.length === 1 || key === 'Space');
}

export class ShortcutRegistry {
  private bindings = new Map<string, Binding>();

  register(id: string, combo: string, scope: ShortcutScope = 'global'): void {
    const err = this.validate(combo, scope);
    if (err) throw new Error(`${id}: ${err}`);
    this.bindings.set(id, { id, combo: canonical(combo)!, scope });
  }
  unregister(id: string) {
    this.bindings.delete(id);
  }
  get(id: string) {
    return this.bindings.get(id);
  }
  all(): Binding[] {
    return [...this.bindings.values()];
  }

  /** Returns an error message, or null when the combo can be bound in that scope. */
  validate(combo: string, scope: ShortcutScope = 'global'): string | null {
    if (!canonical(combo)) return 'no key in combo';
    if (isBareKey(combo) && scope !== 'voiceStage') return 'single-letter shortcuts are only allowed in the voice stage';
    return null;
  }

  /** Same combo in the same scope (global also clashes with every scope). */
  detectConflicts(): Conflict[] {
    const groups = new Map<string, Binding[]>();
    for (const b of this.bindings.values()) {
      const key = `${b.scope}|${b.combo}`;
      groups.set(key, [...(groups.get(key) ?? []), b]);
    }
    const out: Conflict[] = [];
    for (const [key, list] of groups) {
      const [scope, combo] = key.split('|') as [ShortcutScope, string];
      const globalClash = scope !== 'global' ? groups.get(`global|${combo}`) ?? [] : [];
      const ids = [...list, ...globalClash].map(b => b.id);
      if (ids.length > 1) out.push({ combo, scope, ids });
    }
    return out;
  }

  /** Which ids would clash if `combo` were bound to `id` in `scope` (recorder UI). */
  conflictsFor(id: string, combo: string, scope: ShortcutScope = 'global'): string[] {
    const c = canonical(combo);
    return this.all()
      .filter(b => b.id !== id && b.combo === c && (b.scope === scope || b.scope === 'global' || scope === 'global'))
      .map(b => b.id);
  }

  /** Recorder: turns a keydown into a combo, or null while only modifiers are held. */
  record(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>, mac = defaultIsMac): string | null {
    return eventToCombo(e, mac);
  }
}
