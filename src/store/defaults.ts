import type { AppSettings, ModelRoles } from '../shared/bindings';
import { isThemeId } from '../design/themes';

/** Must match `SETTINGS_SCHEMA_VERSION` in `src-tauri/src/models.rs`. */
export const SETTINGS_SCHEMA_VERSION = 3;

/** Must match `MIN_CONTEXT_LENGTH` / `MAX_CONTEXT_LENGTH` in `src-tauri/src/models.rs`. */
export const MIN_CONTEXT_LENGTH = 512;
export const MAX_CONTEXT_LENGTH = 1_048_576;

/**
 * Mirror of `AppSettings::default()` in `src-tauri/src/models.rs`. Used until
 * `load_workspace` (Task 1.1) confirms the stored settings. Keep in sync.
 */
export function defaultSettings(): AppSettings {
  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    ollamaBaseUrl: 'http://localhost:11434',
    allowRemoteOllama: false,
    defaultModel: null,
    contextLength: 32768,
    autoFitContext: true,
    memoryProfile: 'balanced',
    thinkingSetting: 'off',
    keepAlive: '5m',
    modelRoot: '',
    modelRoles: { mode: 'auto', chat: null, tool: null, router: null, vision: null, embeddings: null },
    contextSafety: { warnRatio: 0.8, reserveTokens: 2048, dropOldestTurn: true },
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
      reduceMotion: 'system', userAlign: 'right',
    },
    ui: {
      drawerOpen: true, drawerWidth: 280, leftPane: 'threads',
      inspectorOpen: false, inspectorWidth: 420,
      terminalOpen: false, terminalHeight: 260,
      sendKey: 'enter', confirmDestructive: true, showHints: true, language: 'en', startup: 'restoreLast',
    },
    voice: {
      inputDeviceId: null, outputDeviceId: null, micGain: 1, style: 'orb', startMinimized: false,
      sttEngine: 'parakeet', sttModel: null, ttsEngine: 'chatterbox', voiceId: null,
      vadEnabled: true, vadSensitivity: 0.5, autoSpeak: true, pushToTalk: false,
    },
  };
}

const DENSITIES = ['compact', 'comfortable', 'spacious'] as const;
const FONT_SIZES = [13, 14, 15, 16] as const;
const MOTIONS = ['system', 'reduce', 'full'] as const;
const pick = <T,>(value: unknown, allowed: readonly T[], fallback: T): T =>
  (allowed as readonly unknown[]).includes(value) ? value as T : fallback;

function normalizeModelRoles(raw: unknown): ModelRoles {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const slot = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
  return {
    mode: r.mode === 'manual' ? 'manual' : 'auto',
    chat: slot(r.chat),
    tool: slot(r.tool),
    router: slot(r.router),
    vision: slot(r.vision),
    embeddings: slot(r.embeddings),
  };
}

/**
 * Hydration guard: fills any missing or non-object section with safe defaults so a settings
 * snapshot from an older build (or a partial test fixture) never leaves the store with
 * undefined new contract fields. Mirrors Rust's `from_json_with_defaults` merge.
 */
export function normalizeSettings(input: Partial<AppSettings>): AppSettings {
  const d = defaultSettings();
  const s: Partial<AppSettings> = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const contextLength = typeof s.contextLength === 'number' && Number.isFinite(s.contextLength)
    ? Math.min(MAX_CONTEXT_LENGTH, Math.max(MIN_CONTEXT_LENGTH, Math.round(s.contextLength)))
    : d.contextLength;
  const autoFitContext = typeof s.autoFitContext === 'boolean' ? s.autoFitContext : d.autoFitContext;
  const memoryProfile = pick(s.memoryProfile, ['low', 'balanced', 'keep'] as const, d.memoryProfile);
  const thinking = typeof s.thinkingSetting === 'string' && s.thinkingSetting.trim()
    ? s.thinkingSetting.trim()
    : d.thinkingSetting;
  const rawSafety = s.contextSafety ? { ...d.contextSafety!, ...s.contextSafety } : d.contextSafety!;
  const warnRatio = typeof rawSafety.warnRatio === 'number' && Number.isFinite(rawSafety.warnRatio)
    ? Math.min(1, Math.max(0.05, rawSafety.warnRatio))
    : d.contextSafety!.warnRatio;
  const reserveTokens = typeof rawSafety.reserveTokens === 'number' && Number.isFinite(rawSafety.reserveTokens)
    ? Math.min(MAX_CONTEXT_LENGTH, Math.max(0, Math.round(rawSafety.reserveTokens)))
    : d.contextSafety!.reserveTokens;
  const rawAppearance: Partial<AppSettings['appearance']> = s.appearance && typeof s.appearance === 'object' && !Array.isArray(s.appearance)
    ? s.appearance : {};
  const appearance = {
    ...d.appearance,
    ...rawAppearance,
    theme: isThemeId(rawAppearance.theme) ? rawAppearance.theme : d.appearance.theme,
    followSystem: typeof rawAppearance.followSystem === 'boolean' ? rawAppearance.followSystem : d.appearance.followSystem,
    density: pick(rawAppearance.density, DENSITIES, d.appearance.density),
    fontSize: pick(rawAppearance.fontSize, FONT_SIZES, d.appearance.fontSize),
    reduceMotion: pick(rawAppearance.reduceMotion, MOTIONS, d.appearance.reduceMotion),
    userAlign: pick(rawAppearance.userAlign, ['left', 'right'] as const, d.appearance.userAlign),
  };
  return {
    ...d,
    ...s,
    schemaVersion: typeof s.schemaVersion === 'number' ? s.schemaVersion : d.schemaVersion,
    contextLength,
    autoFitContext,
    memoryProfile,
    thinkingSetting: thinking,
    modelRoles: normalizeModelRoles(s.modelRoles),
    contextSafety: { ...rawSafety, warnRatio, reserveTokens },
    appearance,
    ui: { ...d.ui, ...(s.ui ?? {}) },
    voice: (() => {
      const v = { ...d.voice, ...(s.voice ?? {}) };
      // v0.4.x shipped CLI placeholders; map them onto the ONNX engine ids and drop old model picks.
      if (v.sttEngine === 'whisper') { v.sttEngine = 'parakeet'; v.sttModel = null; }
      if (v.ttsEngine === 'piper') { v.ttsEngine = 'chatterbox'; v.voiceId = null; }
      return v;
    })(),
  };
}
