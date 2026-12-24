import type { LeftPane } from '../../shared/uiTypes';
import type { AppState, SliceCreator } from '../types';

/** §5.1: ≤1060px the drawer and inspector become overlays above a scrim. */
export const OVERLAY_BREAKPOINT = 1060;
/** Mirrors --rail-w in tokens.css; Shell grid and title-bar brand slot share that token. */
export const RAIL_W = 44;
export const CENTER_MIN = 420;
/**
 * Everything that is not a panel: the left rail and the chat minimum. The docked shell is flush
 * (`.main` gap 0, `.shell` padding 0) and the splitter tracks are 0-wide, so drawer and
 * inspector widths add directly; keep this in sync with tokens.css (--rail-w, --center-min).
 */
const DOCKED_CHROME = RAIL_W + CENTER_MIN;
export const LIMITS = {
  drawer: { min: 240, max: 420 },
  inspector: { min: 300, max: 480 },
  terminal: { min: 120, max: 480 },
} as const;
/** Mirrors `ui.terminalHeight` in defaults.ts; reset returns here, not to a literal in the shell. */
export const DEFAULT_TERMINAL_H = 260;
/** Rust's UiPrefs defaults; a stored width equal to these means "token default". */
const RUST_DEFAULT_WIDTH = { drawer: 280, inspector: 420 } as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Mirrors --drawer-w / --insp-w in tokens.css. */
export const tokenDrawerWidth = (vw: number) => clamp(Math.round(vw * 0.21), 272, 320);
export const tokenInspectorWidth = (vw: number) => clamp(Math.round(vw * 0.26), 344, 396);

export type OverlayPanel = 'drawer' | 'inspector' | null;

export interface LayoutSlice {
  viewportWidth: number;
  /** Which panel is open as an overlay (≤1060px). Docked visibility lives in settings.ui. */
  overlayPanel: OverlayPanel;
  /** Splitter overrides in px; null = token default. */
  drawerWidth: number | null;
  inspectorWidth: number | null;
  terminalHeight: number;
  paletteOpen: boolean;
  shortcutsOpen: boolean;
  /** Most recent first, for the palette (session only). */
  recentCommands: string[];
  imageViewer: { src: string; alt: string } | null;
  openImage: (img: { src: string; alt: string } | null) => void;
  noteCommandRun: (id: string) => void;
  setViewportWidth: (w: number) => void;
  toggleDrawer: () => void;
  /** Rail click / Ctrl+1-3: opens the drawer at a pane; clicking the active pane closes it. */
  openPane: (pane: LeftPane, opts?: { toggle?: boolean }) => void;
  toggleInspector: () => void;
  toggleTerminal: () => void;
  closeOverlayPanel: () => void;
  setDrawerWidth: (w: number | null, persist?: boolean) => void;
  setInspectorWidth: (w: number | null, persist?: boolean) => void;
  setTerminalHeight: (h: number, persist?: boolean) => void;
  setPaletteOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  hydrateLayout: () => void;
}

export const panelMode = (s: Pick<AppState, 'viewportWidth'>) =>
  (s.viewportWidth <= OVERLAY_BREAKPOINT ? 'overlay' : 'docked') as 'overlay' | 'docked';
export const drawerVisible = (s: AppState) =>
  panelMode(s) === 'docked' ? s.settings.ui.drawerOpen : s.overlayPanel === 'drawer';
export const inspectorVisible = (s: AppState) =>
  panelMode(s) === 'docked' ? s.settings.ui.inspectorOpen : s.overlayPanel === 'inspector';
export const leftPaneOf = (s: AppState): LeftPane => {
  const p = s.settings.ui.leftPane;
  return p === 'history' || p === 'files' ? p : 'threads';
};
export const resolvedDrawerWidth = (s: AppState) => s.drawerWidth ?? tokenDrawerWidth(s.viewportWidth);
export const resolvedInspectorWidth = (s: AppState) => s.inspectorWidth ?? tokenInspectorWidth(s.viewportWidth);
/** Viewport width needed to keep both docked panels open above the 420px chat minimum. */
export const dockedMinWidth = (s: AppState) =>
  DOCKED_CHROME + resolvedDrawerWidth(s) + resolvedInspectorWidth(s);
/** `false` means a docked panel must collapse or the centre would be squeezed below 420px. */
export const dockedFitsBoth = (s: AppState) => s.viewportWidth >= dockedMinWidth(s);

