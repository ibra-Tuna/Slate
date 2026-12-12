import type { ChatMessage, ModelCapabilities, RunningModel, TokenUsage } from '../shared/bindings';
import type { ContextMeterState } from '../shared/uiTypes';

/** Fallback when neither the daemon, the model nor settings report a context size. */
export const DEFAULT_CONTEXT = 32768;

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

/** num_ctx in effect: what the daemon reports for the loaded model, else min(ceiling, model max, fit). */
export function effectiveContext(opts: { running?: RunningModel | null; caps?: ModelCapabilities | null; ceiling?: number }): number {
  if (opts.running && opts.running.contextLength > 0) return opts.running.contextLength;
  let n = opts.ceiling && opts.ceiling > 0 ? opts.ceiling : DEFAULT_CONTEXT;
  const max = opts.caps?.maxContextLength;
  if (max && max > 0) n = Math.min(n, max);
  const fit = opts.caps?.fitContext;
  if (fit && fit > 0) n = Math.min(n, fit);
  return n;
}

export const formatTokens = (n: number): string => Math.round(n).toLocaleString('en-US');
export const formatPercent = (f: number): string => `${Math.round(f * 100)}%`;
export const formatMib = (mib: number): string => (mib >= 1024 ? `${(mib / 1024).toFixed(1)} GB` : `${Math.round(mib)} MB`);
export const formatBytesGb = (b: number): string => `${(b / 1e9).toFixed(1)} GB`;
