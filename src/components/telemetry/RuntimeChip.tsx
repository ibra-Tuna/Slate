import { useState } from 'react';
import { contextLevel, formatBytesGb, formatPercent, formatTps } from '../../chat/telemetry';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { Popover } from '../../primitives/Popover';
import { parseCloudModel } from '../../store/slices/cloud';
import { ContextMeter, ContextRing } from './ContextRing';
import { SpillRows } from './SpillRows';
import { useTelemetryPolling } from './telemetryStore';
import { useRuntimeInfo } from './useRuntimeInfo';
import s from './Telemetry.module.css';

/** Composer-bar chip: model, context ring and %, opening the runtime popover (polls only while open). */
export function RuntimeChip({ compact }: { compact?: boolean } = {}) {
  const [open, setOpen] = useState(false);
  useTelemetryPolling(open);
  const info = useRuntimeInfo();
  const f = info.meter.limit > 0 ? info.meter.used / info.meter.limit : 0;
  const label = info.label ?? info.model ?? 'No model';
  return (
    <Popover
      open={open} onOpenChange={setOpen} label="Runtime" side="top" align="end" className={s.pop}
      trigger={
        <button
          type="button" className={s.chip} data-level={contextLevel(f)} data-testid="runtime-chip" aria-haspopup="dialog" aria-expanded={open}
          aria-label={`Runtime: ${label}${info.usage ? `, ${formatPercent(f)} context used` : ''}`}
        >
          <ContextRing meter={info.meter} />
          {!compact && <span className={s.chipModel}>{label}</span>}
          {info.usage && <span className={s.chipMeta}>{formatPercent(f)} ctx</span>}
        </button>
      }
    >
      <div className={s.popBody}>
        <div className={s.popTitle}>
          <span className={s.mono}>{label}</span>
          <span className={s.mono}>{formatTps(info.tps)}</span>
        </div>
        <ContextMeter meter={info.meter} />
        <LoadedRow info={info} />
        <SpillRows />
      </div>
    </Popover>
  );
}

export function LoadedRow({ info }: { info: ReturnType<typeof useRuntimeInfo> }) {
  const m = info.loaded;
  if (!info.model) return null;
  if (parseCloudModel(info.model)) {
    return <div className={s.row}><Icon name="cloud" size={13} /><span>{info.label} runs on the provider&rsquo;s servers</span></div>;
  }
  if (!m) return <div className={s.row}><Icon name="cpu" size={13} /><span>Not loaded in memory</span></div>;
  return (
    <div className={s.row}>
      {m.fullyOnGpu
        ? <><AnimatedIcon name="status-done" size={13} className="si-tone-ok" play={1} /><span>On GPU · {formatBytesGb(m.sizeVramBytes)} VRAM</span></>
        : <><Icon name="alert" size={13} /><span role="status">Partly on CPU · {formatBytesGb(m.sizeVramBytes)} of {formatBytesGb(m.sizeBytes)} on GPU. Replies will be slower.</span></>}
    </div>
  );
}
