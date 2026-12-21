import { useLayoutEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../../lib/motionPref';

/** Fallback value of --dur-2 in ms (unit tests without the stylesheet). */
export const PANEL_MOTION_MS = 200;
/** One-frame grace so the CSS ease-in reaches its end before `hidden` is applied. */
export const PANEL_CLOSE_GRACE_MS = 32;
export const PANEL_SETTLE_MS = PANEL_MOTION_MS + PANEL_CLOSE_GRACE_MS;

export type PanelPresencePhase = 'closed' | 'opening' | 'open' | 'closing';

export interface PanelPresenceState {
  phase: PanelPresencePhase;
  /** Whether the panel must stay in the DOM (false only for a fully closed docked panel). */
  mounted: boolean;
  /** `data-open`: the expanded geometry target. False on the staged opening frame at width 0. */
  open: boolean;
  /** `data-closing`: the geometry is collapsing toward zero. */
  closing: boolean;
}

function motionDurationMs(): number {
  if (typeof window === 'undefined') return PANEL_MOTION_MS;
  const raw = window.getComputedStyle(document.documentElement).getPropertyValue('--dur-2').trim();
  const m = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(raw);
  if (!m) return PANEL_MOTION_MS;
  const value = Number(m[1] ?? 0);
  return m[2] === 's' ? value * 1000 : value;
}

/**
 * Symmetric, retargetable open/close presence for the shell's docked geometry reveals.
 *
 * Docked panels stay mounted (not `hidden`) while opening, open and closing; a close releases
 * `data-open` so CSS eases width back to 0, then applies `hidden` after the token duration. An
 * open mounts at width 0 for one painted frame before releasing `data-open`, so opening and
 * closing use the same CSS transition and rapid toggles resume from the current width. Overlay
 * panels keep their existing transform/visibility behavior and always stay mounted.
 */
export function usePanelPresence(open: boolean, docked: boolean): PanelPresenceState {
  const [phase, setPhase] = useState<PanelPresencePhase>(() => (open ? 'open' : 'closed'));
  const phaseRef = useRef(phase);
  const framesRef = useRef<number[]>([]);
  const timerRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const clearMotion = () => {
      for (const id of framesRef.current) cancelAnimationFrame(id);
      framesRef.current = [];
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    const commit = (next: PanelPresencePhase) => {
      if (phaseRef.current === next) return;
      phaseRef.current = next;
      setPhase(next);
    };
    clearMotion();

    if (!docked) {
      commit(open ? 'open' : 'closed');
      return clearMotion;
    }

    const current = phaseRef.current;
    if (open) {
      if (current === 'open') return clearMotion;
      if (prefersReducedMotion()) { commit('open'); return clearMotion; }
      if (current === 'closing') { commit('open'); return clearMotion; }
      // Closed: paint one frame at width 0 (mounted, no data-open), then release data-open.
      commit('opening');
      const first = requestAnimationFrame(() => {
        const second = requestAnimationFrame(() => {
          framesRef.current = [];
          commit('open');
        });
        framesRef.current = [second];
      });
      framesRef.current = [first];
      return clearMotion;
    }

    if (current === 'closed') return clearMotion;
    if (prefersReducedMotion() || current === 'opening') { commit('closed'); return clearMotion; }
    // Open -> closing: CSS eases width/opacity to 0; hide after the token duration (+ grace).
    commit('closing');
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      commit('closed');
    }, motionDurationMs() + PANEL_CLOSE_GRACE_MS);
    return clearMotion;
  }, [open, docked]);

  if (!docked) return { phase: open ? 'open' : 'closed', mounted: true, open, closing: false };
  return {
    phase,
    mounted: phase !== 'closed',
    open: phase === 'open' && open,
    closing: phase === 'closing',
  };
}
