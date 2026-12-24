import type { ChatMessage, ContextCap, ContextSafety, GpuStatus, ModelCapabilities, RunningModel, TokenUsage } from '../shared/bindings';
import type { ContextMeterState } from '../shared/uiTypes';

/** Fallback when neither the daemon, the model nor settings report a context size. */
export const DEFAULT_CONTEXT = 32768;
/** Smallest `num_ctx` Slate sends; mirrors `request_builder::MIN_NUM_CTX`. */
export const MIN_CONTEXT = 2048;

/** Generation speed of one reply; `null` when the daemon reported no eval time (never `Infinity`). */
export function tokensPerSecond(u: Pick<TokenUsage, 'evalCount' | 'evalDurationNs'>): number | null {
  return u.evalDurationNs > 0 && u.evalCount >= 0 ? u.evalCount / (u.evalDurationNs / 1e9) : null;
}

/** `58.4 tok/s`, or an em dash when unknown. */
export const formatTps = (tps: number | null): string => (tps == null ? '—' : `${tps.toFixed(1)} tok/s`);

/**
 * Context meter numbers from the LAST call only (Review Focus #3): `promptEvalCount` already
 * contains the whole history, so summing it across an agent turn would double count.
 */
export function contextMeter(usage: TokenUsage | null | undefined, limit: number): ContextMeterState {
  const lim = Math.max(0, limit);
  const used = usage ? Math.max(0, usage.promptEvalCount + usage.evalCount) : 0;
  const cached = usage ? Math.min(Math.max(0, usage.promptEvalCachedCount ?? 0), used) : 0;
  return { used, cached, limit: lim };
}

/** Fraction of the window in use, clamped to [0, 1]. A history is reduced to its last usage. */
export function contextFraction(usage: TokenUsage | TokenUsage[] | null | undefined, limit: number): number {
  const last = Array.isArray(usage) ? usage[usage.length - 1] : usage;
  const m = contextMeter(last, limit);
  return m.limit > 0 ? Math.min(1, m.used / m.limit) : 0;
}

export type ContextLevel = 'ok' | 'warn' | 'danger';
/** >= 80% warns, >= 95% is danger. Always paired with text, never colour alone. */
export const contextLevel = (fraction: number): ContextLevel => (fraction >= 0.95 ? 'danger' : fraction >= 0.8 ? 'warn' : 'ok');

/** The latest assistant reply that carries usage (the last model call of the thread). */
export function latestUsage(messages: ChatMessage[]): { usage: TokenUsage; model: string | null } | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'assistant' && m.tokenUsage) return { usage: m.tokenUsage, model: m.model ?? null };
  }
  return null;
}

export interface ContextCapInput {
  requested?: number;
  modelMax?: number | null;
  providerMax?: number | null;
  fit?: number | null;
  reserveTokens?: number | null;
}

/**
 * Mirrors Rust `request_builder::resolve_context_cap`:
 * `effective = min(requested, model_max, provider_max, fit)` floored by the model minimum and
 * never above a real model/provider maximum. `reserved` drives tightness; `cappedBy` names the
 * most restrictive limit that lowered the requested ceiling.
 */
export function resolveContextCap(input: ContextCapInput): ContextCap {
  const requested = input.requested && input.requested > 0 ? Math.floor(input.requested) : DEFAULT_CONTEXT;
  const modelMax = input.modelMax && input.modelMax > 0 ? Math.floor(input.modelMax) : null;
  const providerMax = input.providerMax && input.providerMax > 0 ? Math.floor(input.providerMax) : null;
  const fit = input.fit && input.fit > 0 ? Math.floor(input.fit) : null;
  let effective = requested;
  let cappedBy: ContextCap['cappedBy'] = 'none';
  if (modelMax != null && modelMax < effective) {
    effective = modelMax;
    cappedBy = 'modelMax';
  }
  if (providerMax != null && providerMax < effective) {
    effective = providerMax;
    cappedBy = 'providerMax';
  }
  if (fit != null && fit < effective) {
    effective = fit;
    cappedBy = 'fitCap';
  }
  const hardMax = [modelMax, providerMax].filter((n): n is number => n != null).reduce<number | null>(
    (min, n) => (min == null ? n : Math.min(min, n)), null);
  const floor = hardMax != null ? Math.min(MIN_CONTEXT, hardMax) : MIN_CONTEXT;
  effective = Math.max(effective, floor);
  const reserved = Math.max(0, Math.floor(input.reserveTokens ?? 2048));
  const tight = effective <= reserved + MIN_CONTEXT || (cappedBy !== 'none' && effective <= Math.floor(requested / 4));
  return {
    requested,
    modelMax,
    providerMax,
    fit,
    reserved,
    effective,
    cappedBy,
    tight,
  };
}

