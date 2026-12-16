/**
 * Boot controller (roadmap §5.13, UI-REVAMP P1). Owns the static `#slate-boot` node that
 * `index.html` paints before any module JS, advances it from real milestones, and removes it
 * once the shell can take input.
 *
 * The controller is deliberately outside React: the boot overlay must exist before the module
 * graph resolves, and React must not own a node that has to survive a failed render.
 */

export const BOOT = {
  /** Warm start floor, so a fast boot does not flash. */
  min: 600,
  /** Full decode only on the first run after an intro revision (or when forced). */
  intro: 1500,
  /** Reduced motion floor; the overlay must clear under 500 ms. */
  reduced: 350,
  /** Hard cap: the shell is usable after this even if a milestone is still pending. */
  cap: 3000,
  fade: 200,
  settingsTimeout: 800,
  fontsTimeout: 600,
  daemonTimeout: 1500,
} as const;

export type BootIntro = 'full' | 'warm';
export type BootMilestone = 'appearance' | 'shell' | 'settings' | 'fonts' | 'daemon';
type Gate = Extract<BootMilestone, 'appearance' | 'shell' | 'settings'>;

const WEIGHT: Record<BootMilestone, number> = {
  appearance: 0.05,
  shell: 0.3,
  settings: 0.3,
  fonts: 0.1,
  daemon: 0.25,
};
const GATES: Gate[] = ['appearance', 'shell', 'settings'];

const INTRO_KEY = 'slate.boot.intro';
/** Bump when the intro itself changes: `npm run build` users see it once more. */
export const INTRO_REVISION = '3';

export function introMode(reduced: boolean, stored: string | null): BootIntro {
  return reduced || stored === INTRO_REVISION ? 'warm' : 'full';
}

/** Static copy of the boot overlay, captured before the intro mutates it, for Replay intro. */
let bootTemplate: HTMLElement | null = null;
let replaying = false;

/**
 * Replays the startup overlay on top of the running app (Settings › Appearance › Replay intro).
 * Normal motion plays the same canvas intro for the full-intro floor; reduced motion shows the
 * static mark and short floor. Never clears `slate.boot.intro`, so warm starts stay warm.
 */
export function replayIntro(): Promise<void> {
  const root = document.documentElement;
  const prefersReduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const reduced = prefersReduced || root.dataset.motion === 'reduce';
  if (replaying || !bootTemplate) return Promise.resolve();
  replaying = true;
  try { localStorage.setItem(INTRO_KEY, INTRO_REVISION); } catch { /* private mode */ }
  const el = bootTemplate.cloneNode(true) as HTMLElement;
  el.removeAttribute('data-phase');
  el.removeAttribute('data-failed');
  el.setAttribute('aria-hidden', 'true');
  el.dataset.replay = '';
  document.body.appendChild(el);
  let ended = false;
  const ms = reduced ? BOOT.reduced : BOOT.intro;
  if (!reduced) runIntro(el, () => ended);
  const bar = el.querySelector<HTMLElement>('.sb-bar');
  if (bar) {
    bar.style.transition = `transform ${ms}ms linear`;
    requestAnimationFrame(() => { bar.style.transform = 'scaleX(1)'; });
  }
  return new Promise(resolve => {
    window.setTimeout(() => {
      ended = true;
      el.dataset.phase = 'out';
      window.setTimeout(() => {
        el.remove();
        replaying = false;
        resolve();
      }, BOOT.fade);
    }, ms);
  });
}

export interface BootController {
  readonly intro: BootIntro;
  readonly reduced: boolean;
  /** Starts a milestone; `timeoutMs` marks it complete even if `work` never settles. */
  track(milestone: Exclude<BootMilestone, 'appearance' | 'shell'>, work: Promise<unknown>, timeoutMs?: number): void;
  /** Called once the React shell has committed. */
  shellReady(): void;
  /** Escape hatch for the dev icon sheet; ends the overlay immediately. */
  skip(): void;
  /** Keeps the shell on screen with an honest failure line. */
  fail(reason: unknown): void;
  /** Resolves after the overlay node is removed. */
  readonly done: Promise<void>;
}

