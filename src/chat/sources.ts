import { invoke } from '@tauri-apps/api/core';
import type { FileNode, SkillInfo } from '../shared/bindings';
import type { MentionCandidate } from '../shared/uiTypes';
import { fuzzyScore } from '../lib/fuzzy';

/**
 * Data sources for the composer menus. `list_skills` (Task 4.4) and `read_directory`
 * (Task 2.1) are not in the generated bindings yet, so they are invoked by name and an
 * unknown command yields an empty list. Swap to `commands.*` once the bindings carry them.
 */
export async function listSkills(): Promise<SkillInfo[] | null> {
  try {
    const skills = await invoke<SkillInfo[]>('list_skills');
    return skills.filter(s => s.enabled);
  } catch {
    // The capability is not registered in this build; null lets callers say so instead of
    // caching an empty list as if the workspace had no skills.
    return null;
  }
}

function flatten(nodes: FileNode[], out: MentionCandidate[] = []): MentionCandidate[] {
  for (const n of nodes) {
    out.push({ path: n.path, name: n.name, isDir: n.isDir });
    if (n.children) flatten(n.children, out);
  }
  return out;
}

/** Walks the workspace breadth-first (read_directory lists one level; folders load lazily), capped for huge trees. */
export async function listMentionCandidates(tabId: string, maxEntries = 20_000, maxDirs = 2_000): Promise<MentionCandidate[]> {
  const out: MentionCandidate[] = [];
  const queue: string[] = [''];
  let dirs = 0;
  try {
    while (queue.length && out.length < maxEntries && dirs < maxDirs) {
      const path = queue.shift()!;
      dirs++;
      const nodes = await invoke<FileNode[]>('read_directory', { tabId, path, depth: 1 });
      for (const n of nodes) {
        if (n.isDir) {
          if (n.children) flatten(n.children, out);
          else queue.push(n.path);
        } else out.push({ path: n.path, name: n.name, isDir: false });
      }
    }
  } catch {
    // Partial results beat none: the daemon or workspace may vanish mid-walk.
  }
  return out.filter(c => !c.isDir);
}

/** Ranks paths for a query: name prefix > path segment prefix > substring. */
export function filterMentions(all: MentionCandidate[], query: string, limit = 8): MentionCandidate[] {
  const q = query.toLowerCase();
  if (!q) return all.slice(0, limit);
  const scored: { c: MentionCandidate; s: number }[] = [];
  for (const c of all) {
    const p = c.path.toLowerCase();
    const n = c.name.toLowerCase();
    let s = -1;
    if (n.startsWith(q)) s = 3;
    else if (p.startsWith(q)) s = 2.5;
    else if (p.split('/').some(seg => seg.startsWith(q))) s = 2;
    else if (p.includes(q)) s = 1;
    else {
      const fuzzy = Math.max(fuzzyScore(q, c.name) ?? -1, fuzzyScore(q, c.path) ?? -1);
      if (fuzzy >= 0) s = 0.5 + fuzzy / 1000;
    }
    if (s >= 0) scored.push({ c, s: s - p.length / 1000 });
  }
  return scored.sort((a, b) => b.s - a.s).slice(0, limit).map(x => x.c);
}

export function filterSkills(all: SkillInfo[], query: string): SkillInfo[] {
  const q = query.toLowerCase();
  return all.filter(s => s.name.toLowerCase().startsWith(q) || (q.length > 1 && s.name.toLowerCase().includes(q))
    || (!/\s/.test(q) && q.length > 1 && fuzzyScore(q, s.name) !== null));
}
