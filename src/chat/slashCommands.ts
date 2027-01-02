import { fuzzyScore } from '../lib/fuzzy';

/** Built-in slash commands available in the composer (no external skill host required). */
export interface SlashCommand {
  name: string;
  detail: string;
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  { name: 'plan', detail: 'Toggle read-only Plan mode for this tab' },
  { name: 'compact', detail: 'Summarize older messages for the model (full history stays)' },
  { name: 'new', detail: 'Start a new session in this tab' },
  { name: 'model', detail: 'Switch model for this tab: /model <name>' },
  { name: 'review', detail: 'Open the Review pane' },
  { name: 'init', detail: 'Ask the agent to create AGENTS.md' },
];

export function filterSlashCommands(query: string): SlashCommand[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...SLASH_COMMANDS];
  const scored: { cmd: SlashCommand; score: number }[] = [];
  for (const cmd of SLASH_COMMANDS) {
    let score = -1;
    if (cmd.name.startsWith(q)) score = 3;
    else if (cmd.name.includes(q)) score = 2;
    else {
      const fuzzy = fuzzyScore(q, cmd.name);
      if (fuzzy !== null) score = 1 + fuzzy / 1000;
    }
    if (score >= 0) scored.push({ cmd, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.cmd.name.localeCompare(b.cmd.name)).map(x => x.cmd);
}
