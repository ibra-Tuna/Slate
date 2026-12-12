import type { Density, FontSize, MotionPref, ThemeId, Tone } from '../shared/uiTypes';
import { DEFAULT_THEME, isThemeId, toneOf } from './themes';

/** The appearance subset the shell needs before first paint (mirrors AppSettings.appearance). */
export interface AppearanceInput {
  theme?: ThemeId;
  followSystem?: boolean;
  /** Remembered pair for "Follow system": the last dark and last light theme picked. */
  lastDark?: ThemeId;
  lastLight?: ThemeId;
  density?: Density;
  fontSize?: FontSize;
  reduceMotion?: MotionPref;
  userAlign?: 'right' | 'left';
  showHints?: boolean;
  monoFont?: string;
}
export interface ResolvedAppearance {
  theme: ThemeId; tone: Tone; density: Density; fontSize: FontSize;
  motionPref: MotionPref; motion: 'reduce' | 'full'; userAlign: 'right' | 'left';
}
export interface ThemeChangeDetail { theme: ThemeId; tone: Tone }

export const APPEARANCE_MIRROR_KEY = 'slate.appearance';
export const THEME_CHANGE_EVENT = 'themechange';

/** The element whose centre seeds the next theme wipe (a click target). */
let pendingOrigin: Element | null = null;
/** Guards the theme-switch cleanup so an old wipe cannot clear a newer one's state. */
let wipeToken = 0;
export function rememberThemeOrigin(el: Element | null | undefined) { pendingOrigin = el ?? null; }

const DENSITIES: readonly Density[] = ['compact', 'comfortable', 'spacious'];
const FONT_SIZES: readonly FontSize[] = [13, 14, 15, 16];
const MOTIONS: readonly MotionPref[] = ['system', 'reduce', 'full'];

function mq(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
}
export const systemPrefersReducedMotion = () => mq('(prefers-reduced-motion: reduce)');
export const systemPrefersLight = () => mq('(prefers-color-scheme: light)');

export function resolveAppearance(a: AppearanceInput): ResolvedAppearance {
  let theme: ThemeId = isThemeId(a.theme) ? a.theme : DEFAULT_THEME;
  if (a.followSystem) {
    const wantLight = systemPrefersLight();
    const dark = isThemeId(a.lastDark) && toneOf(a.lastDark) === 'dark' ? a.lastDark : (toneOf(theme) === 'dark' ? theme : 'dark');
    const light = isThemeId(a.lastLight) && toneOf(a.lastLight) === 'light' ? a.lastLight : (toneOf(theme) === 'light' ? theme : 'light');
    theme = wantLight ? light : dark;
  }
  const density = a.density && DENSITIES.includes(a.density) ? a.density : 'comfortable';
  const fontSize = a.fontSize && FONT_SIZES.includes(a.fontSize) ? a.fontSize : 14;
  const motionPref = a.reduceMotion && MOTIONS.includes(a.reduceMotion) ? a.reduceMotion : 'system';
  const motion = motionPref === 'reduce' || (motionPref === 'system' && systemPrefersReducedMotion()) ? 'reduce' : 'full';
  return { theme, tone: toneOf(theme), density, fontSize, motionPref, motion, userAlign: a.userAlign === 'left' ? 'left' : 'right' };
}

export function readAppearanceMirror(): AppearanceInput {
  try {
    const raw = window.localStorage.getItem(APPEARANCE_MIRROR_KEY);
    return raw ? (JSON.parse(raw) as AppearanceInput) : {};
  } catch {
    return {};
  }
}
function writeAppearanceMirror(a: AppearanceInput) {
  try { window.localStorage.setItem(APPEARANCE_MIRROR_KEY, JSON.stringify(a)); } catch { /* private mode */ }
}

export interface ApplyOptions {
  /** Ask for the circle-wipe View Transition (skipped under reduced motion, RM-1). */
  animate?: boolean;
  /** Persist to the localStorage first-paint mirror (default true). */
  mirror?: boolean;
  root?: HTMLElement;
}

type ViewTransitionDoc = Document & { startViewTransition?: (cb: () => void) => unknown };

/**
 * Writes <html data-theme data-tone data-density data-font-size data-motion …>.
 * Runs before React renders (index.html applies the mirror inline) and again
 * whenever settings change. Fires a `themechange` event when the theme changes,
 * so canvas renderers can re-read --ink-rgb.
 */
