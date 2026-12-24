import type { CatalogModel, CatalogProvider } from '../shared/bindings';
import type { CloudProvider } from '../store/slices/cloud';

/**
 * Documented provider context windows for the built-in presets. Used only when the provider
 * itself does not carry `contextByModel` metadata; unknown/custom endpoints stay `null`
 * (no fabricated limit) instead of guessing.
 */
const KNOWN_MAX_CONTEXT: Record<string, Record<string, number>> = {
  'api.openai.com': {
    'gpt-4o': 128_000,
    'gpt-4o-mini': 128_000,
  },
  'api.anthropic.com': {
    'claude-sonnet-4-5': 200_000,
    'claude-haiku-4-5': 200_000,
  },
  'api.groq.com': {
    'openai/gpt-oss-20b': 131_072,
    'openai/gpt-oss-120b': 131_072,
    'openai/gpt-oss-safeguard-20b': 131_072,
    'qwen/qwen3.8-27b': 131_072,
  },
  'openrouter.ai': {
    'openai/gpt-4o-mini': 128_000,
    'openai/gpt-4o': 128_000,
    'anthropic/claude-sonnet-4-5': 200_000,
  },
};

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** Provider's documented max context for `model`, or null when unavailable. */
export function providerMaxContextFor(
  provider: Pick<CloudProvider, 'baseUrl' | 'contextByModel'>,
  model: string,
): number | null {
  const id = model.trim();
  if (!id) return null;
  const own = provider.contextByModel?.[id];
  if (typeof own === 'number' && Number.isFinite(own) && own > 0) return Math.floor(own);
  const known = KNOWN_MAX_CONTEXT[hostOf(provider.baseUrl)]?.[id];
  return typeof known === 'number' && known > 0 ? known : null;
}

/** Build the persisted `contextByModel` map from normalized catalog models. */
export function contextByModelFromCatalog(provider: Pick<CatalogProvider, 'models'>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const model of provider.models as readonly CatalogModel[]) {
    const id = model.providerModelId;
    const max = model.contextMax;
    if (id && typeof max === 'number' && Number.isFinite(max) && max > 0) out[id] = Math.floor(max);
  }
  return out;
}

export function isLoopbackUrl(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost');
  } catch {
    return false;
  }
}
