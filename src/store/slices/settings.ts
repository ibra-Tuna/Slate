import type { Appearance, AppSettings, UiPrefs, VoicePrefs } from '../../shared/bindings';
import { defaultSettings, normalizeSettings } from '../defaults';
import type { SliceCreator, StoreBackend } from '../types';

export type SettingsPatch = Partial<Omit<AppSettings, 'appearance' | 'ui' | 'voice'>> & {
  appearance?: Partial<Appearance>;
  ui?: Partial<UiPrefs>;
  voice?: Partial<VoicePrefs>;
};

export interface SettingsSlice {
  settings: AppSettings;
  /** Merge a patch (nested objects merge one level) and schedule a debounced persist. */
  updateSettings: (patch: SettingsPatch) => void;
  setAppearance: (patch: Partial<Appearance>) => void;
  /** Replace settings from Rust (`load_workspace`); does not persist back. */
  hydrateSettings: (settings: AppSettings) => void;
  /** Writes a pending debounced settings change immediately (close/blur flush). */
  flushSettings: () => Promise<void>;
}

export function mergeSettings(base: AppSettings, patch: SettingsPatch): AppSettings {
  const { appearance, ui, voice, ...rest } = patch;
  const merged: AppSettings = {
    ...base,
    ...rest,
    appearance: appearance ? { ...base.appearance, ...appearance } : base.appearance,
    ui: ui ? { ...base.ui, ...ui } : base.ui,
    voice: voice ? { ...base.voice, ...voice } : base.voice,
  };
  // Clamp context ceilings and safety bounds on every update, matching the load path.
  return normalizeSettings(merged);
}

const SETTINGS_RETRY_MS = [5000, 15000, 60000];

export function createSettingsSlice(backend: StoreBackend): SliceCreator<SettingsSlice> {
  return (set, get) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryAttempt = 0;

    const clearFailure = () => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      retryAttempt = 0;
      const issue = get().saveIssue;
      if (issue?.key === 'settings' || issue?.key === 'settings-refused') get().setSaveIssue(null);
    };

    const messageOf = (e: unknown) => {
      if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
      return typeof e === 'string' ? e : 'Settings could not be saved';
    };
    const kindOf = (e: unknown) => (e && typeof e === 'object' && 'kind' in e ? String((e as { kind: unknown }).kind) : 'Io');
    const isReadOnly = (e: unknown) => kindOf(e) === 'Migration' || /read-?only|newer version/i.test(messageOf(e));

    const persistNow = (): Promise<void> => {
      const persist = backend.persistSettings;
      if (!persist) return Promise.resolve();
      const failed = async (e: unknown) => {
        console.warn('settings not saved', e);
        const reason = messageOf(e);
        const kind = kindOf(e);
        if (kind === 'PermissionDenied' || kind === 'Config') {
          // Refused by the core: show the reason and put the saved values back (CODE-7).
          if (retryTimer) clearTimeout(retryTimer);
          retryTimer = null;
          get().setSaveIssue({ key: 'settings-refused', reason, retry: undefined });
          try {
            const saved = await backend.loadSettings?.();
            if (saved) get().hydrateSettings(saved);
          } catch { /* keep the visible values if reload fails */ }
          return;
        }
        const readOnly = isReadOnly(e);
        const retry = () => get().flushSettings();
        get().setSaveIssue({ key: 'settings', reason, readOnly, retry: readOnly ? undefined : retry });
        if (readOnly || timer !== null || retryTimer) return;
        const delay = SETTINGS_RETRY_MS[Math.min(retryAttempt, SETTINGS_RETRY_MS.length - 1)]!;
        retryAttempt += 1;
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void persistNow();
        }, delay);
      };
      try {
        // Call persist synchronously so debounce parsers/tests and fake timers see the call.
        const result = persist(get().settings);
        return Promise.resolve(result).then(() => { clearFailure(); }, failed);
      } catch (e) {
        return failed(e);
      }
    };

    const schedule = () => {
      if (!backend.persistSettings) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void persistNow();
      }, backend.persistDelayMs ?? 300);
    };
    return {
      settings: defaultSettings(),
      updateSettings: patch => {
        set(s => ({ settings: mergeSettings(s.settings, patch) }));
        schedule();
      },
      setAppearance: patch => get().updateSettings({ appearance: patch }),
      hydrateSettings: settings => set({ settings: normalizeSettings(settings) }),
      flushSettings: () => {
        if (!timer) {
          // A manual Retry has no pending timer; still attempt the write.
          const issue = get().saveIssue;
          if (issue && (issue.key === 'settings' || issue.key === 'settings-refused')) return persistNow();
          return Promise.resolve();
        }
        clearTimeout(timer);
        timer = null;
        return persistNow();
      },
    };
  };
}