function mark(name: string) {
  try { performance.mark(name); } catch { /* older webviews */ }
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function startBoot(): BootController {
  const t0 = performance.now();
  mark('boot:start');
  const root = document.documentElement;
  const el = document.getElementById('slate-boot');
  if (el && !bootTemplate) bootTemplate = el.cloneNode(true) as HTMLElement;
  const reduced = root.dataset.motion === 'reduce';
  let stored: string | null = null;
  try { stored = localStorage.getItem(INTRO_KEY); } catch { /* private mode */ }
  const intro = introMode(reduced, stored);
  const minMs = reduced ? BOOT.reduced : intro === 'full' ? BOOT.intro : BOOT.min;

  root.dataset.boot = 'loading';
  root.dataset.bootIntro = intro;

  const bar = el?.querySelector<HTMLElement>('.sb-bar') ?? null;
  const status = el?.querySelector<HTMLElement>('.sb-status') ?? null;
  const completed = new Set<BootMilestone>();
  let ended = false;
  let resolveDone!: () => void;
  const done = new Promise<void>(resolve => { resolveDone = resolve; });
  const timers: number[] = [];

  const after = (ms: number, fn: () => void) => { timers.push(window.setTimeout(fn, ms)); };

  const paint = () => {
    if (!bar) return;
    const p = [...completed].reduce((sum, m) => sum + WEIGHT[m], 0);
    bar.style.transform = `scaleX(${Math.max(0.04, clamp01(p)).toFixed(3)})`;
  };
  paint();

  const gateOpen = () => GATES.every(m => completed.has(m));
  const elapsed = () => performance.now() - t0;

  function finish(reason: 'ready' | 'cap' | 'skip') {
    if (ended) return;
    ended = true;
    for (const id of timers) window.clearTimeout(id);
    window.removeEventListener('keydown', onKey, true);
    mark('boot:ready');
    try { performance.measure('boot:start->ready', 'boot:start', 'boot:ready'); } catch { /* marks unsupported */ }
    try { localStorage.setItem(INTRO_KEY, INTRO_REVISION); } catch { /* private mode */ }
    root.dataset.boot = 'ready';

    if (reason === 'cap' && !gateOpen()) {
      console.warn(`boot: cap reached at ${Math.round(elapsed())} ms with ${GATES.filter(m => !completed.has(m)).join(', ')} pending`);
    }
    if (!el) { resolveDone(); return; }

    el.dataset.phase = 'out';
    el.setAttribute('aria-hidden', 'true');
    after(BOOT.fade, () => {
      el.remove();
      // The static boot title bar hands over to the React TitleBar once the overlay clears.
      document.getElementById('slate-titlebar')?.remove();
      resolveDone();
    });
  }

  function maybeFinish() {
    if (ended || elapsed() < minMs || !gateOpen()) return;
    finish('ready');
  }

  function complete(m: BootMilestone) {
    if (ended || completed.has(m)) return;
    completed.add(m);
    paint();
    maybeFinish();
  }

  function track(milestone: Exclude<BootMilestone, 'appearance' | 'shell'>, work: Promise<unknown>, timeoutMs = 1000) {
    if (ended || completed.has(milestone)) return;
    const started = performance.now();
    const timeout = new Promise<void>(resolve => { timers.push(window.setTimeout(resolve, timeoutMs)); });
    void Promise.race([work.catch(() => undefined), timeout]).then(() => {
      if (performance.now() - started >= timeoutMs) console.warn(`boot: ${milestone} did not settle in ${timeoutMs} ms`);
      complete(milestone);
    });
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !ended) finish('skip');
  };
  window.addEventListener('keydown', onKey, true);

  // 1. First frame after the appearance mirror: the theme is already on <html>.
  requestAnimationFrame(() => complete('appearance'));
  after(120, () => complete('appearance'));

  // 2. Hard cap.
  after(BOOT.cap, () => finish('cap'));

  // 3. Intro: full decode only on first run after a revision. Warm starts keep the static mark.
  if (intro === 'full' && !reduced && el) runIntro(el, () => ended);
  // 4. Floor: the overlay never clears before `minMs`, even if every milestone is instant.
  // The +16 ms pads timer-resolution jitter so the floor check cannot fire a hair early.
  after(minMs + 16, maybeFinish);

  return {
    intro,
    reduced,
    track,
    shellReady() {
      mark('boot:shell');
      complete('shell');
    },
    skip: () => finish('skip'),
    fail(reason) {
      if (ended || !el) return;
      console.error('Slate failed to start', reason);
      el.dataset.failed = '';
      if (status) status.textContent = 'Slate could not start. See the console for details.';
    },
    done,
  };
}

/**
 * Canvas intro for the first run after an intro revision. The renderer is a lazy chunk so a
 * warm start never pays for it. Paused while the window is hidden.
 */
function runIntro(el: HTMLElement, ended: () => boolean) {
  const canvas = document.createElement('canvas');
  canvas.className = 'sb-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  el.prepend(canvas);

  void import('../components/brand/bootMark').then(({ bootPalette, drawBootFrame }) => {
    if (ended()) { canvas.remove(); return; }
    const ctx = canvas.getContext('2d');
    if (!ctx) { canvas.remove(); return; }
    // Hide the static mark only once the renderer is here; a failed chunk keeps the mark.
    const markBox = el.querySelector<HTMLElement>('.sb-mark');
    if (markBox) markBox.style.display = 'none';
    const palette = bootPalette();
    const started = performance.now();
    const crossAt = 900;
    const crossMs = 300;

    const frame = (now: number) => {
      if (ended()) { canvas.remove(); return; }
      if (!document.hidden) {
        const t = now - started;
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
        const cross = clamp01((t - crossAt) / crossMs);
        if (cross < 1) {
          ctx.save();
          ctx.globalAlpha = 1 - cross;
          // 1.9x keeps the last letter's lock inside the 1.5 s budget.
          drawBootFrame(ctx, w, h, Math.min((t / 1000) * 1.9, 2.6), palette, 'glitch');
          ctx.restore();
        }
        if (cross > 0) {
          ctx.save();
          ctx.globalAlpha = cross;
          drawBootFrame(ctx, w, h, (t / 1000) % 3.2, palette, 'ripple');
          ctx.restore();
        }
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}
