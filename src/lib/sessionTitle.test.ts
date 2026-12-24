import { describe, expect, it } from 'vitest';
import { displayTitle, DISPLAY_TITLE_MAX, singleLineTitle, SESSION_TITLE_FALLBACK } from './sessionTitle';

describe('sessionTitle', () => {
  it('collapses whitespace to one line and falls back when empty', () => {
    expect(singleLineTitle('  Refactor\n auth\tflow  ')).toBe('Refactor auth flow');
    expect(singleLineTitle('   ')).toBe(SESSION_TITLE_FALLBACK);
    expect(singleLineTitle(null, 'New project')).toBe('New project');
  });

  it('truncates deterministically at the display cap without splitting surrogate pairs', () => {
    const long = 'Ship the session title redesign and keep the tooltip exact';
    const shown = displayTitle(long, SESSION_TITLE_FALLBACK, 24);
    expect(Array.from(shown).length).toBeLessThanOrEqual(24);
    expect(Array.from(shown).length).toBeGreaterThan(20);
    expect(shown.endsWith('…')).toBe(true);
    expect(shown.endsWith(' …')).toBe(false);
    expect(displayTitle(long, SESSION_TITLE_FALLBACK, 24)).toBe(shown);
    expect(displayTitle('short title')).toBe('short title');
    expect(displayTitle('')).toBe(SESSION_TITLE_FALLBACK);

    const emoji = '🚀'.repeat(DISPLAY_TITLE_MAX + 4);
    expect(Array.from(displayTitle(emoji))).toHaveLength(DISPLAY_TITLE_MAX);
  });
});