/** Human-readable reason for a resolved cap, or null when nothing was reduced. */
export function contextCapWarning(cap: ContextCap): string | null {
  const capped = (why: string) => `Context capped at ${formatTokens(cap.effective)} tokens by ${why} (requested ${formatTokens(cap.requested)}).`;
  switch (cap.cappedBy) {
    case 'modelMax': return capped('the model maximum');
    case 'providerMax': return capped('the provider maximum');
    case 'fitCap': return capped('the VRAM fit estimate');
    case 'reserve': return capped('the reply reserve');
    case 'none':
      return cap.tight ? `Context is tight at ${formatTokens(cap.effective)} tokens (${formatTokens(cap.reserved)} reserved for the reply).` : null;
    default: return null;
  }
}

/** What the Settings row shows next to the select. */
export function contextCapSummary(cap: ContextCap): string {
  const base = `Effective ${formatTokens(cap.effective)} tokens`;
  const limits: string[] = [];
  if (cap.modelMax != null) limits.push(`model max ${formatTokens(cap.modelMax)}`);
  if (cap.providerMax != null) limits.push(`provider max ${formatTokens(cap.providerMax)}`);
  if (cap.fit != null) limits.push(`VRAM fit ${formatTokens(cap.fit)}`);
  return limits.length > 0 ? `${base} · ${limits.join(' · ')}` : base;
}

/** num_ctx in effect: what the daemon reports for the loaded model, else min(ceiling, max, fit). */
export function effectiveContext(opts: { running?: RunningModel | null; caps?: ModelCapabilities | null; ceiling?: number; providerMax?: number | null }): number {
  if (opts.running && opts.running.contextLength > 0) return opts.running.contextLength;
  return resolveContextCap({
    requested: opts.ceiling,
    modelMax: opts.caps?.maxContextLength,
    providerMax: opts.providerMax,
    fit: opts.caps?.fitContext,
  }).effective;
}

export const formatTokens = (n: number): string => Math.round(n).toLocaleString('en-US');
export const formatPercent = (f: number): string => `${Math.round(f * 100)}%`;
export const formatMib = (mib: number): string => (mib >= 1024 ? `${(mib / 1024).toFixed(1)} GB` : `${Math.round(mib)} MB`);
/** Device VRAM (binary MiB/GiB) — never use this for model weight sizes shown as decimal GB. */
export const formatVramBytes = (bytes: number): string => formatMib(bytes / (1024 * 1024));
/** Model weight/offload sizes (decimal GB, matching the Models screen). */
export const formatBytesGb = (b: number): string => `${(b / 1e9).toFixed(1)} GB`;

/** Fit/context risk tiers used by the composer chip, Session pane and Settings. */
export type ContextTier = 'safe' | 'tight' | 'spill_ram' | 'blocked_cpu_only';

export const contextTierLabel = (tier: ContextTier): string => {
  switch (tier) {
    case 'tight': return 'Context tight';
    case 'spill_ram': return 'GPU+RAM offload (allowed)';
    case 'blocked_cpu_only': return 'CPU-only blocked';
    default: return 'Safe';
  }
};

export interface ContextAssessmentInput extends ContextCapInput {
  safety?: Pick<ContextSafety, 'reserveTokens' | 'warnRatio'> | null;
  running?: RunningModel | null;
  gpu?: GpuStatus | null;
  cloud?: boolean;
  /** False for remote Ollama endpoints where the local GPU probe does not describe the host. */
  verifyGpu?: boolean;
  usage?: TokenUsage | null;
  warnRatio?: number | null;
}

export interface ContextAssessment {
  cap: ContextCap;
  tier: ContextTier;
  warnings: string[];
}

/** Whether a GPU sample reports usable memory (dedicated or shared). */
export function hasUsableGpu(gpu: Pick<GpuStatus, 'vramTotalBytes' | 'sharedMemoryBytes'> | null | undefined): boolean {
  return !!gpu && (gpu.vramTotalBytes > 0 || (gpu.sharedMemoryBytes ?? 0) > 0);
}

/**
 * Assess fit/context risk from real signals: resolved cap, `/api/ps` residency bytes and GPU
 * status. Policy: GPU-only execution, GPU+RAM offload allowed (slower), CPU-only prohibited.
 */
