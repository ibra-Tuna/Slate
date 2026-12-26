import '@testing-library/jest-dom/vitest';
import { clearMocks } from '@tauri-apps/api/mocks';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Build-time version constant injected by vite.config.ts (plain Vitest runs keep a default).
(globalThis as { __APP_VERSION__?: string }).__APP_VERSION__ ??= '0.5.2';

afterEach(() => {
  // Node-environment tests (scripts/*.test.ts) have no DOM and no Tauri internals to reset.
  if (typeof window === 'undefined') return;
  cleanup();
  clearMocks();
});

// ---- jsdom gaps used by the shell and Radix (§5.12 D.1) ----
if (typeof window !== 'undefined') {
  // Node 26 defines an unbacked `localStorage`, which jsdom copies over its own. Provide a
  // small in-memory Storage so appearance/profile code behaves like a real browser.
  if (!window.localStorage) {
    class MemoryStorage implements Storage {
      private map = new Map<string, string>();
      get length() { return this.map.size; }
      clear() { this.map.clear(); }
      getItem(key: string) { return this.map.has(key) ? this.map.get(key)! : null; }
      key(i: number) { return [...this.map.keys()][i] ?? null; }
      removeItem(key: string) { this.map.delete(key); }
      setItem(key: string, value: string) { this.map.set(key, String(value)); }
    }
    const storage = new MemoryStorage();
    Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  }
  const proto = window.HTMLDialogElement?.prototype as (HTMLDialogElement & { __slatePolyfill?: boolean }) | undefined;
  if (proto && typeof proto.showModal !== 'function') {
    proto.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
    proto.show = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
    proto.close = function (this: HTMLDialogElement) {
      if (!this.hasAttribute('open')) return;
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = function () {};
  // AutoAnimate uses Element.animate; keep the polyfill on Node so motion-dom still sees no
  // own `animate` on Element.prototype and uses its JS animation path in jsdom.
  const nodeProto = window.Node?.prototype as (Node & { animate?: unknown }) | undefined;
  if (nodeProto && typeof nodeProto.animate !== 'function') {
    nodeProto.animate = function () {
      return {
        finished: Promise.resolve(),
        playState: 'finished',
        cancel() {},
        play() {},
        pause() {},
        addEventListener() {},
        removeEventListener() {},
      } as unknown as Animation;
    };
  }
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
  }
  if (!('ResizeObserver' in window)) {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  // jsdom has no 2D canvas backend; behave like a browser without canvas support so components
  // take their documented fallback without jsdom printing "Not implemented" for every mount.
  const canvasProto = window.HTMLCanvasElement?.prototype;
  if (canvasProto && typeof canvasProto.getContext === 'function') {
    canvasProto.getContext = function getContext() { return null; };
  }
  if (!window.matchMedia) {
    window.matchMedia = (query: string) => ({
      matches: false, media: query, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    }) as MediaQueryList;
  }
}
