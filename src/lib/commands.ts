import type { CommandDef } from '../shared/uiTypes';
import type { AppStore } from '../store/createAppStore';
import { THEMES, isThemeId, toneOf } from '../design/themes';
import type { ThemeId } from '../shared/uiTypes';
import { closeVoiceStage, toggleVoiceStage } from '../voice/voiceActions';
import { useVoiceStore } from '../voice/voiceStore';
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

const later = (task: string) => ({ when: () => false, pending: 'Coming soon', task, run: () => {} });

export function buildCommands({ store, openSettings, openModels }: CommandContext): AppCommand[] {
  const s = () => store.getState();
  const theme = () => s().settings.appearance.theme as ThemeId;
  const setTheme = (id: ThemeId) => s().setAppearance({ theme: id, followSystem: false });

  const cmds: AppCommand[] = [
    { id: 'palette.open', label: 'Command palette', group: 'Navigation', shortcut: 'Mod+K', keywords: 'search run action', run: () => s().setPaletteOpen(true) },
    { id: 'settings.open', label: 'Settings', group: 'Navigation', shortcut: 'Mod+,', keywords: 'preferences options', run: () => (openSettings ? openSettings() : s().pushToast({ message: 'Settings are coming soon' })) },
    { id: 'models.open', label: 'Models', group: 'Navigation', keywords: 'ollama pull download delete unload', run: () => (openModels ? openModels() : s().pushToast({ message: 'Models are coming soon' })) },
    { id: 'shortcuts.open', label: 'Keyboard shortcuts', group: 'Navigation', shortcut: '?', keywords: 'keys bindings help', run: () => s().setShortcutsOpen(true) },

    { id: 'session.new', label: 'New session', group: 'Session', shortcut: 'Mod+N', keywords: 'thread chat', ...later('Task 1.1') },
    { id: 'tab.new', label: 'New project tab', group: 'Session', shortcut: 'Mod+T', keywords: 'workspace', run: () => { s().addTab(); } },
    { id: 'tab.close', label: 'Close project tab', group: 'Session', shortcut: 'Mod+W', run: () => { const st = s(); if (st.tabs.length > 1 && st.activeTabId) st.closeTab(st.activeTabId); } },
    { id: 'tab.next', label: 'Next project tab', group: 'Session', shortcut: 'Mod+Tab', run: () => s().cycleTab(1) },
    { id: 'tab.prev', label: 'Previous project tab', group: 'Session', shortcut: 'Mod+Shift+Tab', run: () => s().cycleTab(-1) },
    { id: 'folder.open', label: 'Open folder…', group: 'Actions', keywords: 'workspace project', ...later('Task 2.1') },
    { id: 'thread.export', label: 'Export thread', group: 'Actions', ...later('Task 1.1') },
    { id: 'thread.clear', label: 'Clear thread', group: 'Session', ...later('Task 1.4') },
    { id: 'thread.compact', label: 'Compact thread', group: 'Session', keywords: 'context summarize', ...later('Task 1.5') },
    { id: 'checkpoint.save', label: 'Save checkpoint', group: 'Session', keywords: 'git snapshot', ...later('Task 3.4') },

    { id: 'view.drawer', label: 'Toggle threads panel', group: 'View', shortcut: 'Mod+B', keywords: 'sidebar drawer left', run: () => s().toggleDrawer() },
    { id: 'view.threads', label: 'Threads', group: 'View', shortcut: 'Mod+1', run: () => s().openPane('threads') },
    { id: 'view.history', label: 'History', group: 'View', shortcut: 'Mod+2', keywords: 'checkpoints', run: () => s().openPane('history') },
    { id: 'view.files', label: 'Files', group: 'View', shortcut: 'Mod+3', keywords: 'explorer tree', run: () => s().openPane('files') },
    { id: 'view.inspector', label: 'Toggle inspector', group: 'View', shortcut: 'Mod+I', keywords: 'changes preview run session right', run: () => s().toggleInspector() },
    { id: 'view.terminal', label: 'Toggle terminal', group: 'View', shortcut: 'Mod+J', keywords: 'shell console', run: () => s().toggleTerminal() },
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
