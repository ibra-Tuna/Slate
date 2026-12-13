import { describe, expect, it } from 'vitest';
import type { CloudProvider } from '../store/slices/cloud';
import { cloudTargetFor, toCloudTarget } from './cloudTarget';

const provider = (over: Partial<CloudProvider> = {}): CloudProvider => ({
  id: 'cp1', name: 'OpenAI', kind: 'openai', baseUrl: 'https://api.example/v1', models: ['m'], hasKey: true, hint: '1234', ...over,
});

describe('cloudTarget', () => {
  it('resolves only providers that have a stored key', () => {
    expect(cloudTargetFor([provider()], 'cloud:cp1:m')?.model).toBe('m');
    expect(cloudTargetFor([provider({ hasKey: false })], 'cloud:cp1:m')).toBeNull();
    expect(cloudTargetFor([provider()], 'llama3')).toBeNull();
    expect(cloudTargetFor([provider()], 'cloud:missing:m')).toBeNull();
  });

  it('builds the IPC payload without the key', () => {
    const target = cloudTargetFor([provider({ kind: 'anthropic' })], 'cloud:cp1:claude');
    expect(toCloudTarget(target!)).toEqual({
      providerId: 'cp1', kind: 'anthropic', baseUrl: 'https://api.example/v1', model: 'claude',
    });
  });
});
