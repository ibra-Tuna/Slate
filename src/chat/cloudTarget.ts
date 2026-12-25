import type { CloudTarget } from '../shared/bindings';
import { parseCloudModel, type CloudProvider } from '../store/slices/cloud';
import { isLoopbackUrl, providerMaxContextFor } from './providerContext';

export interface CloudTargetInfo {
  provider: CloudProvider;
  model: string;
}

/** A provider is ready with a key, or without one when its server is on this machine (CODE-88). */
export function providerReady(p: Pick<CloudProvider, 'hasKey' | 'baseUrl'>): boolean {
  return p.hasKey || isLoopbackUrl(p.baseUrl);
}

/**
 * Resolves a `cloud:<provider>:<model>` id against the configured providers. Returns null when
 * the provider is unknown or has no key, so the caller can show one actionable error.
 */
export function cloudTargetFor(providers: readonly CloudProvider[], id: string | null): CloudTargetInfo | null {
  const parsed = parseCloudModel(id);
  if (!parsed) return null;
  const provider = providers.find(p => p.id === parsed.providerId);
  if (!provider || !providerReady(provider)) return null;
  return { provider, model: parsed.model };
}

/** IPC payload for `stream_chat`: the model id stays `cloud:<provider>:<model>`. */
export function toCloudTarget(target: CloudTargetInfo): CloudTarget {
  return {
    providerId: target.provider.id,
    kind: target.provider.kind,
    baseUrl: target.provider.baseUrl,
    model: target.model,
    providerMaxContext: providerMaxContextFor(target.provider, target.model),
  };
}
