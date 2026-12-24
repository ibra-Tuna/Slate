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

export function createSettingsSlice(backend: StoreBackend): SliceCreator<SettingsSlice> {
  return (set, get) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (!backend.persistSettings) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (backend.persistSettings) void Promise.resolve(backend.persistSettings(get().settings)).catch(e => console.warn('settings not saved', e));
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
        if (!timer) return Promise.resolve();
        clearTimeout(timer);
        timer = null;
        const persist = backend.persistSettings;
        if (!persist) return Promise.resolve();
        return Promise.resolve().then(() => persist(get().settings)).then(
          () => undefined,
          e => { console.warn('settings not saved', e); },
        );
      },
    };
  };
}
