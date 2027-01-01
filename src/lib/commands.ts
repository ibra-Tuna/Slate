import type { CommandDef } from '../shared/uiTypes';
import type { AppStore } from '../store/createAppStore';
import { THEMES, isThemeId, toneOf } from '../design/themes';
import type { ThemeId } from '../shared/uiTypes';
import { closeVoiceStage, toggleVoiceStage } from '../voice/voiceActions';
import { useVoiceStore } from '../voice/voiceStore';
import { zoomIn, zoomOut, zoomReset } from './zoom';
import { commands } from '../shared/bindings';
import { chatControllerFor } from '../chat/chatController';
import { runCompaction } from '../chat/compactionCore';
import { activeConversationId, messagesOf } from '../store/slices/chat';
import { isBusy, streamOf } from '../store/slices/stream';
import { cycleRegion, focusFileTree, focusPaneFirst } from './focusRegions';
import { openProjectFolder, startNewSession } from './projectActions';
import { requestCloseTab } from './tabActions';
import { windowControls } from './window';

/**
 * The one command registry (§5.9): the palette, title-bar menus, shortcuts sheet and tooltips
 * all render from this list, and useGlobalShortcuts dispatches from it. Commands whose feature
 * lands in a later task stay listed but disabled (`when` returns false) so menus keep their shape.
 */
export interface AppCommand extends CommandDef {
  /** Short user-facing reason shown when disabled. */
  pending?: string;
  /** Roadmap task that enables it (developer reference, not shown). */
  task?: string;
}

export interface CommandContext {
  store: AppStore;
  /** Optional hooks the shell provides (focus the composer, open settings …). */
  openSettings?: () => void;
  openModels?: () => void;
}

