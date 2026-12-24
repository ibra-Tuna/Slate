import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView } from '../components/settings/SettingsView';
import { useMainView } from '../components/settings/viewStore';
import { THEME_CHANGE_EVENT, type ThemeChangeDetail } from '../design/applyAppearance';
import { createAppStore, type AppStore } from '../store/createAppStore';
import { renderWithStore, screen } from '../test/render';
import { seedAppearanceFromMirror, useAppearance } from './useAppearance';

interface MediaState { light: boolean; reduced: boolean }
type MediaListener = (ev: MediaQueryListEvent) => void;

/** Controllable matchMedia mock: `setLight`/`setReduced` notify both modern and legacy listeners. */
function installMatchMedia(initial: Partial<MediaState> = {}) {
  const state: MediaState = { light: initial.light ?? false, reduced: initial.reduced ?? false };
  const lists = new Map<string, { listeners: Set<MediaListener>; legacy: Set<MediaListener> }>();
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => {
    let entry = lists.get(query);
    if (!entry) {
      entry = { listeners: new Set(), legacy: new Set() };
      lists.set(query, entry);
    }
    const matches = () => (
      query.includes('prefers-color-scheme: light') ? state.light
        : query.includes('prefers-reduced-motion: reduce') ? state.reduced
          : false
    );
    return {
      media: query,
      get matches() { return matches(); },
      onchange: null,
      addEventListener: (_type: string, cb: MediaListener) => { entry!.listeners.add(cb); },
      removeEventListener: (_type: string, cb: MediaListener) => { entry!.listeners.delete(cb); },
      addListener: (cb: MediaListener) => { entry!.legacy.add(cb); },
      removeListener: (cb: MediaListener) => { entry!.legacy.delete(cb); },
      dispatchEvent: () => false,
    } as unknown as MediaQueryList;
  }) as typeof window.matchMedia;
  const notify = (kind: keyof MediaState) => {
    const query = kind === 'light' ? '(prefers-color-scheme: light)' : '(prefers-reduced-motion: reduce)';
    const entry = lists.get(query);
    if (!entry) return;
    const event = { matches: state[kind], media: query } as MediaQueryListEvent;
    for (const cb of [...entry.listeners, ...entry.legacy]) cb(event);
  };
  return {
    setLight(v: boolean) { state.light = v; notify('light'); },
    setReduced(v: boolean) { state.reduced = v; notify('reduced'); },
    listenerCount(query: string) {
      const entry = lists.get(query);
      return entry ? entry.listeners.size + entry.legacy.size : 0;
    },
    restore() {
      if (original) window.matchMedia = original;
      else Reflect.deleteProperty(window, 'matchMedia');
    },
  };
}

function AppearanceHarness({ store }: { store: AppStore }) {
  useAppearance(store);
  return null;
}

