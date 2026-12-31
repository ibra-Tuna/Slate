/** Remembered project folders for the project picker (local to this browser/webview). */

import { os } from './platform';

const KEY = 'slate.recentProjects';
const MAX_RECENTS = 12;

function read(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p): p is string => typeof p === 'string' && p.trim().length > 0).slice(0, MAX_RECENTS);
  } catch {
    return [];
  }
}

function write(list: string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch { /* storage unavailable */ }
}

/** Most recently opened project folders, newest first. */
export function recentProjects(): string[] {
  if (typeof localStorage === 'undefined') return [];
  return read();
}

/** Records `path` as the newest recent project (deduplicated, bounded). */
export function rememberProject(path: string): void {
  const clean = path.trim();
  if (!clean || typeof localStorage === 'undefined') return;
  const next = [clean, ...read().filter(p => (os === 'windows' ? p.toLowerCase() !== clean.toLowerCase() : p !== clean))].slice(0, MAX_RECENTS);
  write(next);
}

export function forgetRecentProject(path: string): void {
  if (typeof localStorage === 'undefined') return;
  write(read().filter(p => p !== path));
}
