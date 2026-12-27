/**
 * Boot controller: a hard startup gate with one overlay, one static title bar and one canvas
 * wordmark. Progress is the weighted sum of real initialization steps; the six letters of
 * "Slate." complete in order across 0..1 and the overlay clears when every step has settled.
 */
import { bootPalette, drawBootProgress } from '../components/brand/bootMark';

export const BOOT = { fade: 150 } as const;

/** Real readiness steps; weights sum to 1. Boot waits for fonts, icons, hydration, child chunks, the mounted shell, panel data and local model warm-up. */
export const BOOT_STEPS = {
  fonts: 0.08,
  icons: 0.04,
  bootstrap: 0.13,
  chunks: 0.25,
  shell: 0.15,
  prefetch: 0.15,
  models: 0.20,
} as const;
export type BootStep = keyof typeof BOOT_STEPS;

export const BOOT_LETTERS = ['S', 'l', 'a', 't', 'e', '.'] as const;
const LETTER_COUNT = BOOT_LETTERS.length;
const STEPS = Object.keys(BOOT_STEPS) as BootStep[];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Number of complete letters at `progress` (0 → 0, 0.5 → 3, 1 → 6). */
export function lettersComplete(progress: number): number {
  return Math.min(LETTER_COUNT, Math.floor(clamp01(progress) * LETTER_COUNT + 1e-9));
}

/** Continuous 0..1 fill for one letter; at progress=1 every letter is 1. */
export function letterProgress(progress: number, index: number): number {
  return clamp01(clamp01(progress) * LETTER_COUNT - index);
}

export interface BootController {
  readonly reduced: boolean;
  /** Tracks one real readiness promise; the boot clears only after every step settles. */
  track(step: BootStep, work: Promise<unknown>): void;
  /** Called once the hidden React shell has committed. */
  shellReady(): void;
  /** Keeps the overlay up with an honest failure line. */
  fail(reason: unknown): void;
  /** Updates the status line under the progress bar while real work runs. */
  setStatus(text: string): void;
  /** Resolves after the overlay node is removed. */
  readonly done: Promise<void>;
}

function mark(name: string) {
  try { performance.mark(name); } catch { /* older webviews */ }
}

let activeBoot: BootController | null = null;
let activeBootEl: HTMLElement | null = null;

export function startBoot(): BootController {
  // StrictMode/dev double calls reuse the one active controller, overlay and canvas.
  if (activeBoot && activeBootEl === document.getElementById('slate-boot')) return activeBoot;
  activeBoot = null;

  mark('boot:start');
  const root = document.documentElement;
  const el = document.getElementById('slate-boot');
  activeBootEl = el;
  const canvas = el?.querySelector<HTMLCanvasElement>('.sb-canvas') ?? null;
  const bar = el?.querySelector<HTMLElement>('.sb-bar') ?? null;
  const status = el?.querySelector<HTMLElement>('.sb-status') ?? null;
  const staticMark = el?.querySelector<HTMLElement>('.sb-mark svg') ?? null;
  const reduced = root.dataset.motion === 'reduce';
  root.dataset.boot = 'loading';
  root.dataset.bootProgress = '0.000';
  root.dataset.bootLetters = '0';

  const ctx = canvas?.getContext('2d') ?? null;
  if (ctx && staticMark) staticMark.style.display = 'none';

  const completed = new Set<BootStep>();
  let progress = 0;
  let finished = false;
  let resolveDone!: () => void;
  const done = new Promise<void>(resolve => { resolveDone = resolve; });

  const draw = () => {
    if (!canvas || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawBootProgress(ctx, w, h, progress, bootPalette());
  };

  const setProgress = (next: number) => {
    progress = clamp01(next);
    root.dataset.bootProgress = progress.toFixed(3);
    root.dataset.bootLetters = String(lettersComplete(progress));
    if (bar) bar.style.transform = `scaleX(${progress.toFixed(3)})`;
    draw();
  };
  const onResize = () => draw();
  window.addEventListener('resize', onResize);
  draw();

  function finish() {
    if (finished) return;
    finished = true;
    window.removeEventListener('resize', onResize);
    setProgress(1);
    root.dataset.boot = 'ready';
    mark('boot:ready');
    try { performance.measure('boot:start->ready', 'boot:start', 'boot:ready'); } catch { /* marks unsupported */ }
    // The React shell reveals in the same frame and TitleBar removes the static bar before paint.
    document.getElementById('root')?.removeAttribute('inert');
    const rootWindow = window as unknown as { __slateBootWatchdog?: { ready?: () => void } };
    rootWindow.__slateBootWatchdog?.ready?.();
    window.dispatchEvent(new Event('slate:boot-ready'));
    activeBoot = null;
    activeBootEl = null;
    if (!el) { resolveDone(); return; }
    el.dataset.phase = 'out';
    el.setAttribute('aria-hidden', 'true');
    if (reduced) {
      el.remove();
      document.getElementById('slate-titlebar')?.remove();
      resolveDone();
      return;
    }
    window.setTimeout(() => {
      el.remove();
      document.getElementById('slate-titlebar')?.remove();
      resolveDone();
    }, BOOT.fade);
  }

  function complete(step: BootStep) {
    if (finished || completed.has(step)) return;
    completed.add(step);
    const p = STEPS.reduce((sum, key) => sum + (completed.has(key) ? BOOT_STEPS[key] : 0), 0);
    setProgress(p);
    if (completed.size === STEPS.length) finish();
  }

  const controller: BootController = {
    reduced,
    track(step, work) {
      if (finished || completed.has(step)) return;
      Promise.resolve(work).then(
        () => complete(step),
        err => {
          console.warn(`boot: ${step} did not settle cleanly`, err);
          complete(step);
        },
      );
    },
    shellReady() {
      mark('boot:shell');
      complete('shell');
    },
    fail(reason) {
      if (finished || !el) return;
      console.error('Slate failed to start', reason);
      el.dataset.failed = '';
      if (status) status.textContent = 'Slate could not start. See the console for details.';
      const rootWindow = window as unknown as { __slateBootWatchdog?: { fail?: (reason: unknown) => void } };
      rootWindow.__slateBootWatchdog?.fail?.(reason);
    },
    setStatus(text) {
      if (finished || !status) return;
      status.textContent = text;
    },
    done,
  };
  activeBoot = controller;
  return controller;
}
