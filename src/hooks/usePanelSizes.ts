import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/StoreProvider';
import { LIMITS, resolvedDrawerWidth, resolvedInspectorWidth } from '../store/slices/layout';

/** Resolved panel sizes (splitter override or token default) and their setters (persisted to settings.ui). */
export function usePanelSizes() {
  return useAppStore(
    useShallow(s => ({
      drawerWidth: resolvedDrawerWidth(s),
      inspectorWidth: resolvedInspectorWidth(s),
      terminalHeight: s.terminalHeight,
      drawerOverridden: s.drawerWidth !== null,
      inspectorOverridden: s.inspectorWidth !== null,
      setDrawerWidth: s.setDrawerWidth,
      setInspectorWidth: s.setInspectorWidth,
      setTerminalHeight: s.setTerminalHeight,
    })),
  );
}
export { LIMITS };
