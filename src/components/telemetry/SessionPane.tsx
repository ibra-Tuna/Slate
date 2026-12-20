import type { ReactNode } from 'react';
import { contextLevel, formatMib, formatPercent, formatTokens } from '../../chat/telemetry';
import { Icon } from '../../design/icons/Icon';
import { useTauriEvent } from '../../hooks/useTauriEvent';
import { SkeletonRows } from '../../primitives/Skeleton';
import { Odometer } from '../../primitives/Odometer';
import type { SpillEvent } from '../../shared/bindings';
import { ContextRing } from './ContextRing';
import { LoadedRow } from './RuntimeChip';
import { addSpill, useTelemetry, useTelemetryPolling } from './telemetryStore';
import { useRuntimeInfo } from './useRuntimeInfo';
import { SpillRows } from './SpillRows';
import s from './Telemetry.module.css';

const Stat = ({ k, v }: { k: string; v: ReactNode }) => (
  <div className={s.stat}><dt>{k}</dt><dd className={s.mono}>{v}</dd></div>
);

/** Inspector Session pane. `visible` gates the 2 s poll (Activity keeps hidden panes mounted). */
export function SessionPane({ visible }: { visible: boolean }) {
  useTelemetryPolling(visible);
  useTauriEvent<SpillEvent>('GPU_SPILL', e => addSpill(e.payload));
  const info = useRuntimeInfo();
  const gpu = useTelemetry(t => t.gpu);
  const unavailable = useTelemetry(t => t.unavailable);
  const loaded = useTelemetry(t => t.loaded);
  const u = info.usage;
  if (!info.model) {
    return <div className={s.pane}><p className={s.empty}>No model selected. Pick one in the composer to see runtime stats.</p></div>;
  }
  if (!loaded) {
    return (
      <div className={s.pane} role="status" aria-busy="true" aria-label="Loading session">
        <div className={s.skRing} aria-hidden="true" />
        <SkeletonRows count={6} rowHeight={36} />
      </div>
    );
  }
  const f = info.meter.limit > 0 ? Math.min(1, info.meter.used / info.meter.limit) : 0;
  const level = contextLevel(f);
  return (
    <div className={`${s.pane} ${s.reveal}`} data-testid="session-pane">
      <h3 className={s.paneTitle}><span className={s.mono}>{info.model}</span></h3>
      <div
        className={s.contextHero}
        role="meter" aria-label="Context used" aria-valuemin={0} aria-valuemax={info.meter.limit || 1}
        aria-valuenow={Math.min(info.meter.used, info.meter.limit || 1)}
        aria-valuetext={`${formatPercent(f)} of context used`}
      >
        <div className={`${s.ringWrap} mask-reveal`}>
          <ContextRing meter={info.meter} size={72} />
          <span className={s.ringLabel}>{info.meter.limit > 0 ? formatPercent(f) : '—'}</span>
        </div>
        <span className={s.ringCaption}>Context used</span>
        <span className={s.ringTokens}>
          {info.meter.limit > 0 ? `${formatTokens(info.meter.used)} / ${formatTokens(info.meter.limit)} tokens` : 'No reply yet'}
        </span>
        {info.meter.cached > 0 && <span className={s.ringNote}>{formatTokens(info.meter.cached)} tokens cached</span>}
        {level !== 'ok' && (
          <div className={s.meterWarn} role="status">{level === 'danger' ? 'Context almost full. Compact or start a new thread.' : 'Context filling up.'}</div>
        )}
      </div>
      <LoadedRow info={info} />
      {unavailable && <div className={s.row} role="status"><Icon name="alert" size={13} /><span>Could not reach Ollama. Stats may be out of date.</span></div>}
      <dl className={s.stats}>
        <Stat k="Speed" v={<>{info.tps != null ? <Odometer value={info.tps} format={{ maximumFractionDigits: 1 }} /> : '—'} tok/s</>} />
        <Stat k="Prompt tokens" v={u ? <Odometer value={u.promptEvalCount} /> : '—'} />
        <Stat k="Cached tokens" v={u ? <Odometer value={u.promptEvalCachedCount ?? 0} /> : '—'} />
        <Stat k="Generated tokens" v={u ? <Odometer value={u.evalCount} /> : '—'} />
        <Stat k="Total time" v={u ? <><Odometer value={u.totalDurationNs / 1e9} format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }} /> s</> : '—'} />
        <Stat k="Context window" v={`${formatTokens(info.limit)} tokens`} />
        <Stat k="GPU memory" v={gpu && gpu.budgetMib > 0 ? `${formatMib(gpu.usedMib)} / ${formatMib(gpu.budgetMib)}` : 'Unavailable'} />
        {gpu?.ep && <Stat k="Execution provider" v={gpu.ep} />}
      </dl>
      <SpillRows />
    </div>
  );
}
