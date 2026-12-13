import { Icon } from '../../design/icons/Icon';
import { useTelemetry } from './telemetryStore';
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
