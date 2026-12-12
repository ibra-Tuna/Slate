import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { useEffect, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useGlobalShortcuts } from '../../hooks/useGlobalShortcuts';
import { useSuppressNativeContextMenu } from '../../hooks/useNativeContextMenu';
import { usePanelSizes, LIMITS } from '../../hooks/usePanelSizes';
import { buildCommands } from '../../lib/commands';
import { CommandsProvider } from '../../lib/CommandsContext';
import { CommandPalette } from '../../overlays/CommandPalette';
import { ConfirmDialog } from '../../overlays/ConfirmDialog';
import { ImageViewer } from '../../overlays/ImageViewer';
import { ShortcutsSheet } from '../../overlays/ShortcutsSheet';
import { Toaster } from '../../overlays/Toaster';
import { IconButton } from '../../primitives/IconButton';
import { Splitter } from '../../primitives/Splitter';
import { drawerVisible, inspectorVisible, panelMode } from '../../store/slices/layout';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { useMainView } from '../settings/viewStore';
import { BottomTerminal } from './BottomTerminal';
import { ChatStage } from './ChatStage';
import { LeftDrawer } from './LeftDrawer';
import { LeftRail } from './LeftRail';
import { RightDrawer } from './RightDrawer';
import { TitleBar } from './TitleBar';
import s from './Shell.module.css';

/** Frameless workspace shell (§5.1): title bar, rail, drawer, center, inspector, terminal, overlays. */
export function AppShell({ mac }: { mac?: boolean }) {
  const store = useAppStoreApi();
  const commands = useMemo(() => buildCommands({ store, openSettings: () => useMainView.getState().setView('settings'), openModels: () => useMainView.getState().setView('models') }), [store]);
  useGlobalShortcuts(commands);
  useSuppressNativeContextMenu();

  const setViewportWidth = useAppStore(st => st.setViewportWidth);
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [setViewportWidth]);

  const { mode, drawerOpen, inspOpen, overlayPanel, terminalOpen, closeOverlay, toggleInspector } = useAppStore(useShallow(st => ({
    mode: panelMode(st), drawerOpen: drawerVisible(st), inspOpen: inspectorVisible(st), overlayPanel: st.overlayPanel,
    terminalOpen: st.settings.ui.terminalOpen, closeOverlay: st.closeOverlayPanel, toggleInspector: st.toggleInspector,
  })));
  const sizes = usePanelSizes();
  const docked = mode === 'docked';
  const centerRef = useRef<HTMLElement>(null);

  return (
    <CommandsProvider commands={commands}>
      <div className={[s.app, docked ? '' : s.overlayMode].filter(Boolean).join(' ')} data-panel-mode={mode}>
        <a className="skip-link" href="#chat-main">Skip to prompt</a>
        <TitleBar mac={mac} />
        <div className={s.shell}>
          <LeftRail />
          <div className={s.workspace}>
            <div className={s.main}>
              <LeftDrawer />
              {docked && drawerOpen && (
                <Splitter
                  orientation="vertical" label="Resize threads panel"
                  value={sizes.drawerWidth} min={LIMITS.drawer.min} max={LIMITS.drawer.max}
                  onChange={sizes.setDrawerWidth} onReset={() => sizes.setDrawerWidth(null)}
                />
              )}
              <ChatStage ref={centerRef} />
              {docked && inspOpen && (
                <Splitter
                  orientation="vertical" label="Resize inspector" invert
                  value={sizes.inspectorWidth} min={LIMITS.inspector.min} max={LIMITS.inspector.max}
                  onChange={sizes.setInspectorWidth} onReset={() => sizes.setInspectorWidth(null)}
                />
              )}
              <RightDrawer />
              <IconButton
                className={s.inspToggle}
                variant="outline"
                icon="panel-right"
                iconNode={<AnimatedIcon name="panel-right-toggle" size={14} state={inspOpen ? 'open' : 'closed'} />}
                iconSize={14}
                label="Toggle inspector"
                shortcut="Mod+I"
                pressed={inspOpen}
                tooltipSide="left"
                onClick={toggleInspector}
              />
              {!docked && (
                <div className={s.scrim} data-open={overlayPanel ? '' : undefined} onClick={closeOverlay} aria-hidden="true" />
              )}
            </div>
            {terminalOpen && (
              <Splitter
                orientation="horizontal" label="Resize terminal" invert
                value={sizes.terminalHeight} min={LIMITS.terminal.min} max={LIMITS.terminal.max}
                onChange={sizes.setTerminalHeight} onReset={() => sizes.setTerminalHeight(240)}
              />
            )}
            <BottomTerminal />
          </div>
        </div>
        <Toaster />
        <ConfirmDialog />
        <CommandPalette />
        <ShortcutsSheet />
        <ImageViewer />
      </div>
    </CommandsProvider>
  );
}

