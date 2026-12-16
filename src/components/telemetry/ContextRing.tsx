import { contextLevel, formatPercent, formatTokens } from '../../chat/telemetry';
import type { ContextMeterState } from '../../shared/uiTypes';
import s from './Telemetry.module.css';

const R = 7;
const C = 2 * Math.PI * R;

/** Small ring: used share of the context window, with the cached share as a lighter arc. */
export function ContextRing({ meter, size = 18 }: { meter: ContextMeterState; size?: number }) {
  const f = meter.limit > 0 ? Math.min(1, meter.used / meter.limit) : 0;
  const c = meter.limit > 0 ? Math.min(f, meter.cached / meter.limit) : 0;
  // Keep a 2px stroke at any diameter (viewBox is 18 units).
  const sw = 36 / size;
  return (
    <svg className={s.ring} data-level={contextLevel(f)} width={size} height={size} viewBox="0 0 18 18" aria-hidden="true">
      <circle data-static-dim className={s.ringTrack} cx="9" cy="9" r={R} strokeWidth={sw} />
      <circle className={s.ringUsed} cx="9" cy="9" r={R} strokeWidth={sw} strokeDasharray={`${f * C} ${C}`} />
      <circle data-static-dim className={s.ringCached} cx="9" cy="9" r={R} strokeWidth={sw} strokeDasharray={`${c * C} ${C}`} />
    </svg>
  );
}

/** Horizontal meter with a text readout; the warn state adds a word, never colour alone. */
export function ContextMeter({ meter }: { meter: ContextMeterState }) {
  const f = meter.limit > 0 ? Math.min(1, meter.used / meter.limit) : 0;
  const level = contextLevel(f);
  const cachedPct = meter.limit > 0 ? Math.min(f, meter.cached / meter.limit) * 100 : 0;
  return (
    <div className={s.meter} data-level={level}>
      <div className={s.meterHead}>
        <span>Context</span>
        <span className={s.mono}>
          {meter.limit > 0 ? `${formatPercent(f)} · ${formatTokens(meter.used)} / ${formatTokens(meter.limit)}` : 'No reply yet'}
        </span>
      </div>
      <div
        className={s.bar} role="meter" aria-label="Context used" aria-valuemin={0} aria-valuemax={meter.limit || 1}
        aria-valuenow={Math.min(meter.used, meter.limit || 1)} aria-valuetext={`${formatPercent(f)} of context used`}
      >
        <span className={s.barUsed} style={{ width: `${f * 100}%` }} />
        <span data-static-dim className={s.barCached} style={{ width: `${cachedPct}%` }} />
      </div>
      {meter.cached > 0 && <div className={s.meterNote}>{formatTokens(meter.cached)} tokens cached</div>}
      {level !== 'ok' && (
        <div className={s.meterWarn} role="status">{level === 'danger' ? 'Context almost full. Compact or start a new thread.' : 'Context filling up.'}</div>
      )}
    </div>
  );
}
