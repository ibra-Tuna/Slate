import { describe, expect, it } from 'vitest';
import { filterSlashCommands, SLASH_COMMANDS } from './slashCommands';

describe('slash commands', () => {
  it('includes the built-in quick actions', () => {
    expect(SLASH_COMMANDS.map(c => c.name)).toEqual(['plan', 'compact', 'new', 'model', 'review', 'init']);
  });

  it('ranks prefix matches first and fuzzy-matches names only', () => {
    expect(filterSlashCommands('re').map(c => c.name)).toEqual(['review']);
    expect(filterSlashCommands('pl').map(c => c.name)).toEqual(['plan']);
    expect(filterSlashCommands('zzzz')).toEqual([]);
    expect(filterSlashCommands('').length).toBe(SLASH_COMMANDS.length);
  });
});
