import { useEffect } from 'react';
import { applyAppearance, readAppearanceMirror, type AppearanceInput } from '../design/applyAppearance';
import { isThemeId, toneOf } from '../design/themes';
import type { AppSettings } from '../shared/bindings';
import type { Density, FontSize, MotionPref } from '../shared/uiTypes';
import type { AppStore } from '../store/createAppStore';

/** AppSettings → the first-paint mirror shape. */
export function toAppearanceInput(s: AppSettings): AppearanceInput {
  const a = s.appearance;
  return {
    theme: isThemeId(a.theme) ? a.theme : 'dark',
    followSystem: a.followSystem,
    density: a.density as Density,
    fontSize: a.fontSize as FontSize,
    reduceMotion: a.reduceMotion as MotionPref,
    userAlign: a.userAlign === 'left' ? 'left' : 'right',
    showHints: s.ui.showHints,
  };
}

/**
 * Seeds settings.appearance (and ui.showHints) from the localStorage mirror so a restart keeps
 * the user's look before `load_workspace` (Task 1.1) confirms the Rust copy.
 */
export function seedAppearanceFromMirror(store: AppStore) {
  const m = readAppearanceMirror();
  const patch: Partial<AppSettings['appearance']> = {};
  if (isThemeId(m.theme)) patch.theme = m.theme;
  if (typeof m.followSystem === 'boolean') patch.followSystem = m.followSystem;
  if (m.density) patch.density = m.density;
  if (m.fontSize) patch.fontSize = m.fontSize;
  if (m.reduceMotion) patch.reduceMotion = m.reduceMotion;
  if (m.userAlign) patch.userAlign = m.userAlign;
  const st = store.getState();
  st.hydrateSettings({
    ...st.settings,
    appearance: { ...st.settings.appearance, ...patch },
    ui: typeof m.showHints === 'boolean' ? { ...st.settings.ui, showHints: m.showHints } : st.settings.ui,
  });
}

/**
 * Keeps <html data-*> in sync with settings.appearance (and the system color scheme /
 * reduced-motion queries when they are followed). The mirror in localStorage keeps the next
 * launch's first paint correct.
 */
export function useAppearance(store: AppStore) {
  useEffect(() => {
    const keep: Partial<AppearanceInput> = {};
    const m = readAppearanceMirror();
    if (isThemeId(m.lastDark)) keep.lastDark = m.lastDark;
    if (isThemeId(m.lastLight)) keep.lastLight = m.lastLight;
    const apply = (animate: boolean) => {
      const input = { ...keep, ...toAppearanceInput(store.getState().settings) };
      applyAppearance(input, { animate });
      if (input.theme && !input.followSystem) {
        if (toneOf(input.theme) === 'dark') keep.lastDark = input.theme;
        else keep.lastLight = input.theme;
      }
    };
    apply(false);
    // normalizeSettings() rebuilds these nested objects on every settings write, so subscribe to
    // the values rather than the object identity; unrelated UI changes must not re-apply
    // appearance (that would overwrite a temporary data-motion override mid-session).
    const unsub = store.subscribe(
      st => {
        const a = toAppearanceInput(st.settings);
        return [a.theme, a.followSystem, a.density, a.fontSize, a.reduceMotion, a.userAlign].join('\u0000');
      },
      () => apply(true),
    );
    const unsubHints = store.subscribe(st => st.settings.ui.showHints, () => apply(false));
    // §5.9 #11: <html lang> follows the Language setting
    const setLang = (lang: string) => { document.documentElement.lang = lang || 'en'; };
    setLang(store.getState().settings.ui.language);
    const unsubLang = store.subscribe(st => st.settings.ui.language, setLang);
    const mqs = ['(prefers-color-scheme: light)', '(prefers-reduced-motion: reduce)']
      .map(q => (typeof window.matchMedia === 'function' ? window.matchMedia(q) : null))
      .filter((m): m is MediaQueryList => m !== null);
    const onChange = () => apply(false);
    // MediaQueryList.addEventListener is modern; older WebKit/WebKitGTK only ships addListener.
    const listen = (m: MediaQueryList, fn: () => void) => {
      if (typeof m.addEventListener === 'function') {
        m.addEventListener('change', fn);
        return () => m.removeEventListener('change', fn);
      }
      if (typeof m.addListener === 'function') {
        m.addListener(fn);
        return () => m.removeListener(fn);
      }
      return () => {};
    };
    const unsubMedia = mqs.map(m => listen(m, onChange));
    return () => {
      unsub();
      unsubHints();
      unsubLang();
      unsubMedia.forEach(stop => stop());
    };
  }, [store]);
}
