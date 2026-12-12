import type { LeftPane } from '../../shared/uiTypes';
import type { AppState, SliceCreator } from '../types';

/** §5.1: ≤1060px the drawer and inspector become overlays above a scrim. */
export const OVERLAY_BREAKPOINT = 1060;
export const RAIL_W = 52;
export const SPLITTER_W = 5;
export const CENTER_MIN = 420;
export const LIMITS = {
  drawer: { min: 240, max: 420 },
  inspector: { min: 300, max: 480 },
  terminal: { min: 120, max: 480 },
} as const;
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
  setDrawerWidth: (w: number | null) => void;
  setInspectorWidth: (w: number | null) => void;
  setTerminalHeight: (h: number) => void;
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

export const createLayoutSlice: SliceCreator<LayoutSlice> = (set, get) => {
  const ui = (patch: Partial<AppState['settings']['ui']>) => get().updateSettings({ ui: patch });
  return {
    viewportWidth: typeof window === 'undefined' ? 1440 : window.innerWidth,
    overlayPanel: null,
    drawerWidth: null,
    inspectorWidth: null,
    terminalHeight: 240,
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
    },
    toggleDrawer: () => {
      const s = get();
      if (panelMode(s) === 'overlay') set({ overlayPanel: s.overlayPanel === 'drawer' ? null : 'drawer' });
      else ui({ drawerOpen: !s.settings.ui.drawerOpen });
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
      if (opening && s.settings.ui.drawerOpen) {
        // §5.1: keep the chat column ≥ --center-min; collapse the drawer if needed
        const need = RAIL_W + resolvedDrawerWidth(s) + resolvedInspectorWidth(s) + 2 * SPLITTER_W + CENTER_MIN;
        if (s.viewportWidth < need) {
          ui({ drawerOpen: false, inspectorOpen: true });
          s.pushToast({ message: 'Threads hidden to make room · Ctrl+B' });
          return;
        }
      }
      ui({ inspectorOpen: opening });
    },
    toggleTerminal: () => ui({ terminalOpen: !get().settings.ui.terminalOpen }),
    closeOverlayPanel: () => set({ overlayPanel: null }),
    setDrawerWidth: w => {
      const v = w === null ? null : clamp(Math.round(w), LIMITS.drawer.min, LIMITS.drawer.max);
      set({ drawerWidth: v });
      ui({ drawerWidth: v ?? RUST_DEFAULT_WIDTH.drawer });
    },
    setInspectorWidth: w => {
      const v = w === null ? null : clamp(Math.round(w), LIMITS.inspector.min, LIMITS.inspector.max);
      set({ inspectorWidth: v });
      ui({ inspectorWidth: v ?? RUST_DEFAULT_WIDTH.inspector });
    },
    setTerminalHeight: h => {
      const v = clamp(Math.round(h), LIMITS.terminal.min, LIMITS.terminal.max);
      set({ terminalHeight: v });
      ui({ terminalHeight: v });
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
    },
  };
};
