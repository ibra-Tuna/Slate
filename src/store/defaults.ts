import type { AppSettings } from '../shared/bindings';

/**
 * Mirror of `AppSettings::default()` in `src-tauri/src/models.rs`. Used until
 * `load_workspace` (Task 1.1) confirms the stored settings. Keep in sync.
 */
export function defaultSettings(): AppSettings {
  return {
    schemaVersion: 1,
    ollamaBaseUrl: 'http://localhost:11434',
    allowRemoteOllama: false,
    defaultModel: null,
    contextLength: 32768,
    keepAlive: '5m',
    thinkingSetting: null,
    modelRoot: '',
    autoApproveReads: true,
    autoApproveEdits: false,
    autoApproveShell: false,
    shellAllowlist: [],
    allowOutsideWorkspace: false,
    maxToolSteps: 25,
    shortcuts: {},
    enabledSkills: {},
    appearance: {
      theme: 'dark', followSystem: false, density: 'comfortable', fontSize: 14,
      reduceMotion: 'system', monoFont: 'JetBrains Mono', userAlign: 'right',
    },
    ui: {
      drawerOpen: true, drawerWidth: 280, leftPane: 'threads',
      inspectorOpen: false, inspectorWidth: 420,
      terminalOpen: false, terminalHeight: 260,
      sendKey: 'enter', confirmDestructive: true, showHints: true, language: 'en', startup: 'restoreLast',
    },
    voice: { inputDeviceId: null, outputDeviceId: null, micGain: 1, style: 'orb', startMinimized: false },
  };
}
