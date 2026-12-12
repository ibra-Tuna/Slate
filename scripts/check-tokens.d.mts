export interface SourceFile { path: string; text: string }
export const NEUTRAL_THEMES: string[];
export const THEME_IDS: string[];
export function checkTokens(input: { cssFiles: SourceFile[]; tsFiles?: SourceFile[] }): string[];
export function themeTokens(themesCss: string): {
  themes: Record<string, Record<string, string>>;
  own: Record<string, Record<string, string>>;
  base: Record<string, string>;
  lightShared: Record<string, string>;
};