export function assessContext(input: ContextAssessmentInput): ContextAssessment {
  const cap = resolveContextCap({
    requested: input.requested,
    modelMax: input.modelMax,
    providerMax: input.providerMax,
    fit: input.fit,
    reserveTokens: input.reserveTokens ?? input.safety?.reserveTokens,
  });
  const warnings: string[] = [];
  const capWarn = contextCapWarning(cap);
  if (capWarn) warnings.push(capWarn);
  const warnRatio = input.warnRatio ?? input.safety?.warnRatio ?? 0.8;
  if (input.usage && cap.effective > 0) {
    const used = Math.max(0, input.usage.promptEvalCount + input.usage.evalCount);
    if (used / cap.effective >= warnRatio) {
      warnings.push(`Context usage is at ${formatPercent(Math.min(1, used / cap.effective))} of the effective window.`);
    }
  }
  const baseTier: ContextTier = cap.cappedBy !== 'none' || cap.tight ? 'tight' : 'safe';
  if (input.cloud) return { cap, tier: baseTier, warnings };
  let tier: ContextTier = baseTier;
  if (input.running) {
    const residency = residencyOf(input.running);
    if (residency === 'cpu_only') {
      tier = 'blocked_cpu_only';
      warnings.push('CPU-only inference is disabled (GPU-only policy). Free VRAM or lower the context length, then stop and retry.');
    } else if (residency === 'gpu_ram_offload') {
      tier = 'spill_ram';
      warnings.push(`GPU+RAM offload (slower) — ${formatBytesGb(offloadBytesOf(input.running))} model in system RAM; allowed by policy.`);
    }
  } else if (input.verifyGpu !== false && input.gpu && !hasUsableGpu(input.gpu)) {
    tier = 'blocked_cpu_only';
    warnings.push('No usable GPU was detected; local models are blocked (GPU-only policy).');
  }
  return { cap, tier, warnings };
}

export type Residency = 'full_gpu' | 'gpu_ram_offload' | 'cpu_only' | 'unknown';

/**
 * Factual residency from `/api/ps` size/size_vram bytes: full GPU, GPU+RAM partial offload,
 * CPU-only (blocked by policy), or unknown when the daemon reported no size.
 */
export function residencyOf(m: Pick<RunningModel, 'sizeBytes' | 'sizeVramBytes' | 'offloadBytes' | 'fitsVram' | 'fullyOnGpu'>): Residency {
  if (!(m.sizeBytes > 0)) return 'unknown';
  if (m.sizeVramBytes >= m.sizeBytes) return 'full_gpu';
  if (!(m.sizeVramBytes > 0)) return 'cpu_only';
  return 'gpu_ram_offload';
}

/** Bytes of a model backed by host RAM: `size - size_vram` floored at 0. */
export function offloadBytesOf(m: Pick<RunningModel, 'sizeBytes' | 'sizeVramBytes' | 'offloadBytes'>): number {
  return Math.max(0, m.offloadBytes || m.sizeBytes - m.sizeVramBytes);
}

/** Residency copy shared by the runtime chip, Session pane and Models screen. */
export function residencyLabel(m: RunningModel): string {
  switch (residencyOf(m)) {
    case 'full_gpu':
      return `Fully on GPU · ${formatBytesGb(m.sizeVramBytes)} model in VRAM`;
    case 'gpu_ram_offload':
      return `GPU+RAM offload (slower) · ${formatBytesGb(offloadBytesOf(m))} model in RAM, ${formatBytesGb(m.sizeVramBytes)} in VRAM`;
    case 'cpu_only':
      return 'Blocked · CPU-only inference is disabled (GPU-only policy)';
    default:
      return 'Loaded · residency unknown';
  }
}

/** Adapter name + vendor when the probe reported them. */
export function gpuAdapterLabel(gpu: Pick<GpuStatus, 'adapterName' | 'vendor'>): string {
  const name = gpu.adapterName.trim();
  const vendor = gpu.vendor && gpu.vendor !== 'unknown' ? gpu.vendor : '';
  if (name && vendor) return `${name} · ${vendor}`;
  return name || vendor || 'Unknown adapter';
}

/** Device VRAM used / total, or null when the probe reported no usable dedicated memory. */
export function gpuMemoryLabel(gpu: Pick<GpuStatus, 'vramTotalBytes' | 'vramUsedBytes'>): string | null {
  if (!(gpu.vramTotalBytes > 0)) return null;
  return `${formatVramBytes(gpu.vramUsedBytes)} / ${formatVramBytes(gpu.vramTotalBytes)}`;
}
