/**
 * Splits Markdown into top-level blocks at blank lines outside fenced code, so a streaming
 * reply re-parses only its tail block (completed blocks are memoized by source).
 * Lines indented under a list item stay with it.
 */
export function splitBlocks(md: string): string[] {
  const lines = md.split('\n');
  const blocks: string[] = [];
  let cur: string[] = [];
  let fence: string | null = null;
  let blankPending = false;
  const push = () => { if (cur.length) blocks.push(cur.join('\n')); cur = []; };
  for (const line of lines) {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      cur.push(line);
      if (m && m[1]!.startsWith(fence[0]!) && m[1]!.length >= fence.length && line.trim() === m[1]) fence = null;
      continue;
    }
    if (line.trim() === '') { blankPending = cur.length > 0; continue; }
    if (blankPending) {
      // Continuation of a list item (indented) or another item of the same list stays together.
      const continues = /^\s{2,}\S/.test(line) || (/^\s*([-*+]|\d+[.)])\s/.test(line) && /^\s*([-*+]|\d+[.)])\s/.test(cur[0] ?? ''));
      if (continues) cur.push('');
      else push();
      blankPending = false;
    }
    if (m) fence = m[1]!;
    cur.push(line);
  }
  push();
  return blocks;
}

/**
 * Streaming tail cleanup: a fence opener without its newline yet (```ts…) is held back so the
 * code header never shows a half-typed language label; a dangling emphasis marker is trimmed.
 */
export function stableTail(block: string): string {
  const lines = block.split('\n');
  const last = lines[lines.length - 1] ?? '';
  if (/^\s{0,3}(`{3,}|~{3,})[^`]*$/.test(last) && !block.slice(0, -last.length).match(/^\s{0,3}(`{3,}|~{3,})/m)) {
    return lines.slice(0, -1).join('\n');
  }
  return block.replace(/(\*{1,2}|_{1,2}|`)$/, '');
}
