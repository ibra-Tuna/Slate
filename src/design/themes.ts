import type { ThemeId, Tone } from '../shared/uiTypes';

export interface ThemeSwatch {
  /** Static preview colors for the Settings theme cards (never used to paint the app). */
  canvas: string; sidebar: string; rail: string; ink: string; line: string;
}
export interface ThemeDef { id: ThemeId; label: string; tone: Tone; neutral: boolean; swatch: ThemeSwatch }

/** Single source of truth for theme ids, labels and tone (roadmap §5.3). Order = Settings order. */
export const THEMES: readonly ThemeDef[] = [
  { id: 'dark', label: 'Dark', tone: 'dark', neutral: true, swatch: { canvas: '#101013', sidebar: '#0D0D10', rail: '#070709', ink: '#FAFAFA', line: 'rgba(255,255,255,.12)' } },
  { id: 'oled', label: 'OLED', tone: 'dark', neutral: true, swatch: { canvas: '#000000', sidebar: '#000000', rail: '#000000', ink: '#FAFAFA', line: 'rgba(255,255,255,.12)' } },
  { id: 'nocturne', label: 'Nocturne', tone: 'dark', neutral: false, swatch: { canvas: '#0E1426', sidebar: '#0B1020', rail: '#060811', ink: '#E0F2FE', line: 'rgba(148,163,184,.16)' } },
  { id: 'moss', label: 'Moss', tone: 'dark', neutral: false, swatch: { canvas: '#0F1714', sidebar: '#0C1310', rail: '#070B09', ink: '#D8E8E0', line: 'rgba(167,200,184,.16)' } },
  { id: 'dusk', label: 'Dusk', tone: 'dark', neutral: false, swatch: { canvas: '#161221', sidebar: '#120F1B', rail: '#0B0910', ink: '#E6E0F8', line: 'rgba(196,181,253,.16)' } },
  { id: 'espresso', label: 'Espresso', tone: 'dark', neutral: false, swatch: { canvas: '#151210', sidebar: '#100E0C', rail: '#0B0908', ink: '#DDD4C8', line: 'rgba(221,212,200,.16)' } },
  { id: 'nord', label: 'Nord', tone: 'dark', neutral: false, swatch: { canvas: '#131820', sidebar: '#0E1219', rail: '#0A0D12', ink: '#D0D8E4', line: 'rgba(208,216,228,.16)' } },
  { id: 'oceanic', label: 'Oceanic', tone: 'dark', neutral: false, swatch: { canvas: '#0D1618', sidebar: '#0A1113', rail: '#070D0E', ink: '#CBE0E0', line: 'rgba(203,224,224,.16)' } },
  { id: 'light', label: 'Light', tone: 'light', neutral: true, swatch: { canvas: '#FFFFFF', sidebar: '#FAFAFA', rail: '#F4F4F5', ink: '#09090B', line: 'rgba(9,9,11,.10)' } },
  { id: 'sand', label: 'Sand', tone: 'light', neutral: false, swatch: { canvas: '#EFECE6', sidebar: '#EAE6DF', rail: '#E4E0D8', ink: '#272522', line: 'rgba(39,37,34,.10)' } },
  { id: 'mist', label: 'Mist', tone: 'light', neutral: false, swatch: { canvas: '#E9EEF2', sidebar: '#E3E9EE', rail: '#DCE3E9', ink: '#1E293B', line: 'rgba(30,41,59,.10)' } },
  { id: 'lavender', label: 'Lavender', tone: 'light', neutral: false, swatch: { canvas: '#ECEAF2', sidebar: '#E5E2EE', rail: '#DFDCE8', ink: '#221F2D', line: 'rgba(34,31,45,.10)' } },
] as const;

export const THEME_IDS = THEMES.map(t => t.id) as readonly ThemeId[];
export const DEFAULT_THEME: ThemeId = 'dark';

export function isThemeId(v: unknown): v is ThemeId {
  return typeof v === 'string' && (THEME_IDS as readonly string[]).includes(v);
}
export function themeById(id: ThemeId): ThemeDef {
  return THEMES.find(t => t.id === id) ?? THEMES[0]!;
}
export function toneOf(id: ThemeId): Tone {
  return themeById(id).tone;
}
