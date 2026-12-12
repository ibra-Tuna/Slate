import type { DiffHunk, DiffLine } from '../../shared/bindings';
import { Button } from '../../primitives/Button';
import s from './Changes.module.css';

export type DiffMode = 'unified' | 'split';

export function diffStats(hunks: readonly DiffHunk[]) {
  let add = 0, remove = 0;
  for (const h of hunks) for (const l of h.lines) { if (l.kind === 'add') add++; else if (l.kind === 'remove') remove++; }
  return { add, remove };
}

const SIGN: Record<DiffLine['kind'], string> = { add: '+', remove: '−', context: ' ' };

/** Pair removed and added runs side by side; context lines mirror on both sides. */
function toRows(lines: readonly DiffLine[]): { l: DiffLine | null; r: DiffLine | null }[] {
  const rows: { l: DiffLine | null; r: DiffLine | null }[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.kind === 'context') { rows.push({ l: line, r: line }); i++; continue; }
    const rem: DiffLine[] = [], add: DiffLine[] = [];
    while (i < lines.length && lines[i]!.kind !== 'context') { (lines[i]!.kind === 'remove' ? rem : add).push(lines[i]!); i++; }
    for (let k = 0; k < Math.max(rem.length, add.length); k++) rows.push({ l: rem[k] ?? null, r: add[k] ?? null });
  }
  return rows;
}

function Hunk({ h, mode }: { h: DiffHunk; mode: DiffMode }) {
  if (mode === 'split') {
    return (
      <div className={s.split} role="table" aria-label="Side by side diff">
        {toRows(h.lines).map((row, i) => (
          <div key={i} className={s.splitRow} role="row">
            <code className={s.cell} data-kind={row.l?.kind ?? 'empty'} role="cell">{row.l ? `${SIGN[row.l.kind]} ${row.l.text}` : ''}</code>
            <code className={s.cell} data-kind={row.r?.kind ?? 'empty'} role="cell">{row.r ? `${SIGN[row.r.kind]} ${row.r.text}` : ''}</code>
          </div>
        ))}
      </div>
    );
  }
  return (
    <pre className={s.lines}>
      {h.lines.map((l, i) => <code key={i} className={s.line} data-kind={l.kind}>{SIGN[l.kind]} {l.text}{'\n'}</code>)}
    </pre>
  );
}

/** Hunks as unified or side-by-side lines. Hunk data comes from Rust; nothing is diffed here. */
export function DiffView({ hunks, mode, onRevertHunk }: { hunks: readonly DiffHunk[]; mode: DiffMode; onRevertHunk?: (index: number) => void }) {
  return (
    <div className={s.diffView} data-mode={mode}>
      {hunks.map((h, i) => (
        <section key={i} className={s.hunk} aria-label={`Hunk ${i + 1}`}>
          <header className={s.hunkHead}>
            <code className={s.range}>@@ −{h.oldStart},{h.oldLines} +{h.newStart},{h.newLines} @@</code>
            {onRevertHunk && <Button size="sm" variant="ghost" onClick={() => onRevertHunk(i)} aria-label={`Revert hunk ${i + 1}`}>Revert hunk</Button>}
          </header>
          <Hunk h={h} mode={mode} />
        </section>
      ))}
    </div>
  );
}
