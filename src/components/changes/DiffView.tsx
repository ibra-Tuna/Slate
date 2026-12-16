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
    let oldLn = h.oldStart;
    let newLn = h.newStart;
    const rows = toRows(h.lines).map(row => {
      const oldNo = row.l && row.l.kind !== 'add' ? oldLn++ : null;
      const newNo = row.r && row.r.kind !== 'remove' ? newLn++ : null;
      return { row, oldNo, newNo };
    });
    return (
      <div className={s.split} role="table" aria-label="Side by side diff">
        {rows.map(({ row, oldNo, newNo }, i) => (
          <div key={i} className={s.splitRow} role="row">
            <code className={s.cell} data-kind={row.l?.kind ?? 'empty'} role="cell">
              <span className={s.ln} aria-hidden="true">{oldNo ?? ''}</span>
              {row.l ? <><span className={s.sign}>{SIGN[row.l.kind]}</span><span className={s.cellText}>{row.l.text}</span></> : null}
            </code>
            <code className={s.cell} data-kind={row.r?.kind ?? 'empty'} role="cell">
              <span className={s.ln} aria-hidden="true">{newNo ?? ''}</span>
              {row.r ? <><span className={s.sign}>{SIGN[row.r.kind]}</span><span className={s.cellText}>{row.r.text}</span></> : null}
            </code>
          </div>
        ))}
      </div>
    );
  }
  let oldLn = h.oldStart;
  let newLn = h.newStart;
  const lines = h.lines.map(l => {
    const oldNo = l.kind === 'add' ? null : oldLn++;
    const newNo = l.kind === 'remove' ? null : newLn++;
    return { l, oldNo, newNo };
  });
  return (
    <pre className={s.lines}>
      {lines.map(({ l, oldNo, newNo }, i) => (
        <code key={i} className={s.line} data-kind={l.kind}>
          <span className={s.gutter} aria-hidden="true"><span className={s.ln}>{oldNo ?? ''}</span><span className={s.ln}>{newNo ?? ''}</span></span>
          <span className={s.sign}>{SIGN[l.kind]}</span>
          <span className={s.text}>{l.text}</span>
        </code>
      ))}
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
