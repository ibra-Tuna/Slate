import * as bootModule from './boot';
import { BOOT_LETTERS, BOOT_STEPS, letterProgress, lettersComplete, startBoot, type BootStep } from './boot';

const STEPS = Object.keys(BOOT_STEPS) as BootStep[];

function makeOverlay() {
  document.body.innerHTML = `
    <div id="slate-boot" role="status">
      <div class="sb-inner">
        <div class="sb-mark"><svg></svg><canvas class="sb-canvas"></canvas></div>
        <div class="sb-progress">
          <div class="sb-track"><i class="sb-bar"></i></div>
          <p class="sb-status">Starting Slate…</p>
        </div>
      </div>
    </div>
    <div id="root"></div>`;
}

function deferred() {
  let resolve!: (v?: unknown) => void;
  let reject!: (e?: unknown) => void;
  const promise = new Promise<unknown>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  delete document.documentElement.dataset.motion;
  delete document.documentElement.dataset.boot;
  delete document.documentElement.dataset.bootProgress;
  delete document.documentElement.dataset.bootLetters;
  delete document.documentElement.dataset.bootIntro;
  delete document.documentElement.dataset.failed;
  localStorage.clear();
});

describe('boot progress mapping', () => {
  it('maps 0..1 across the six letters of "Slate."', () => {
    expect(BOOT_LETTERS).toEqual(['S', 'l', 'a', 't', 'e', '.']);
    expect(lettersComplete(0)).toBe(0);
    expect(lettersComplete(1 / 6)).toBe(1);
    expect(lettersComplete(0.5)).toBe(3);
    expect(lettersComplete(1)).toBe(6);
    expect(letterProgress(0, 0)).toBe(0);
    expect(letterProgress(0.5, 2)).toBe(1);
    expect(letterProgress(0.5, 3)).toBe(0);
    expect(letterProgress(1, 5)).toBe(1);
    expect(Object.values(BOOT_STEPS).reduce((sum, w) => sum + w, 0)).toBeCloseTo(1, 10);
  });

  it('has no replay intro or revision-gated intro API', () => {
    expect('replayIntro' in bootModule).toBe(false);
    expect('introMode' in bootModule).toBe(false);
  });
});

describe('boot readiness gate', () => {
  it('waits for fonts, icons, bootstrap, chunks, the mounted shell, panel data and model warm-up', async () => {
    vi.useFakeTimers();
    document.documentElement.dataset.motion = 'reduce';
    makeOverlay();
    const boot = startBoot();
    const gates = new Map<BootStep, ReturnType<typeof deferred>>();
    for (const step of STEPS) {
      const d = deferred();
      gates.set(step, d);
      boot.track(step, d.promise);
    }
    // No fixed timer may finish boot while real work is pending.
    await vi.advanceTimersByTimeAsync(5000);
    expect(document.documentElement.dataset.boot).toBe('loading');
    expect(document.getElementById('slate-boot')).not.toBeNull();
    expect(document.documentElement.dataset.bootLetters).toBe('0');

    // fonts + icons + bootstrap + chunks = 0.50 -> 3 complete letters; shell/prefetch/models still gate boot.
    for (const step of ['fonts', 'icons', 'bootstrap', 'chunks'] as const) gates.get(step)!.resolve();
    await flush();
    expect(document.documentElement.dataset.boot).toBe('loading');
    expect(document.documentElement.dataset.bootProgress).toBe('0.500');
    expect(document.documentElement.dataset.bootLetters).toBe('3');
    expect(document.getElementById('slate-boot')).not.toBeNull();

    gates.get('shell')!.resolve();
    await flush();
    expect(document.documentElement.dataset.boot).toBe('loading');
    expect(document.documentElement.dataset.bootProgress).toBe('0.650');
    expect(document.documentElement.dataset.bootLetters).toBe('3');

    gates.get('prefetch')!.resolve();
    await flush();
    expect(document.documentElement.dataset.boot).toBe('loading');
    expect(document.documentElement.dataset.bootProgress).toBe('0.800');
    expect(document.documentElement.dataset.bootLetters).toBe('4');

    gates.get('models')!.resolve();
    await boot.done;
    expect(document.documentElement.dataset.boot).toBe('ready');
    expect(document.documentElement.dataset.bootProgress).toBe('1.000');
    expect(document.documentElement.dataset.bootLetters).toBe('6');
    expect(document.getElementById('slate-boot')).toBeNull();
  });

  it('reports a boot failure to the overlay and pre-module watchdog', async () => {
    const watchdogFail = vi.fn();
    vi.stubGlobal('__slateBootWatchdog', { fail: watchdogFail, ready: vi.fn() });
    makeOverlay();
    const boot = startBoot();
    boot.fail(new Error('module exploded'));
    expect(document.getElementById('slate-boot')?.hasAttribute('data-failed')).toBe(true);
    expect(watchdogFail).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('creates one overlay and one canvas on repeated startBoot calls', async () => {
    document.documentElement.dataset.motion = 'reduce';
    makeOverlay();
    const first = startBoot();
    const second = startBoot();
    expect(second).toBe(first);
    expect(document.querySelectorAll('#slate-boot')).toHaveLength(1);
    expect(document.querySelectorAll('#slate-boot .sb-canvas')).toHaveLength(1);
    for (const step of STEPS) first.track(step, Promise.resolve());
    await first.done;
    expect(document.getElementById('slate-boot')).toBeNull();
  });

  it('reduced motion still waits for readiness before clearing', async () => {
    document.documentElement.dataset.motion = 'reduce';
    makeOverlay();
    const boot = startBoot();
    for (const step of STEPS) {
      if (step === 'shell') continue;
      boot.track(step, Promise.resolve());
    }
    await flush();
    expect(document.documentElement.dataset.boot).toBe('loading');
    expect(document.getElementById('slate-boot')).not.toBeNull();
    boot.shellReady();
    await boot.done;
    expect(document.documentElement.dataset.boot).toBe('ready');
    expect(document.documentElement.dataset.bootLetters).toBe('6');
    expect(document.getElementById('slate-boot')).toBeNull();
  });
});
