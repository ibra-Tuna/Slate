import { useId, useMemo, useRef, useState } from 'react';
import { Command } from 'cmdk';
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

/** Ctrl+K palette: native dialog + cmdk command menu (A5.6, A11Y-1/4). */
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
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const rows = useMemo(() => rankCommands(cmds, query, recent), [cmds, query, recent]);

  const run = (row: Row | undefined) => {
    if (!row || !isEnabled(row.cmd)) return;
    onClose();
    noteRun(row.cmd.id);
    row.cmd.run();
  };

  let lastGroup = '';
  return (
    <Dialog open onClose={onClose} title="Command palette" bare labelledBy={`${listId}-label`} initialFocus={inputRef} className={s.palette}>
      <span id={`${listId}-label`} className="sr-only">Command palette</span>
      <Command label="Search commands" shouldFilter={false} loop className={s.root}>
        <div className={s.search}>
          <Icon name="search" size={16} />
          <Command.Input
            ref={inputRef}
            className={s.input}
            value={query}
            onValueChange={setQuery}
            aria-label="Search commands"
            placeholder="Type a command or search…"
          />
          <Kbd combo="Escape" />
        </div>
        <Command.List label="Commands" className={s.list}>
          {rows.length === 0 && <div className={s.empty}>No commands match</div>}
          {rows.map(r => {
            const head = r.group !== lastGroup ? r.group : null;
            lastGroup = r.group;
            const enabled = isEnabled(r.cmd);
            return (
              <div key={`${r.group}-${r.cmd.id}`} role="presentation">
                {head && <div className={s.group} role="presentation">{head}</div>}
                <Command.Item
                  value={`${r.group}-${r.cmd.id}`}
                  disabled={!enabled}
                  className={s.item}
                  onSelect={() => run(r)}
                >
                  <span className={s.ico} aria-hidden="true"><Icon name="command" size={16} /></span>
                  <span className={s.label}>{r.cmd.label}</span>
                  {!enabled && r.cmd.pending && <span className={s.note}>{r.cmd.pending}</span>}
                  {r.cmd.shortcut && <Kbd combo={r.cmd.shortcut} />}
                </Command.Item>
              </div>
            );
          })}
        </Command.List>
      </Command>
      <div className={s.foot} aria-hidden="true">
        <span>↑↓ move</span><span>enter run</span><span>esc close</span>
      </div>
    </Dialog>
  );
}
