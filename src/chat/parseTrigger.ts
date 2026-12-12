/**
 * `@file` / `/skill` token rules (CHAT-4, §5.6 PromptCapsule). A menu opens only when the
 * caret sits inside a token that *starts* with the trigger: the trigger is at the start of the
 * text or follows whitespace. `me@example.com`, `src/design/` and `a/b` never open a menu.
 * The query is the text from the trigger to the caret; whitespace ends the token.
 */
export interface Trigger {
  kind: '@' | '/';
  /** Index of the trigger character. */
  start: number;
  /** Text between the trigger and the caret. */
  query: string;
}

export function parseTrigger(text: string, caret: number): Trigger | null {
  if (caret < 1 || caret > text.length) return null;
  // Walk back to the start of the token that contains the caret.
  let i = caret - 1;
  while (i >= 0 && !/\s/.test(text[i]!)) i--;
  const start = i + 1;
  if (start >= caret) return null;
  const ch = text[start];
  if (ch !== '@' && ch !== '/') return null;
  const query = text.slice(start + 1, caret);
  // A second trigger char inside the query means it is a path or a mail address, not a menu token.
  if (ch === '/' && query.includes('/')) return null;
  if (ch === '@' && query.includes('@')) return null;
  return { kind: ch, start, query };
}

/**
 * Replaces the token from its start to the caret with `insert` (+ a trailing space) and returns
 * the new text and caret.
 */
export function applyTrigger(text: string, caret: number, trigger: Trigger, insert: string): { text: string; caret: number } {
  const before = text.slice(0, trigger.start);
  let after = text.slice(caret);
  // Keep exactly one space after the inserted token.
  if (after.startsWith(' ')) after = after.slice(1);
  const next = `${before}${insert} ${after}`;
  return { text: next, caret: before.length + insert.length + 1 };
}
