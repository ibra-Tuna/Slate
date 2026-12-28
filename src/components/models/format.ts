export const gb = (b: number) => `${(b / 1e9).toFixed(1)} GB`;
export const ctxLabel = (n: number | null | undefined) => (n ? (n >= 1000 ? `${Math.round(n / 1024)}k` : String(n)) : null);
/** Imported local GGUFs use the slate-* aliases (Task 0.8). */
export const isLocalImport = (name: string) => /^slate-/.test(name);

export type ModelCategory = 'llm' | 'router' | 'stt' | 'tool' | 'tts' | 'vision';
const CATEGORIES: readonly ModelCategory[] = ['llm', 'router', 'stt', 'tool', 'tts', 'vision'];

/**
 * Local import aliases map to the on-disk category folders. Other models are labelled
 * from the capabilities/name the backend already returns; no folder scan is invented.
 */
export function modelCategory(name: string, capabilities?: readonly string[] | null): ModelCategory {
  // Ollama appends :latest to aliases; strip it before matching slate-* roles (CODE-91).
  const base = name.replace(/:latest$/, '');
  if (base === 'slate-unified' || base === 'slate-chat') return 'llm';
  if (base.startsWith('slate-')) {
    const suffix = base.slice('slate-'.length) as ModelCategory;
    if (CATEGORIES.includes(suffix)) return suffix;
  }
  if (capabilities?.includes('vision')) return 'vision';
  if (/whisper|parakeet|stt/i.test(name)) return 'stt';
  if (/tts|speech|voice/i.test(name)) return 'tts';
  return 'llm';
}
