import { useMemo } from 'react';
import { assessContext, contextMeter, effectiveContext, latestUsage, tokensPerSecond, type ContextAssessment } from '../../chat/telemetry';
import { providerMaxContextFor, isLoopbackUrl } from '../../chat/providerContext';
import type { RunningModel, TokenUsage } from '../../shared/bindings';
import { activeConversationId, messagesOf } from '../../store/slices/chat';
import { activeModelOf } from '../../store/slices/models';
import { modelLabel, parseCloudModel } from '../../store/slices/cloud';
import { useAppStore } from '../../store/StoreProvider';
import { useTelemetry } from './telemetryStore';

export const sameModel = (a: string, b: string) => a === b || a.replace(/:latest$/, '') === b.replace(/:latest$/, '');

export interface RuntimeInfo {
  model: string | null;
  /** Display name for `model` (a cloud id is stored, not shown). */
  label: string | null;
  loaded: RunningModel | null;
  usage: TokenUsage | null;
  tps: number | null;
  limit: number;
  meter: ReturnType<typeof contextMeter>;
  /** Resolved requested/model/provider/fit cap plus risk tier and warnings. */
  cap: ContextAssessment['cap'];
  tier: ContextAssessment['tier'];
  warnings: string[];
}

/** Everything the chip, popover and Session pane show, derived from the store and the poll. */
export function useRuntimeInfo(): RuntimeInfo {
  const messages = useAppStore(st => messagesOf(st, activeConversationId(st)));
  const selected = useAppStore(activeModelOf);
  const ceiling = useAppStore(st => st.settings.contextLength);
  const safety = useAppStore(st => st.settings.contextSafety);
  const baseUrl = useAppStore(st => st.settings.ollamaBaseUrl);
  const providers = useAppStore(st => st.cloud.providers);
  const running = useTelemetry(t => t.running);
  const gpu = useTelemetry(t => t.gpu);
  const latest = useMemo(() => latestUsage(messages), [messages]);
  // The composer selection wins immediately; the last reply's model is only a fallback when
  // no model is selected yet (e.g. history restored before the model list loads).
  const model = selected ?? latest?.model ?? null;
  const label = useAppStore(st => (model ? modelLabel(st, model) : null));
  const caps = useAppStore(st => (model ? st.capabilities[model] : undefined));
  return useMemo(() => {
    const loaded = model ? running.find(r => sameModel(r.name, model)) ?? null : null;
    const usage = latest?.usage ?? null;
    const cloudModel = parseCloudModel(model);
    const provider = cloudModel ? providers.find(p => p.id === cloudModel.providerId) : undefined;
    const providerMax = cloudModel && provider ? providerMaxContextFor(provider, cloudModel.model) : null;
    const assessment = assessContext({
      requested: ceiling,
      modelMax: caps?.maxContextLength,
      providerMax,
      fit: caps?.fitContext,
      safety,
      running: loaded,
      gpu,
      cloud: !!cloudModel,
      verifyGpu: !cloudModel && isLoopbackUrl(baseUrl),
      usage,
    });
    const limit = effectiveContext({ running: loaded, caps, ceiling, providerMax });
    return {
      model, label, loaded, usage,
      tps: usage ? tokensPerSecond(usage) : null,
      limit,
      meter: contextMeter(usage, limit),
      cap: assessment.cap,
      tier: assessment.tier,
      warnings: assessment.warnings,
    };
  }, [model, label, running, latest, caps, ceiling, safety, providers, gpu, baseUrl]);
}
