import { useEffect, useRef } from 'react';
import { canonical, eventToCombo } from '../lib/shortcuts';
import { isEnabled, type AppCommand } from '../lib/commands';

export function isTextField(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !['checkbox', 'radio', 'button', 'submit', 'range', 'color'].includes(el.type);
  return (el as HTMLElement).isContentEditable === true;
}

/**
 * The one global keydown handler (§5.9 keyboard model). Esc is routed by LayerStack first
 * (capture phase). Here: global-scope commands. Inside a text field only Mod/F-key combos fire,
 * so typing `?` never opens the sheet.
 */
export function useGlobalShortcuts(commands: readonly AppCommand[]) {
  const ref = useRef(commands);
  ref.current = commands;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const combo = eventToCombo(e);
      if (!combo) return;
      const typing = isTextField(document.activeElement);
      if (typing && !/^(Mod\+|F\d{1,2}$)/.test(combo)) return;
      const cmd = ref.current.find(c => c.shortcut && (c.scope ?? 'global') === 'global' && canonical(c.shortcut) === combo);
      if (!cmd) return;
      e.preventDefault();
      if (isEnabled(cmd)) cmd.run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
