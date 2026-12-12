import { useMemo, useRef, useState } from 'react';
import { useCommands } from '../lib/CommandsContext';
import { Dialog } from '../primitives/Dialog';
import { Kbd } from '../primitives/Kbd';
import { useAppStore } from '../store/StoreProvider';
import s from './ShortcutsSheet.module.css';

/** Contextual keys that are not commands (§5.9 keyboard model). */
const CONTEXT_KEYS: { group: string; label: string; combo: string; scope: string }[] = [
  { group: 'Composer', label: 'Send (queue while streaming)', combo: 'Enter', scope: 'composer' },
  { group: 'Composer', label: 'New line', combo: 'Shift+Enter', scope: 'composer' },
  { group: 'Composer', label: 'Close menu, else stop streaming', combo: 'Escape', scope: 'composer' },
  { group: 'Composer', label: 'Edit last message', combo: 'ArrowUp', scope: 'empty composer' },
  { group: 'Approvals', label: 'Allow / Deny', combo: 'Enter', scope: 'focused card' },
  { group: 'Approvals', label: 'Focus oldest pending approval', combo: 'Mod+Shift+A', scope: 'global' },
  { group: 'Voice', label: 'Mute / unmute', combo: 'M', scope: 'voice stage' },
  { group: 'Voice', label: 'Interrupt', combo: 'Space', scope: 'voice stage' },
  { group: 'Voice', label: 'End voice', combo: 'Mod+Shift+E', scope: 'while live' },
  { group: 'Navigation', label: 'Close the top layer', combo: 'Escape', scope: 'any layer' },
  { group: 'Navigation', label: 'Cycle regions', combo: 'F6', scope: 'global' },
];

/** "?" sheet rendered from the command registry, with a filter focused on every open (A11Y-1). */
export function ShortcutsSheet() {
  const open = useAppStore(st => st.shortcutsOpen);
  const setOpen = useAppStore(st => st.setShortcutsOpen);
  return open ? <SheetBody onClose={() => setOpen(false)} /> : null;
}

function SheetBody({ onClose }: { onClose: () => void }) {
  const cmds = useCommands();
  const [q, setQ] = useState('');
  const filterRef = useRef<HTMLInputElement>(null);
  const groups = useMemo(() => {
    const rows = [
      ...cmds.filter(c => c.shortcut).map(c => ({ group: c.group as string, label: c.label, combo: c.shortcut!, scope: '' })),
      ...CONTEXT_KEYS,
    ];
    const needle = q.trim().toLowerCase();
    const hit = rows.filter(r => !needle || r.label.toLowerCase().includes(needle) || r.combo.toLowerCase().includes(needle) || r.group.toLowerCase().includes(needle));
    const map = new Map<string, typeof hit>();
    for (const r of hit) map.set(r.group, [...(map.get(r.group) ?? []), r]);
    return [...map.entries()];
  }, [cmds, q]);

  return (
    <Dialog open onClose={onClose} title="Keyboard shortcuts" size="wide" initialFocus={filterRef} className={s.sheet}>
      <input ref={filterRef} className={s.filter} placeholder="Filter shortcuts…" aria-label="Filter shortcuts" value={q} onChange={e => setQ(e.target.value)} />
      <div className={s.groups}>
        {groups.length === 0 && <div className={s.empty}>No shortcuts match “{q}”</div>}
        {groups.map(([g, rows]) => (
          <section key={g} aria-label={g}>
            <h3 className={s.groupTitle}>{g}</h3>
            {rows.map(r => (
              <div key={`${r.label}-${r.combo}`} className={s.row}>
                <span className={s.label}>{r.label}</span>
                {r.scope && <span className={s.scope}>{r.scope}</span>}
                <Kbd combo={r.combo} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </Dialog>
  );
}