export const createLayoutSlice: SliceCreator<LayoutSlice> = (set, get) => {
  const ui = (patch: Partial<AppState['settings']['ui']>) => get().updateSettings({ ui: patch });
  return {
    viewportWidth: typeof window === 'undefined' ? 1440 : window.innerWidth,
    overlayPanel: null,
    drawerWidth: null,
    inspectorWidth: null,
    terminalHeight: DEFAULT_TERMINAL_H,
    paletteOpen: false,
    shortcutsOpen: false,
    recentCommands: [],
    imageViewer: null,
    openImage: img => set({ imageViewer: img }),
    noteCommandRun: id => set(s => ({ recentCommands: [id, ...s.recentCommands.filter(x => x !== id)].slice(0, 5) })),
    setViewportWidth: w => {
      const wasOverlay = panelMode(get()) === 'overlay';
      set({ viewportWidth: w });
      // leaving overlay mode drops the transient overlay panel
      if (wasOverlay && panelMode(get()) === 'docked') set({ overlayPanel: null });
      // A narrower window can invalidate two open docked panels; keep the inspector, drop the drawer.
      const s = get();
      if (panelMode(s) === 'docked' && s.settings.ui.drawerOpen && s.settings.ui.inspectorOpen && !dockedFitsBoth(s)) {
        ui({ drawerOpen: false });
      }
    },
    toggleDrawer: () => {
      const s = get();
      if (panelMode(s) === 'overlay') { set({ overlayPanel: s.overlayPanel === 'drawer' ? null : 'drawer' }); return; }
      if (!s.settings.ui.drawerOpen) {
        if (s.settings.ui.inspectorOpen && !dockedFitsBoth(s)) {
          ui({ drawerOpen: true, inspectorOpen: false });
          s.pushToast({ message: 'Inspector hidden to make room · Ctrl+I' });
          return;
        }
      }
      ui({ drawerOpen: !s.settings.ui.drawerOpen });
    },
    openPane: (pane, opts) => {
      const s = get();
      const visible = drawerVisible(s);
      if (opts?.toggle && visible && leftPaneOf(s) === pane) {
        s.toggleDrawer();
        return;
      }
      if (leftPaneOf(s) !== pane) ui({ leftPane: pane });
      if (!visible) get().toggleDrawer();
    },
    toggleInspector: () => {
      const s = get();
      if (panelMode(s) === 'overlay') {
        set({ overlayPanel: s.overlayPanel === 'inspector' ? null : 'inspector' });
        return;
      }
      const opening = !s.settings.ui.inspectorOpen;
      if (opening && s.settings.ui.drawerOpen && !dockedFitsBoth(s)) {
        // §5.1: keep the chat column ≥ --center-min; collapse the drawer if needed
        ui({ drawerOpen: false, inspectorOpen: true });
        s.pushToast({ message: 'Threads hidden to make room · Ctrl+B' });
        return;
      }
      ui({ inspectorOpen: opening });
    },
    toggleTerminal: () => ui({ terminalOpen: !get().settings.ui.terminalOpen }),
    closeOverlayPanel: () => set({ overlayPanel: null }),
    setDrawerWidth: (w, persist = true) => {
      const v = w === null ? null : clamp(Math.round(w), LIMITS.drawer.min, LIMITS.drawer.max);
      set({ drawerWidth: v });
      if (persist) ui({ drawerWidth: v ?? RUST_DEFAULT_WIDTH.drawer });
    },
    setInspectorWidth: (w, persist = true) => {
      const v = w === null ? null : clamp(Math.round(w), LIMITS.inspector.min, LIMITS.inspector.max);
      set({ inspectorWidth: v });
      if (persist) ui({ inspectorWidth: v ?? RUST_DEFAULT_WIDTH.inspector });
    },
    setTerminalHeight: (h, persist = true) => {
      const v = clamp(Math.round(h), LIMITS.terminal.min, LIMITS.terminal.max);
      set({ terminalHeight: v });
      if (persist) ui({ terminalHeight: v });
    },
    setPaletteOpen: open => set({ paletteOpen: open }),
    setShortcutsOpen: open => set({ shortcutsOpen: open }),
    hydrateLayout: () => {
      const u = get().settings.ui;
      set({
        drawerWidth: u.drawerWidth === RUST_DEFAULT_WIDTH.drawer ? null : clamp(u.drawerWidth, LIMITS.drawer.min, LIMITS.drawer.max),
        inspectorWidth: u.inspectorWidth === RUST_DEFAULT_WIDTH.inspector ? null : clamp(u.inspectorWidth, LIMITS.inspector.min, LIMITS.inspector.max),
        terminalHeight: clamp(u.terminalHeight, LIMITS.terminal.min, LIMITS.terminal.max),
      });
      // Restored widths can squeeze the centre below its minimum even when the window never resized.
      const s = get();
      if (panelMode(s) === 'docked' && s.settings.ui.drawerOpen && s.settings.ui.inspectorOpen && !dockedFitsBoth(s)) {
        ui({ drawerOpen: false });
      }
    },
  };
};