beforeEach(() => {
  const root = document.documentElement;
  for (const k of Object.keys(root.dataset)) delete root.dataset[k];
  root.lang = '';
  localStorage.clear();
  useMainView.setState({ view: 'settings', section: 'appearance' });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useAppearance', () => {
  it('follows live OS light/dark changes, fires themechange, and remembers the last theme of each tone', () => {
    const media = installMatchMedia({ light: false });
    try {
      const store = createAppStore();
      const { unmount } = renderHook(() => useAppearance(store));

      // Pick one dark and one light theme manually; both tones are remembered.
      act(() => store.getState().setAppearance({ theme: 'nord' }));
      act(() => store.getState().setAppearance({ theme: 'sand' }));
      expect(JSON.parse(localStorage.getItem('slate.appearance')!)).toMatchObject({ lastDark: 'nord', lastLight: 'sand' });

      act(() => store.getState().setAppearance({ followSystem: true }));
      expect(document.documentElement.dataset.theme).toBe('nord');
      expect(document.documentElement.dataset.tone).toBe('dark');

      const events: ThemeChangeDetail[] = [];
      const onTheme = (e: Event) => events.push((e as CustomEvent<ThemeChangeDetail>).detail);
      window.addEventListener(THEME_CHANGE_EVENT, onTheme);
      try {
        act(() => media.setLight(true));
        expect(document.documentElement.dataset.theme).toBe('sand');
        expect(document.documentElement.dataset.tone).toBe('light');
        expect(events.at(-1)).toEqual({ theme: 'sand', tone: 'light' });
        expect(JSON.parse(localStorage.getItem('slate.appearance')!)).toMatchObject({
          followSystem: true, lastDark: 'nord', lastLight: 'sand',
        });

        act(() => media.setLight(false));
        expect(document.documentElement.dataset.theme).toBe('nord');
        expect(document.documentElement.dataset.tone).toBe('dark');
      } finally {
        window.removeEventListener(THEME_CHANGE_EVENT, onTheme);
      }

      unmount();
      expect(media.listenerCount('(prefers-color-scheme: light)')).toBe(0);
      expect(media.listenerCount('(prefers-reduced-motion: reduce)')).toBe(0);
    } finally {
      media.restore();
    }
  });

  it('restores follow-system with the remembered pair after a reload via seedAppearanceFromMirror', () => {
    const media = installMatchMedia({ light: false });
    try {
      const first = createAppStore();
      const h1 = renderHook(() => useAppearance(first));
      act(() => first.getState().setAppearance({ theme: 'nord' }));
      act(() => first.getState().setAppearance({ theme: 'sand' }));
      act(() => first.getState().setAppearance({ followSystem: true }));
      h1.unmount();

      const second = createAppStore();
      seedAppearanceFromMirror(second);
      expect(second.getState().settings.appearance.followSystem).toBe(true);
      const h2 = renderHook(() => useAppearance(second));
      expect(document.documentElement.dataset.theme).toBe('nord');
      act(() => media.setLight(true));
      expect(document.documentElement.dataset.theme).toBe('sand');
      expect(JSON.parse(localStorage.getItem('slate.appearance')!)).toMatchObject({
        followSystem: true, lastDark: 'nord', lastLight: 'sand',
      });
      h2.unmount();
    } finally {
      media.restore();
    }
  });

  it('updates the Settings theme selection when the OS scheme flips while mounted', () => {
    const media = installMatchMedia({ light: false });
    try {
      localStorage.setItem('slate.appearance', JSON.stringify({ lastDark: 'nord', lastLight: 'sand' }));
      const store = createAppStore();
      store.getState().setAppearance({ followSystem: true, theme: 'dark' });
      renderWithStore(<><AppearanceHarness store={store} /><SettingsView /></>, { store });
      expect(screen.getByRole('radio', { name: 'Nord' })).toHaveAttribute('aria-checked', 'true');

      act(() => media.setLight(true));
      expect(screen.getByRole('radio', { name: 'Sand' })).toHaveAttribute('aria-checked', 'true');
      expect(document.documentElement.dataset.theme).toBe('sand');
    } finally {
      media.restore();
    }
  });

  it('tracks the OS reduced-motion preference live when Motion is set to System', () => {
    const media = installMatchMedia({ reduced: false });
    try {
      const store = createAppStore();
      const { unmount } = renderHook(() => useAppearance(store));
      expect(document.documentElement.dataset.motion).toBe('full');
      act(() => media.setReduced(true));
      expect(document.documentElement.dataset.motion).toBe('reduce');
      act(() => media.setReduced(false));
      expect(document.documentElement.dataset.motion).toBe('full');
      unmount();
    } finally {
      media.restore();
    }
  });

  it('wires ui.showHints to data-hints and ui.language to <html lang>', () => {
    const media = installMatchMedia();
    try {
      const store = createAppStore();
      const { unmount } = renderHook(() => useAppearance(store));
      expect(document.documentElement.dataset.hints).toBe('on');
      expect(document.documentElement.lang).toBe('en');

      act(() => store.getState().updateSettings({ ui: { showHints: false } }));
      expect(document.documentElement.dataset.hints).toBe('off');
      act(() => store.getState().updateSettings({ ui: { showHints: true } }));
      expect(document.documentElement.dataset.hints).toBe('on');

      act(() => store.getState().updateSettings({ ui: { language: 'fr' } }));
      expect(document.documentElement.lang).toBe('fr');
      unmount();
    } finally {
      media.restore();
    }
  });

  it('ignores a corrupt "null" appearance mirror in seed and hook', () => {
    localStorage.setItem('slate.appearance', 'null');
    const store = createAppStore();
    expect(() => seedAppearanceFromMirror(store)).not.toThrow();
    expect(() => renderHook(() => useAppearance(store))).not.toThrow();
  });
});
