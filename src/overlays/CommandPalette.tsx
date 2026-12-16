import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from '../design/icons/Icon';
import { useCommands } from '../lib/CommandsContext';
import { isEnabled, type AppCommand } from '../lib/commands';
import { fuzzyScore } from '../lib/fuzzy';
import { Dialog } from '../primitives/Dialog';
import { Kbd } from '../primitives/Kbd';
import { useAppStore } from '../store/StoreProvider';
import s from './CommandPalette.module.css';

const GROUP_ORDER = ['Recent', 'Navigation', 'Actions', 'Session', 'View', 'Voice', 'Editing'] as const;

interface Row { cmd: AppCommand; group: string }

export function rankCommands(cmds: readonly AppCommand[], query: string, recent: readonly string[]): Row[] {
  if (!query.trim()) {
    const rec = recent.map(id => cmds.find(c => c.id === id)).filter((c): c is AppCommand => !!c && isEnabled(c));
    const rest = cmds.filter(c => !rec.includes(c));
    const rows: Row[] = [...rec.map(cmd => ({ cmd, group: 'Recent' })), ...rest.map(cmd => ({ cmd, group: cmd.group as string }))];
    return rows.sort((a, b) => GROUP_ORDER.indexOf(a.group as never) - GROUP_ORDER.indexOf(b.group as never));
  }
  return cmds
    .map(cmd => ({ cmd, score: Math.max(fuzzyScore(query, cmd.label) ?? -1, (fuzzyScore(query, cmd.keywords ?? '') ?? -1) - 50) }))
    .filter(r => r.score >= 0)
    .sort((a, b) => b.score - a.score || Number(isEnabled(b.cmd)) - Number(isEnabled(a.cmd)))
    .map(r => ({ cmd: r.cmd, group: 'Results' }));
}

/** Ctrl+K palette: native dialog + combobox/listbox with aria-activedescendant (§5.6, A11Y-1/4). */
export function CommandPalette() {
  const open = useAppStore(st => st.paletteOpen);
  const setOpen = useAppStore(st => st.setPaletteOpen);
  return open ? <PaletteBody onClose={() => setOpen(false)} /> : null;
}

function PaletteBody({ onClose }: { onClose: () => void }) {
  const cmds = useCommands();
  const recent = useAppStore(st => st.recentCommands);
  const noteRun = useAppStore(st => st.noteCommandRun);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const rows = useMemo(() => rankCommands(cmds, query, recent), [cmds, query, recent]);
  const safeActive = Math.min(active, Math.max(0, rows.length - 1));
  const optId = (i: number) => `${listId}-o${i}`;

  useLayoutEffect(() => {
    listRef.current?.querySelector(`#${CSS.escape(optId(safeActive))}`)?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeActive, rows]);

  const run = (row: Row | undefined) => {
    if (!row || !isEnabled(row.cmd)) return;
    onClose();
    noteRun(row.cmd.id);
    row.cmd.run();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const n = rows.length;
    if (!n) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((safeActive + 1) % n); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((safeActive - 1 + n) % n); }
    else if (e.key === 'Home' && e.ctrlKey) { e.preventDefault(); setActive(0); }
    else if (e.key === 'End' && e.ctrlKey) { e.preventDefault(); setActive(n - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); run(rows[safeActive]); }
  };

  let lastGroup = '';
  return (
    <Dialog open onClose={onClose} title="Command palette" bare labelledBy={`${listId}-label`} initialFocus={inputRef} className={s.palette}>
      <span id={`${listId}-label`} className="sr-only">Command palette</span>
      <div className={s.search}>
        <Icon name="search" size={16} />
        <input
          ref={inputRef}
          className={s.input}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={rows.length ? optId(safeActive) : undefined}
          aria-label="Search commands"
          placeholder="Type a command or search…"
          value={query}
          onChange={e => { setQuery(e.target.value); setActive(0); }}
          onKeyDown={onKeyDown}
          spellCheck={false}
          autoComplete="off"
        />
        <Kbd combo="Escape" />
      </div>
      <div ref={listRef} id={listId} role="listbox" aria-label="Commands" className={s.list}>
        {rows.length === 0 && <div className={s.empty}>No commands match</div>}
        {rows.map((r, i) => {
          const head = r.group !== lastGroup ? r.group : null;
          lastGroup = r.group;
          const enabled = isEnabled(r.cmd);
          return (
            <div key={`${r.group}-${r.cmd.id}`} role="presentation">
              {head && <div className={s.group} role="presentation">{head}</div>}
              <div
                id={optId(i)}
                role="option"
                aria-selected={i === safeActive}
                aria-disabled={!enabled || undefined}
                className={s.item}
                onMouseMove={() => i !== safeActive && setActive(i)}
                onClick={() => run(r)}
              >
                <span className={s.ico} aria-hidden="true"><Icon name="command" size={16} /></span>
                <span className={s.label}>{r.cmd.label}</span>
                {!enabled && r.cmd.pending && <span className={s.note}>{r.cmd.pending}</span>}
                {r.cmd.shortcut && <Kbd combo={r.cmd.shortcut} />}
              </div>
            </div>
          );
        })}
      </div>
      <div className={s.foot} aria-hidden="true">
        <span>↑↓ move</span><span>enter run</span><span>esc close</span>
      </div>
    </Dialog>
  );
}