export function buildCommands({ store, openSettings, openModels }: CommandContext): AppCommand[] {
  const s = () => store.getState();
  const theme = () => s().settings.appearance.theme as ThemeId;
  const setTheme = (id: ThemeId) => s().setAppearance({ theme: id, followSystem: false });

  const cmds: AppCommand[] = [
    { id: 'palette.open', label: 'Command palette', group: 'Navigation', shortcut: 'Mod+K', keywords: 'search run action', run: () => { s().closeOverlayPanel(); s().setPaletteOpen(true); } },
    { id: 'settings.open', label: 'Settings', group: 'Navigation', shortcut: 'Mod+,', keywords: 'preferences options', run: () => { s().closeOverlayPanel(); return openSettings ? openSettings() : s().pushToast({ message: 'Settings are coming soon' }); } },
    { id: 'models.open', label: 'Models', group: 'Navigation', keywords: 'ollama pull download delete unload', run: () => { s().closeOverlayPanel(); return openModels ? openModels() : s().pushToast({ message: 'Models are coming soon' }); } },
    { id: 'shortcuts.open', label: 'Keyboard shortcuts', group: 'Navigation', shortcut: '?', keywords: 'keys bindings help', run: () => { s().closeOverlayPanel(); s().setShortcutsOpen(true); } },

    { id: 'session.new', label: 'New session', group: 'Session', shortcut: 'Mod+N', keywords: 'thread chat', run: () => { startNewSession(store); } },
    { id: 'tab.new', label: 'New project tab', group: 'Session', shortcut: 'Mod+T', keywords: 'workspace', run: () => { s().addTab(); } },
    { id: 'tab.close', label: 'Close project tab', group: 'Session', shortcut: 'Mod+W', run: () => { const id = s().activeTabId; if (id) void requestCloseTab(store, id); } },
    { id: 'tab.next', label: 'Next project tab', group: 'Session', shortcut: 'Mod+Tab', run: () => s().cycleTab(1) },
    { id: 'tab.prev', label: 'Previous project tab', group: 'Session', shortcut: 'Mod+Shift+Tab', run: () => s().cycleTab(-1) },
    {
      id: 'thread.clear', label: 'Clear thread', group: 'Session', keywords: 'delete remove reset conversation',
      when: () => { const st = s(); const tabId = st.activeTabId; const cid = tabId ? activeConversationId(st, tabId) : null; return !!cid && messagesOf(st, cid).length > 0; },
      run: () => { const tabId = s().activeTabId; if (tabId) void chatControllerFor(store).clearThread(tabId); },
    },
    {
      id: 'thread.compact', label: 'Compact context', group: 'Session', keywords: 'summarize summary context tokens long chat history',
      when: () => {
        const st = s(); const tabId = st.activeTabId;
        if (!tabId) return false;
        const cid = activeConversationId(st, tabId);
        if (!cid || messagesOf(st, cid).length < 2) return false;
        if (isBusy(streamOf(st, tabId))) return false;
        return st.compactionRuns[tabId]?.status !== 'running';
      },
      run: () => { const tabId = s().activeTabId; if (tabId) void runCompaction(store, tabId, 'manual'); },
    },
    {
      id: 'folder.open', label: 'Open folder…', group: 'Actions', keywords: 'workspace project',
      run: () => {
        s().closeOverlayPanel();
        void openProjectFolder(store).then(tab => {
          if (!tab) return;
          // UI-5: reveal the new folder's tree and put focus on it.
          s().openPane('files');
          focusFileTree();
        }).catch(e => s().pushToast({
          message: e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not open that folder',
          tone: 'danger',
        }));
      },
    },
    {
      id: 'checkpoint.save', label: 'Save checkpoint', group: 'Session', keywords: 'git snapshot',
      when: () => { const st = s(); return !!st.activeTabId && !!st.tabs.find(t => t.id === st.activeTabId)?.workspaceRoot; },
      run: () => {
        const tabId = s().activeTabId;
        if (!tabId) return;
        void commands.createCheckpoint(tabId, 'manual').then(
          rec => s().pushToast({ message: `Checkpoint saved (${rec.id})`, tone: 'success' }),
          e => s().pushToast({ message: e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not save a checkpoint', tone: 'danger' }),
        );
      },
    },

    { id: 'view.drawer', label: 'Toggle threads panel', group: 'View', shortcut: 'Mod+B', keywords: 'sidebar drawer left', run: () => s().toggleDrawer() },
    { id: 'view.threads', label: 'Threads', group: 'View', shortcut: 'Mod+1', run: () => { s().openPane('threads'); focusPaneFirst('threads'); } },
    { id: 'view.history', label: 'History', group: 'View', shortcut: 'Mod+2', keywords: 'checkpoints', run: () => { s().openPane('history'); focusPaneFirst('history'); } },
    { id: 'view.files', label: 'Files', group: 'View', shortcut: 'Mod+3', keywords: 'explorer tree', run: () => { s().openPane('files'); focusPaneFirst('files'); } },
    { id: 'view.inspector', label: 'Toggle inspector', group: 'View', shortcut: 'Mod+I', keywords: 'changes preview run session right', run: () => s().toggleInspector() },
    { id: 'view.terminal', label: 'Toggle terminal', group: 'View', shortcut: 'Mod+J', keywords: 'shell console', run: () => s().toggleTerminal() },
    { id: 'view.regionNext', label: 'Next region', group: 'View', shortcut: 'F6', keywords: 'focus cycle keyboard rail drawer chat inspector terminal', run: () => cycleRegion(store, 1) },
    { id: 'view.regionPrev', label: 'Previous region', group: 'View', shortcut: 'Shift+F6', keywords: 'focus cycle keyboard rail drawer chat inspector terminal', run: () => cycleRegion(store, -1) },
    { id: 'view.zoomIn', label: 'Zoom in', group: 'View', shortcut: 'Mod+=', keywords: 'enlarge bigger text scale accessibility', run: () => void zoomIn() },
    { id: 'view.zoomOut', label: 'Zoom out', group: 'View', shortcut: 'Mod+-', keywords: 'smaller shrink text scale accessibility', run: () => void zoomOut() },
    { id: 'view.zoomReset', label: 'Reset zoom', group: 'View', shortcut: 'Mod+0', keywords: '100 percent actual size', run: () => void zoomReset() },
    { id: 'view.fullscreen', label: 'Fullscreen', group: 'View', shortcut: 'F11', run: () => void windowControls.toggleFullscreen() },
    {
      id: 'theme.toggle', label: 'Toggle light / dark', group: 'View', keywords: 'theme appearance mode',
      run: () => {
        const painted = isThemeId(document.documentElement.dataset.theme) ? document.documentElement.dataset.theme : theme();
        const tone = toneOf(painted);
        setTheme(tone === 'dark' ? 'light' : 'dark');
      },
    },
    ...THEMES.map(t => ({ id: `theme.${t.id}`, label: `Theme: ${t.label}`, group: 'View' as const, keywords: `appearance color ${t.tone}`, run: () => setTheme(t.id) })),
    ...([13, 14, 15, 16] as const).map(px => ({ id: `font.${px}`, label: `Font size: ${px}px`, group: 'View' as const, keywords: 'text zoom scale', run: () => s().setAppearance({ fontSize: px }) })),
    { id: 'voice.toggle', label: 'Voice mode', group: 'Voice', shortcut: 'Mod+M', keywords: 'talk speak microphone', run: () => toggleVoiceStage(store) },
    {
      id: 'voice.end', label: 'End voice mode', group: 'Voice', shortcut: 'Mod+Shift+E', keywords: 'stop close disconnect',
      when: () => useVoiceStore.getState().open, run: () => closeVoiceStage(),
    },
  ];
  return cmds;
}

export const isEnabled = (c: AppCommand) => !c.when || c.when();

/** Runs a command by id if it exists and is enabled. */
export function runCommand(cmds: readonly AppCommand[], id: string): boolean {
  const c = cmds.find(x => x.id === id);
  if (!c || !isEnabled(c)) return false;
  c.run();
  return true;
}
