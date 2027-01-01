import type { ReactNode } from 'react';
import { contextCapWarning, contextLevel, contextTierLabel, formatPercent, formatTokens, formatVramBytes, gpuAdapterLabel, gpuMemoryLabel } from '../../chat/telemetry';
import { Icon } from '../../design/icons/Icon';
import { useTauriEvent } from '../../hooks/useTauriEvent';
import { Odometer } from '../../primitives/Odometer';
import { activeConversationId } from '../../store/slices/chat';
import type { SpillEvent } from '../../shared/bindings';
import { useAppStore } from '../../store/StoreProvider';
import { ContextRing } from './ContextRing';
import { LoadedRow } from './RuntimeChip';
import { addSpill, useTelemetry, useTelemetryPolling } from './telemetryStore';
import { useRuntimeInfo } from './useRuntimeInfo';
import { SpillRows } from './SpillRows';
import s from './Telemetry.module.css';

const Stat = ({ k, v }: { k: string; v: ReactNode }) => (
  <div className={s.stat}><dt>{k}</dt><dd className={s.num}>{v}</dd></div>
);

const ROUTE_LABEL: Record<string, string> = { chat: 'Chat', tool: 'Tool', vision: 'Vision', codeEdit: 'Code edit' };

function gpuPolicyLabel(gpu: { gpuOnly: boolean; ramFallbackAllowed: boolean; cpuFallbackAllowed: boolean }): string {
  if (gpu.cpuFallbackAllowed) return 'CPU fallback allowed';
  if (gpu.gpuOnly) return gpu.ramFallbackAllowed ? 'GPU only · RAM offload allowed' : 'GPU only';
  return 'GPU preferred';
}

/** Inspector Session pane. `visible` gates the 2 s poll (Activity keeps hidden panes mounted). */
export function SessionPane({ visible }: { visible: boolean }) {
  useTelemetryPolling(visible);
  useTauriEvent<SpillEvent>('GPU_SPILL', e => addSpill(e.payload));
  const info = useRuntimeInfo();
  const route = useAppStore(st => st.routes[st.activeTabId ?? ''] ?? null);
  const gpu = useTelemetry(t => t.gpu);
  const unavailable = useTelemetry(t => t.unavailable);
  const loaded = useTelemetry(t => t.loaded);
  const conversationId = useAppStore(st => activeConversationId(st, st.activeTabId));
  const compaction = useAppStore(st => (conversationId ? st.compactions[conversationId] ?? null : null));
  const u = info.usage;
  if (!info.model) {
    return <div className={s.pane}><p className={s.empty}>No model selected. Pick one in the composer to see runtime stats.</p></div>;
  }
  if (!loaded) return null;
  const f = info.meter.limit > 0 ? Math.min(1, info.meter.used / info.meter.limit) : 0;
  const level = contextLevel(f);
  const capWarn = contextCapWarning(info.cap);
  return (
    <div className={`${s.pane} ${s.reveal}`} data-testid="session-pane">
      <h3 className={s.paneTitle}><span className={s.num}>{info.label ?? info.model}</span></h3>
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
      {capWarn && <div className={s.row} role="status"><Icon name="alert" size={13} /><span>{capWarn}</span></div>}
      {compaction && (
        <div className={s.row} role="status" data-testid="session-compaction">
          <Icon name="archive" size={13} />
          <span>
            Context compacted: {compaction.summarizedMessages} earlier {compaction.summarizedMessages === 1 ? 'message' : 'messages'} summarized for the model; full history is kept. Next reply refreshes the meter.
          </span>
        </div>
      )}
      <LoadedRow info={info} />
      {unavailable && <div className={s.row} role="status"><Icon name="alert" size={13} /><span>Could not reach Ollama. Stats may be out of date.</span></div>}
      <dl className={s.stats}>
        <Stat k="Speed" v={<>{info.tps != null ? <Odometer value={info.tps} format={{ maximumFractionDigits: 1 }} /> : '—'} tok/s</>} />
        <Stat k="Prompt tokens" v={u ? <Odometer value={u.promptEvalCount} /> : '—'} />
        <Stat k="Cached tokens" v={u ? <Odometer value={u.promptEvalCachedCount ?? 0} /> : '—'} />
        <Stat k="Generated tokens" v={u ? <Odometer value={u.evalCount} /> : '—'} />
        <Stat k="Total time" v={u ? <><Odometer value={u.totalDurationNs / 1e9} format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }} /> s</> : '—'} />
        <Stat k="Context window" v={`${formatTokens(info.limit)} tokens`} />
        <Stat k="Context tier" v={contextTierLabel(info.tier)} />
        <Stat k="GPU memory" v={gpu ? gpuMemoryLabel(gpu) ?? 'Unavailable' : 'Unavailable'} />
        {gpu && gpu.adapterName && <Stat k="GPU adapter" v={gpuAdapterLabel(gpu)} />}
        {gpu && gpu.source && gpu.source !== 'unavailable' && <Stat k="GPU probe" v={gpu.source} />}
        {gpu?.sharedMemoryBytes != null && gpu.sharedMemoryBytes > 0 && <Stat k="Shared memory" v={formatVramBytes(gpu.sharedMemoryBytes)} />}
        {gpu && <Stat k="GPU policy" v={gpuPolicyLabel(gpu)} />}
        {gpu?.ep && <Stat k="Execution provider" v={gpu.ep} />}
        {route && (
          <>
            <Stat k="Route" v={`${ROUTE_LABEL[route.route] ?? route.route} · ${route.source}`} />
            <Stat k="Executor" v={`${route.executor} · ${route.mode}`} />
            <Stat k="Tools" v={route.toolMode === 'disabled' ? 'Off' : `${route.toolMode}${route.toolModel ? ` (${route.toolModel})` : ''}`} />
            {route.routerModel && <Stat k="Router model" v={route.routerModel} />}
            <Stat k="Thinking" v={route.thinking} />
          </>
        )}
      </dl>
      <SpillRows />
    </div>
  );
}
