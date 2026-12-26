import { Suspense, useEffect, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useGlobalShortcuts } from '../../hooks/useGlobalShortcuts';
import { useTauriEvent } from '../../hooks/useTauriEvent';
import { usePanelSizes, LIMITS } from '../../hooks/usePanelSizes';
import { buildCommands } from '../../lib/commands';
import { CommandsProvider } from '../../lib/CommandsContext';
import { lazyPreload } from '../../lib/lazyPreload';
import { ErrorBoundary } from '../../primitives/ErrorBoundary';
import { useLayer } from '../../primitives/LayerStackProvider';
import { Splitter } from '../../primitives/Splitter';
import { DEFAULT_TERMINAL_H, drawerVisible, inspectorVisible, panelMode } from '../../store/slices/layout';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { useVoiceStore } from '../../voice/voiceStore';
import { useMainView } from '../settings/viewStore';
import { BottomTerminal } from './BottomTerminal';
import { ChatStage } from './ChatStage';
import { LeftDrawer } from './LeftDrawer';
import { LeftRail } from './LeftRail';
import { SaveBanner } from './SaveBanner';
import { RightDrawer } from './RightDrawer';
import { TitleBar } from './TitleBar';
import s from './Shell.module.css';

const CommandPaletteLazy = lazyPreload(() => import('../../overlays/CommandPalette').then(m => ({ default: m.CommandPalette })));
const ConfirmDialogLazy = lazyPreload(() => import('../../overlays/ConfirmDialog').then(m => ({ default: m.ConfirmDialog })));
const ImageViewerLazy = lazyPreload(() => import('../../overlays/ImageViewer').then(m => ({ default: m.ImageViewer })));
const ShortcutsSheetLazy = lazyPreload(() => import('../../overlays/ShortcutsSheet').then(m => ({ default: m.ShortcutsSheet })));
const ToasterLazy = lazyPreload(() => import('../../overlays/Toaster').then(m => ({ default: m.Toaster })));
const VoiceStageLazy = lazyPreload(() => import('../voice/VoiceStage').then(m => ({ default: m.VoiceStage })));
const AppContextMenuLazy = lazyPreload(() => import('./AppContextMenu').then(m => ({ default: m.AppContextMenu })));
const CommandPalette = CommandPaletteLazy.Component;
const ConfirmDialog = ConfirmDialogLazy.Component;
const ImageViewer = ImageViewerLazy.Component;
const ShortcutsSheet = ShortcutsSheetLazy.Component;
const Toaster = ToasterLazy.Component;
const VoiceStage = VoiceStageLazy.Component;
const AppContextMenu = AppContextMenuLazy.Component;

/** Keeps Esc closing an overlay while its lazy chunk is still loading (no suspended dead key). */
function PendingOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  useLayer(open, { kind: 'dialog', onEscape: onClose });
  return null;
}

/** Warms the overlay chunks during boot so opening a dialog/palette never suspends. */
export const preloadOverlays = () => Promise.all([
  CommandPaletteLazy.preload(),
  ConfirmDialogLazy.preload(),
  ImageViewerLazy.preload(),
  ShortcutsSheetLazy.preload(),
  ToasterLazy.preload(),
  AppContextMenuLazy.preload(),
]);

