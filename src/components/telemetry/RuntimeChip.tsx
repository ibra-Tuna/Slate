import { useState } from 'react';
import { runCompaction } from '../../chat/compactionCore';
import { contextLevel, contextTierLabel, formatPercent, formatTps, gpuAdapterLabel, gpuMemoryLabel, residencyLabel, residencyOf } from '../../chat/telemetry';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { Button } from '../../primitives/Button';
import { Popover } from '../../primitives/Popover';
import { parseCloudModel } from '../../store/slices/cloud';
import { isBusy, streamOf } from '../../store/slices/stream';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { ContextMeter, ContextRing } from './ContextRing';
import { SpillRows } from './SpillRows';
import { useTelemetry, useTelemetryPolling } from './telemetryStore';
import { useRuntimeInfo } from './useRuntimeInfo';
import s from './Telemetry.module.css';

/** Composer-bar chip: model, context ring and %, opening the runtime popover (polls only while open). */
export function RuntimeChip({ compact }: { compact?: boolean } = {}) {
  const [open, setOpen] = useState(false);
  const store = useAppStoreApi();
  const tabId = useAppStore(st => st.activeTabId);
  const compacting = useAppStore(st => !!(tabId && st.compactionRuns[tabId]?.status === 'running'));
  const busy = useAppStore(st => isBusy(streamOf(st, st.activeTabId)));
  useTelemetryPolling(open);
  const info = useRuntimeInfo();
  const f = info.meter.limit > 0 ? info.meter.used / info.meter.limit : 0;
  const label = info.label ?? info.model ?? 'No model';
  const risk = info.tier !== 'safe' ? contextTierLabel(info.tier) : null;
  const canCompact = f >= 0.8 && !!info.model && !parseCloudModel(info.model);
  return (
    <Popover
      open={open} onOpenChange={setOpen} label="Runtime" side="top" align="end" className={s.pop}
      trigger={
        <button
          type="button" className={s.chip} data-level={contextLevel(f)} data-tier={info.tier} data-testid="runtime-chip" aria-haspopup="dialog" aria-expanded={open}
          aria-label={`Runtime: ${label}${info.usage ? `, ${formatPercent(f)} context used` : ''}${risk ? `, ${risk}` : ''}`}
          title={risk ?? undefined}
        >
          <ContextRing meter={info.meter} />
          {!compact && <span className={s.chipModel}>{label}</span>}
          {info.usage && <span className={s.chipMeta}>{formatPercent(f)} ctx</span>}
          {risk && <Icon name="alert" size={12} className={s.chipWarn} />}
        </button>
      }
    >
      <div className={s.popBody}>
        <div className={s.popTitle}>
          <span className={s.mono}>{label}</span>
          <span className={s.mono}>{formatTps(info.tps)}</span>
        </div>
        <ContextMeter meter={info.meter} />
        {canCompact && (
          <div className={s.row}>
            <Button
              size="sm" variant="ghost" icon="archive"
              disabled={busy || compacting}
              title={busy ? 'Stop the active reply before compacting' : 'Summarize older messages for the model; full history is kept'}
              onClick={() => tabId && void runCompaction(store, tabId, 'manual')}
            >
              {compacting ? 'Compacting…' : 'Compact context'}
            </Button>
          </div>
        )}
        {info.warnings.length > 0 && (
          <div className={s.warnList} data-tier={info.tier} role="status">
            {info.warnings.map(w => (
              <div key={w} className={s.row}>
                <Icon name="alert" size={13} />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}
        <LoadedRow info={info} />
        <GpuDeviceRow />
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
  const residency = residencyOf(m);
  if (residency === 'full_gpu') {
    return (
      <div className={s.row}>
        <AnimatedIcon name="status-done" size={13} className="si-tone-ok" play={1} />
        <span>{residencyLabel(m)}</span>
      </div>
    );
  }
  if (residency === 'gpu_ram_offload') {
    return (
      <div className={s.row}>
        <Icon name="alert" size={13} />
        <span role="status">{residencyLabel(m)}</span>
      </div>
    );
  }
  if (residency === 'cpu_only') {
    return (
      <div className={s.row}>
        <Icon name="alert" size={13} />
        <span role="status">{residencyLabel(m)}</span>
      </div>
    );
  }
  return <div className={s.row}><Icon name="cpu" size={13} /><span>{residencyLabel(m)}</span></div>;
}

/** Device adapter memory summary (distinct from a model's own VRAM bytes). */
export function GpuDeviceRow() {
  const gpu = useTelemetry(t => t.gpu);
  if (!gpu) return null;
  const memory = gpuMemoryLabel(gpu);
  if (!memory) {
    return (
      <div className={s.row}>
        <Icon name="cpu" size={13} />
        <span>Device VRAM unavailable{gpu.source && gpu.source !== 'unavailable' ? ` (${gpu.source})` : ''}</span>
      </div>
    );
  }
  return (
    <div className={s.row}>
      <Icon name="cpu" size={13} />
      <span>Device VRAM {memory} · {gpuAdapterLabel(gpu)} ({gpu.source})</span>
    </div>
  );
}
