import { formatMib, formatTokens, formatTps } from '../../chat/telemetry';
import { Icon } from '../../design/icons/Icon';
import { useTauriEvent } from '../../hooks/useTauriEvent';
import type { SpillEvent } from '../../shared/bindings';
import { ContextMeter } from './ContextRing';
import { LoadedRow } from './RuntimeChip';
import { addSpill, useTelemetry, useTelemetryPolling } from './telemetryStore';
import { useRuntimeInfo } from './useRuntimeInfo';
import s from './Telemetry.module.css';

/** GPU_SPILL events (and the last spill `gpu_status` reports): tier, model and detail, as text. */
export function SpillRows() {
  const spills = useTelemetry(t => t.spills);
  if (spills.length === 0) return null;
  return (
    <ul className={s.spills} aria-label="GPU spill events">
      {spills.map(e => (
        <li key={`${e.at}-${e.model}-${e.tier}`} className={s.row} data-testid="spill-row">
          <Icon name="alert" size={13} />
          <span>GPU spill, tier {e.tier} · <span className={s.mono}>{e.model}</span>{e.detail ? ` · ${e.detail}` : ''}</span>
        </li>
      ))}
    </ul>
  );
}

const Stat = ({ k, v }: { k: string; v: string }) => (
  <div className={s.stat}><dt>{k}</dt><dd className={s.mono}>{v}</dd></div>
);

/** Inspector Session pane. `visible` gates the 2 s poll (Activity keeps hidden panes mounted). */
export function SessionPane({ visible }: { visible: boolean }) {
  useTelemetryPolling(visible);
  useTauriEvent<SpillEvent>('GPU_SPILL', e => addSpill(e.payload));
  const info = useRuntimeInfo();
  const gpu = useTelemetry(t => t.gpu);
  const unavailable = useTelemetry(t => t.unavailable);
  const u = info.usage;
  if (!info.model) {
    return <div className={s.pane}><p className={s.empty}>No model selected. Pick one in the composer to see runtime stats.</p></div>;
  }
  return (
    <div className={s.pane} data-testid="session-pane">
      <h3 className={s.paneTitle}><span className={s.mono}>{info.model}</span></h3>
      <ContextMeter meter={info.meter} />
      <LoadedRow info={info} />
      {unavailable && <div className={s.row} role="status"><Icon name="alert" size={13} /><span>Could not reach Ollama. Stats may be out of date.</span></div>}
      <dl className={s.stats}>
        <Stat k="Speed" v={formatTps(info.tps)} />
        <Stat k="Prompt tokens" v={u ? formatTokens(u.promptEvalCount) : '—'} />
        <Stat k="Cached tokens" v={u ? formatTokens(u.promptEvalCachedCount ?? 0) : '—'} />
        <Stat k="Generated tokens" v={u ? formatTokens(u.evalCount) : '—'} />
        <Stat k="Total time" v={u ? `${(u.totalDurationNs / 1e9).toFixed(1)} s` : '—'} />
        <Stat k="Context window" v={`${formatTokens(info.limit)} tokens`} />
        <Stat k="GPU memory" v={gpu && gpu.budgetMib > 0 ? `${formatMib(gpu.usedMib)} / ${formatMib(gpu.budgetMib)}` : 'Unavailable'} />
        {gpu?.ep && <Stat k="Execution provider" v={gpu.ep} />}
      </dl>
      <SpillRows />
    </div>
  );
}