/** Frameless workspace shell (§5.1): title bar, rail, drawer, center, inspector, terminal, overlays. */
export function AppShell({ mac, booted = true }: { mac?: boolean; booted?: boolean }) {
  const store = useAppStoreApi();
  const commands = useMemo(() => buildCommands({ store, openSettings: () => useMainView.getState().setView('settings'), openModels: () => useMainView.getState().setView('models') }), [store]);
  useGlobalShortcuts(commands);
  // CODE-65: notices raised by the core after startup (e.g. a damaged conversation moved aside)
  // reach the user as a lasting danger toast, like the startup notices in hydrate().
  const pushToast = useAppStore(st => st.pushToast);
  useTauriEvent<{ message?: string; level?: string } | string>('APP_NOTICE', e => {
    const payload = e.payload;
    const message = typeof payload === 'string' ? payload : payload?.message;
    if (message) pushToast({ message, tone: 'danger', ms: 8000 });
  });

  const setViewportWidth = useAppStore(st => st.setViewportWidth);
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [setViewportWidth]);

  const { mode, drawerOpen, inspOpen, overlayPanel, terminalOpen, closeOverlay } = useAppStore(useShallow(st => ({
    mode: panelMode(st), drawerOpen: drawerVisible(st), inspOpen: inspectorVisible(st), overlayPanel: st.overlayPanel,
    terminalOpen: st.settings.ui.terminalOpen, closeOverlay: st.closeOverlayPanel,
  })));
  const voiceStageOpen = useVoiceStore(st => st.open);
  const voiceMinimized = useVoiceStore(st => st.minimized);
  const paletteOpen = useAppStore(st => st.paletteOpen);
  const shortcutsOpen = useAppStore(st => st.shortcutsOpen);
  const confirmOpen = useAppStore(st => st.confirmRequest !== null);
  const imageOpen = useAppStore(st => st.imageViewer !== null);
  // UI-4: while the full voice stage covers the window, everything behind it is inert.
  const voiceBlocking = voiceStageOpen && !voiceMinimized;
  const sizes = usePanelSizes();
  const docked = mode === 'docked';
  const centerRef = useRef<HTMLElement>(null);

  return (
    <CommandsProvider commands={commands}>
      <div className={[s.app, docked ? '' : s.overlayMode].filter(Boolean).join(' ')} data-panel-mode={mode}>
        <a className="skip-link" href="#chat-main" inert={voiceBlocking || undefined}>Skip to prompt</a>
        {booted && <TitleBar mac={mac} inert={voiceBlocking} />}
        <SaveBanner inert={voiceBlocking} />
        <div className={s.shell} inert={voiceBlocking || undefined}>
          <LeftRail />
          <div className={s.workspace}>
            <div className={s.main}>
              <ErrorBoundary label="Files and threads"><LeftDrawer /></ErrorBoundary>
              {docked && drawerOpen && (
                <Splitter
                  orientation="vertical" label="Resize threads panel"
                  value={sizes.drawerWidth} min={LIMITS.drawer.min} max={LIMITS.drawer.max}
                  onChange={v => sizes.setDrawerWidth(v, false)} onCommit={v => sizes.setDrawerWidth(v)}
                  onReset={() => sizes.setDrawerWidth(null)}
                />
              )}
              <ErrorBoundary label="Chat"><ChatStage ref={centerRef} /></ErrorBoundary>
              {docked && inspOpen && (
                <Splitter
                  orientation="vertical" label="Resize inspector" invert
                  value={sizes.inspectorWidth} min={LIMITS.inspector.min} max={LIMITS.inspector.max}
                  onChange={v => sizes.setInspectorWidth(v, false)} onCommit={v => sizes.setInspectorWidth(v)}
                  onReset={() => sizes.setInspectorWidth(null)}
                />
              )}
              <ErrorBoundary label="Inspector"><RightDrawer /></ErrorBoundary>
              {!docked && (
                <div className={s.scrim} data-open={overlayPanel ? '' : undefined} onClick={closeOverlay} aria-hidden="true" />
              )}
            </div>
            {terminalOpen && (
              <Splitter
                orientation="horizontal" label="Resize terminal" invert
                value={sizes.terminalHeight} min={LIMITS.terminal.min} max={LIMITS.terminal.max}
                onChange={v => sizes.setTerminalHeight(v, false)} onCommit={v => sizes.setTerminalHeight(v)}
                onReset={() => sizes.setTerminalHeight(DEFAULT_TERMINAL_H)}
              />
            )}
            <ErrorBoundary label="Terminal"><BottomTerminal /></ErrorBoundary>
          </div>
        </div>
        {voiceStageOpen && <Suspense fallback={null}><VoiceStage /></Suspense>}
        <Suspense fallback={null}><Toaster /></Suspense>
        <Suspense fallback={<PendingOverlay open={confirmOpen} onClose={() => store.getState().settleConfirm(false)} />}><ConfirmDialog /></Suspense>
        <Suspense fallback={<PendingOverlay open={paletteOpen} onClose={() => store.getState().setPaletteOpen(false)} />}><CommandPalette /></Suspense>
        <Suspense fallback={<PendingOverlay open={shortcutsOpen} onClose={() => store.getState().setShortcutsOpen(false)} />}><ShortcutsSheet /></Suspense>
        <Suspense fallback={<PendingOverlay open={imageOpen} onClose={() => store.getState().openImage(null)} />}><ImageViewer /></Suspense>
        <Suspense fallback={null}><AppContextMenu commands={commands} /></Suspense>
      </div>
    </CommandsProvider>
  );
}

