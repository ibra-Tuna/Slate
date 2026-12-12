import type { AppStore } from '../store/createAppStore';
import { inspectorVisible } from '../store/slices/layout';

/**
 * Opens a workspace file in the inspector's Preview pane: records `openFilePath` on the active
 * tab, selects the Preview pane and reveals the inspector if it is hidden.
 */
export function openFileInPreview(store: AppStore, path: string, tabId?: string): void {
  const st = store.getState();
  const target = tabId ?? st.activeTabId;
  if (!target || !path) return;
  store.setState(s => ({ tabs: s.tabs.map(t => (t.id === target ? { ...t, openFilePath: path } : t)) }));
  st.setRightDrawerTab('preview', target);
  if (!inspectorVisible(store.getState())) store.getState().toggleInspector();
}

/** Closes the preview tab of a project tab. */
export function closeFilePreview(store: AppStore, tabId?: string): void {
  const target = tabId ?? store.getState().activeTabId;
  store.setState(s => ({ tabs: s.tabs.map(t => (t.id === target ? { ...t, openFilePath: null } : t)) }));
}

/**
 * Workspace-relative path for a link in model output, or null when the link is not a file link.
 * Accepts `file:src/a.ts`, `file:///x` is rejected (absolute), `[file:src/a.ts]` chips and plain
 * relative paths with an extension. Anything with another scheme, `..` segments or an absolute
 * root is refused (the Rust sandbox is the real gate; this keeps the UI honest).
 */
export function fileLinkPath(href: string | undefined): string | null {
  if (!href) return null;
  let p = href.trim();
  if (/^file:/i.test(p)) p = p.replace(/^file:/i, '');
  else if (/^[a-z][a-z0-9+.-]*:/i.test(p) || p.startsWith('#') || p.startsWith('//')) return null;
  else if (!/\.[A-Za-z0-9]{1,8}(:\d+)?$/.test(p)) return null;
  p = p.replace(/^\.\//, '').replace(/:\d+$/, '');
  try { p = decodeURIComponent(p); } catch { return null; }
  if (!p || p.startsWith('/') || p.startsWith('\\') || /^[A-Za-z]:/.test(p) || p.split(/[\\/]/).includes('..')) return null;
  return p.replace(/\\/g, '/');
}

type Opener = (path: string) => void;
let opener: Opener | null = null;
/** The app shell registers the store-bound opener so Markdown links can open files. */
export function registerFileOpener(fn: Opener | null): void { opener = fn; }
/** Opens `href` in the previewer if it is a file link; returns whether it was handled. */
export function openFileLink(href: string | undefined): boolean {
  const p = fileLinkPath(href);
  if (!p || !opener) return false;
  opener(p);
  return true;
}
