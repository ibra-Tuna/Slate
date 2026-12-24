import { useEffect, useState } from 'react';
import { DEFAULT_THEME, isThemeId } from '../design/themes';
import { THEME_CHANGE_EVENT } from '../design/applyAppearance';
import type { ThemeId } from '../shared/uiTypes';

/**
 * The theme actually painted (Follow system resolves a dark/light pair). Kept in sync by the
 * `themechange` event fired from applyAppearance.
 */
export function useResolvedTheme(): ThemeId {
  const [theme, setTheme] = useState<ThemeId>(() => {
    const painted = document.documentElement.dataset.theme;
    return isThemeId(painted) ? painted : DEFAULT_THEME;
  });
  useEffect(() => {
    const read = () => {
      const painted = document.documentElement.dataset.theme;
      setTheme(isThemeId(painted) ? painted : DEFAULT_THEME);
    };
    // Sync once after mount: the first paint may have changed between render and this effect.
    read();
    window.addEventListener(THEME_CHANGE_EVENT, read);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, read);
  }, []);
  return theme;
}
