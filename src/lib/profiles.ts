import { useSyncExternalStore } from 'react';
import type { ThemeId } from '../shared/uiTypes';
import type { AppStore } from '../store/createAppStore';

/** A local profile: identity plus the look and default model it restores. */
export interface Profile {
  id: string;
  name: string;
  theme: ThemeId;
  density: string;
  fontSize: number;
  defaultModel: string | null;
  /** Whether the profile follows the OS light/dark setting (CODE-87). */
  followSystem?: boolean;
}

export interface ProfileState {
  profiles: Profile[];
  activeId: string;
}

const KEY = 'slate.profiles';
const FALLBACK: ProfileState = {
  activeId: 'personal',
  profiles: [{ id: 'personal', name: 'Personal', theme: 'dark', density: 'comfortable', fontSize: 14, defaultModel: null }],
};

let state: ProfileState = load();
const listeners = new Set<() => void>();

function load(): ProfileState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return FALLBACK;
    const parsed = JSON.parse(raw) as Partial<ProfileState>;
    if (!Array.isArray(parsed.profiles) || parsed.profiles.length === 0) return FALLBACK;
    const profiles = parsed.profiles
      .filter((p): p is Profile => !!p && typeof p.id === 'string' && typeof p.name === 'string')
      .map(p => ({
        ...p,
        theme: (isTheme(String(p.theme)) ? p.theme : 'dark') as ThemeId,
        density: ['compact', 'comfortable', 'spacious'].includes(String(p.density)) ? p.density : 'comfortable',
        fontSize: [13, 14, 15, 16].includes(Number(p.fontSize)) ? Number(p.fontSize) : 14,
        defaultModel: typeof p.defaultModel === 'string' && p.defaultModel ? p.defaultModel : null,
        followSystem: !!p.followSystem,
      }));
    if (!profiles.length) return FALLBACK;
    const activeId = profiles.some(p => p.id === parsed.activeId) ? parsed.activeId! : profiles[0]!.id;
    return { profiles, activeId };
  } catch {
    return FALLBACK;
  }
}

function commit(next: ProfileState) {
  state = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  listeners.forEach(fn => fn());
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };
const snapshot = () => state;

export function useProfiles() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function activeProfile(s: ProfileState = state): Profile {
  return s.profiles.find(p => p.id === s.activeId) ?? s.profiles[0]!;
}

/** Copies the live look and default model into the profile currently active (CODE-87). */
function syncActiveProfile(store: AppStore): ProfileState {
  const st = store.getState();
  const a = st.settings.appearance;
  const profiles = state.profiles.map(p => p.id === state.activeId ? {
    ...p,
    theme: (isTheme(a.theme) ? a.theme : p.theme) as ThemeId,
    density: a.density,
    fontSize: a.fontSize,
    defaultModel: st.settings.defaultModel ?? null,
    followSystem: !!a.followSystem,
  } : p);
  return { ...state, profiles };
}

/** Writes a profile's look and default model into the live settings. */
export function applyProfile(id: string, store: AppStore) {
  if (id === state.activeId) return;
  const saved = syncActiveProfile(store);
  const next = saved.profiles.find(p => p.id === id);
  if (!next) return;
  commit({ ...saved, activeId: id });
  store.getState().setAppearance({ theme: next.theme, density: next.density as 'compact' | 'comfortable' | 'spacious', fontSize: next.fontSize as 13 | 14 | 15 | 16, followSystem: next.followSystem ?? false });
  store.getState().updateSettings({ defaultModel: next.defaultModel });
}

export function createProfile(name: string, store: AppStore, from?: Partial<Profile>): Profile {
  const saved = syncActiveProfile(store);
  const a = store.getState().settings.appearance;
  const profile: Profile = {
    id: `p-${Date.now().toString(36)}`,
    name: name.trim() || 'Untitled',
    theme: (isTheme(a.theme) ? a.theme : 'dark') as ThemeId,
    density: a.density,
    fontSize: a.fontSize,
    defaultModel: store.getState().settings.defaultModel ?? null,
    followSystem: !!a.followSystem,
    ...from,
  };
  commit({ profiles: [...saved.profiles, profile], activeId: profile.id });
  return profile;
}

export function renameProfile(id: string, name: string) {
  commit({ ...state, profiles: state.profiles.map(p => (p.id === id ? { ...p, name: name.trim() || p.name } : p)) });
}

export function deleteProfile(id: string, store: AppStore) {
  if (state.profiles.length <= 1) return;
  const wasActive = state.activeId === id;
  // When deleting the active profile, do not copy its live look over first (CODE-87).
  const base = wasActive ? state : syncActiveProfile(store);
  const profiles = base.profiles.filter(p => p.id !== id);
  const activeId = wasActive ? profiles[0]!.id : base.activeId;
  commit({ profiles, activeId });
  if (wasActive) {
    const next = profiles[0]!;
    store.getState().setAppearance({ theme: next.theme, density: next.density as 'compact' | 'comfortable' | 'spacious', fontSize: next.fontSize as 13 | 14 | 15 | 16, followSystem: next.followSystem ?? false });
    store.getState().updateSettings({ defaultModel: next.defaultModel });
  }
}

function isTheme(v: string): boolean {
  return ['dark', 'oled', 'nocturne', 'moss', 'dusk', 'espresso', 'nord', 'oceanic', 'light', 'sand', 'mist', 'lavender'].includes(v);
}
