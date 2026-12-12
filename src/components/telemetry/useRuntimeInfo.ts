import { useMemo } from 'react';
import { contextMeter, effectiveContext, latestUsage, tokensPerSecond } from '../../chat/telemetry';
import type { RunningModel, TokenUsage } from '../../shared/bindings';
import { activeConversationId, messagesOf } from '../../store/slices/chat';
import { activeModelOf } from '../../store/slices/models';
import { useAppStore } from '../../store/StoreProvider';
import { useTelemetry } from './telemetryStore';

export const sameModel = (a: string, b: string) => a === b || a.replace(/:latest$/, '') === b.replace(/:latest$/, '');

export interface RuntimeInfo {
  model: string | null;
  loaded: RunningModel | null;
  usage: TokenUsage | null;
  tps: number | null;
  limit: number;
  meter: ReturnType<typeof contextMeter>;
}

/** Everything the chip, popover and Session pane show, derived from the store and the poll. */
export function useRuntimeInfo(): RuntimeInfo {
  const messages = useAppStore(st => messagesOf(st, activeConversationId(st)));
  const selected = useAppStore(activeModelOf);
  const ceiling = useAppStore(st => st.settings.contextLength);
  const running = useTelemetry(t => t.running);
  const latest = useMemo(() => latestUsage(messages), [messages]);
  const model = latest?.model ?? selected;
  const caps = useAppStore(st => (model ? st.capabilities[model] : undefined));
  return useMemo(() => {
    const loaded = model ? running.find(r => sameModel(r.name, model)) ?? null : null;
    const usage = latest?.usage ?? null;
    const limit = effectiveContext({ running: loaded, caps, ceiling });
    return { model, loaded, usage, tps: usage ? tokensPerSecond(usage) : null, limit, meter: contextMeter(usage, limit) };
  }, [model, running, latest, caps, ceiling]);
}
