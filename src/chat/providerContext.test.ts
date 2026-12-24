import { describe, expect, it } from 'vitest';
import type { CatalogModel, CatalogProvider } from '../shared/bindings';
import { contextByModelFromCatalog, providerMaxContextFor } from './providerContext';

const model = (id: string, contextMax: number | null | undefined): CatalogModel => ({
  id: `cloud:cp:${id}`, providerModelId: id, displayName: id, providerId: 'cp',
  contextMax, maxInputTokens: contextMax ?? null, maxOutputTokens: null,
  capabilities: { completion: true, tools: false, vision: false, thinking: false, embeddings: false },
  thinkingValues: [], thinkingDefault: null, fitContext: null, residency: null, metadataError: null,
});

describe('providerContext', () => {
  it('maps catalog context limits into the persisted provider map', () => {
    const catalog = {
      models: [model('known', 131072), model('unknown', null), model('zero', 0)],
    } as Pick<CatalogProvider, 'models'>;
    expect(contextByModelFromCatalog(catalog)).toEqual({ known: 131072 });
  });

  it('prefers catalog metadata and falls back to documented preset limits', () => {
    expect(providerMaxContextFor({ baseUrl: 'https://api.groq.com/openai/v1' }, 'openai/gpt-oss-safeguard-20b')).toBe(131072);
    expect(providerMaxContextFor({ baseUrl: 'https://api.groq.com/openai/v1', contextByModel: { 'openai/gpt-oss-safeguard-20b': 65536 } }, 'openai/gpt-oss-safeguard-20b')).toBe(65536);
    expect(providerMaxContextFor({ baseUrl: 'http://localhost:8000/v1' }, 'custom-model')).toBeNull();
  });
});