export function applyAppearance(input: AppearanceInput, opts: ApplyOptions = {}): ResolvedAppearance {
  const root = opts.root ?? document.documentElement;
  const r = resolveAppearance(input);
  const prevTheme = root.dataset.theme;
  const themeChanged = prevTheme !== r.theme;

  const write = () => {
    root.dataset.theme = r.theme;
    root.dataset.tone = r.tone;
    root.dataset.density = r.density;
    root.dataset.fontSize = String(r.fontSize);
    root.dataset.motion = r.motion;
    root.dataset.motionPref = r.motionPref;
    root.dataset.userAlign = r.userAlign;
    root.dataset.mono = input.monoFont === 'System' ? 'system' : 'jetbrains';
    if (input.showHints !== undefined) root.dataset.hints = input.showHints ? 'on' : 'off';
  };

  if (themeChanged && prevTheme) {
    const doc = root.ownerDocument as ViewTransitionDoc;
    const canWipe = opts.animate && r.motion !== 'reduce' && typeof doc.startViewTransition === 'function';
    // Circle wipe seeded at the click target (or the window centre).
    const rect = pendingOrigin?.getBoundingClientRect?.();
    const x = rect ? Math.round(rect.left + rect.width / 2) : Math.round(window.innerWidth / 2);
    const y = rect ? Math.round(rect.top + rect.height / 2) : Math.round(window.innerHeight / 2);
    const radius = Math.ceil(Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)));
    pendingOrigin = null;
    root.style.setProperty('--theme-x', `${x}px`);
    root.style.setProperty('--theme-y', `${y}px`);
    root.style.setProperty('--theme-r', `${radius}px`);
    const clearVars = () => {
      root.style.removeProperty('--theme-x');
      root.style.removeProperty('--theme-y');
      root.style.removeProperty('--theme-r');
    };
    // `theme-switching` turns every transition off, so it must never outlive the wipe: a paused
    // requestAnimationFrame (window occluded, restored, or maximized mid-wipe) used to leave it
    // on and the whole UI stopped animating. Every path ends through this token-guarded cleanup.
    const token = ++wipeToken;
    let done = false;
    const end = () => {
      if (done || token !== wipeToken) return;
      done = true;
      root.classList.remove('theme-switching');
      clearVars();
    };
    if (canWipe) {
      root.classList.add('theme-switching');
      const vt = doc.startViewTransition!(write) as { finished?: Promise<void> } | undefined;
      void vt?.finished?.then(end, end);
      setTimeout(end, 600);
    } else {
      // one frame without transitions, so surfaces don't sweep through mixed colors
      root.classList.add('theme-switching');
      write();
      if (opts.animate && r.motion !== 'reduce') {
        const splash = root.ownerDocument.createElement('div');
        splash.className = 'theme-splash';
        root.ownerDocument.body.appendChild(splash);
        setTimeout(() => splash.remove(), 520);
      }
      const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb: FrameRequestCallback) => setTimeout(() => cb(0), 16);
      raf(() => raf(end));
      setTimeout(end, 120);
    }
  } else {
    write();
  }

  if (opts.mirror !== false) {
    const next: AppearanceInput = { ...input };
    if (isThemeId(input.theme) && !input.followSystem) {
      if (toneOf(input.theme) === 'dark') next.lastDark = input.theme; else next.lastLight = input.theme;
    }
    writeAppearanceMirror(next);
  }
  if (themeChanged) {
    root.ownerDocument.defaultView?.dispatchEvent(
      new CustomEvent<ThemeChangeDetail>(THEME_CHANGE_EVENT, { detail: { theme: r.theme, tone: r.tone } }),
    );
  }
  return r;
}

/** Canvas renderers read colors from tokens, never from JS constants. */
export function readInkRgb(root: HTMLElement = document.documentElement): [number, number, number] {
  const raw = getComputedStyle(root).getPropertyValue('--ink-rgb').trim();
  const parts = raw.split(',').map(s => Number(s.trim()));
  return parts.length === 3 && parts.every(n => Number.isFinite(n)) ? [parts[0]!, parts[1]!, parts[2]!] : [250, 250, 250];
}
