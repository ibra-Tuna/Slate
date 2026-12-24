import type { RouteInfo } from '../../shared/bindings';
import type { StreamState } from '../../shared/uiTypes';
import type { AppState, SliceCreator } from '../types';

/** Per-tab stream state (§5.8). One run per tab; background tabs keep streaming. */
export interface StreamSlice {
  streams: Record<string, StreamState>;
  /** Last agent routing decision per tab (ephemeral telemetry, never persisted). */
  routes: Record<string, RouteInfo | null>;
  setStream: (tabId: string, patch: Partial<StreamState>) => void;
  resetStream: (tabId: string) => void;
  setRoute: (tabId: string, route: RouteInfo | null) => void;
}

export const IDLE_STREAM: StreamState = Object.freeze({
  status: 'idle', tabId: null, conversationId: null, runId: null, messageId: null,
  chunkCount: 0, startedAt: null, firstTokenAt: null, lastChunkAt: null, error: null,
}) as StreamState;

export const streamOf = (st: AppState, tabId: string | null | undefined): StreamState =>
  (tabId && st.streams[tabId]) || IDLE_STREAM;

export const isBusy = (s: StreamState) => s.status === 'streaming' || s.status === 'stopping';

export const createStreamSlice: SliceCreator<StreamSlice> = set => ({
  streams: {},
  routes: {},
  setStream: (tabId, patch) => set(s => ({ streams: { ...s.streams, [tabId]: { ...(s.streams[tabId] ?? IDLE_STREAM), tabId, ...patch } } })),
  resetStream: tabId => set(s => ({ streams: { ...s.streams, [tabId]: { ...IDLE_STREAM, tabId } } })),
  setRoute: (tabId, route) => set(s => ({ routes: { ...s.routes, [tabId]: route } })),
});
