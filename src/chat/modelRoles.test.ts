import { describe, expect, it } from 'vitest';
import { createAppStore } from '../store/createAppStore';
import { canAttachImages, canUseAgentTools, isRoleAlias } from './modelRoles';

const models = (names: string[]) =>
  names.map(name => ({ name, modifiedAt: '', sizeBytes: 1, details: { families: [] } }));

describe('model role helpers', () => {
  it('aliases match exact and tagged names only', () => {
    expect(isRoleAlias('slate-router', 'slate-router')).toBe(true);
    expect(isRoleAlias('slate-router:latest', 'slate-router')).toBe(true);
    expect(isRoleAlias('slate-routerx', 'slate-router')).toBe(false);
  });

  it('auto allows agent runs when slate-unified or a tools-capable helper is installed', () => {
    const store = createAppStore();
    store.getState().setModels(models(['slate-unified', 'slate-router']));
    store.getState().setCapabilities({
      name: 'slate-unified', capabilities: ['completion', 'tools', 'vision', 'thinking'], thinkingValues: [false, true], thinkingDefault: false,
      maxContextLength: 262144, fitContext: 16384, parameterSize: '4B', quantizationLevel: 'Q4_K_M',
    });
    expect(canUseAgentTools(store.getState(), 'slate-unified')).toBe(true);
    expect(canAttachImages(store.getState(), 'slate-unified')).toBe(true);

    const plain = createAppStore();
    plain.getState().setModels(models(['slate-chat']));
    plain.getState().setCapabilities({
      name: 'slate-chat', capabilities: ['completion'], thinkingValues: [], thinkingDefault: null,
      maxContextLength: 8192, fitContext: null, parameterSize: null, quantizationLevel: null,
    });
    expect(canUseAgentTools(plain.getState(), 'slate-chat')).toBe(false);

    plain.getState().setModels(models(['slate-chat', 'slate-unified']));
    expect(canUseAgentTools(plain.getState(), 'slate-chat')).toBe(false);
    plain.getState().setCapabilities({
      name: 'slate-unified', capabilities: ['completion', 'tools', 'vision'], thinkingValues: [], thinkingDefault: null,
      maxContextLength: 8192, fitContext: null, parameterSize: null, quantizationLevel: null,
    });
    expect(canUseAgentTools(plain.getState(), 'slate-chat')).toBe(true);
    expect(canAttachImages(plain.getState(), 'slate-chat')).toBe(true);
    const plain2 = createAppStore();
    plain2.getState().setModels(models(['qwen-chat', 'qwen-tools']));
    plain2.getState().setCapabilities({
      name: 'qwen-tools', capabilities: ['completion', 'tools'], thinkingValues: [], thinkingDefault: null,
      maxContextLength: 8192, fitContext: null, parameterSize: null, quantizationLevel: null,
    });
    expect(canUseAgentTools(plain2.getState(), 'qwen-chat')).toBe(true);
    expect(canUseAgentTools(plain2.getState(), 'qwen-tools')).toBe(true);
  });

  it('manual mode uses only assigned helper slots', () => {
    const store = createAppStore();
    store.getState().setModels(models(['slate-chat', 'slate-tool']));
    store.getState().updateSettings({ modelRoles: { mode: 'manual', chat: null, tool: 'slate-tool', router: null, vision: null, embeddings: null } });
    expect(canUseAgentTools(store.getState(), 'slate-chat')).toBe(true);
    store.getState().updateSettings({ modelRoles: { mode: 'manual', chat: null, tool: 'slate-chat', router: null, vision: null, embeddings: null } });
    expect(canUseAgentTools(store.getState(), 'slate-chat')).toBe(false);
    store.getState().updateSettings({ modelRoles: { mode: 'manual', chat: null, tool: null, router: null, vision: 'slate-vision', embeddings: null } });
    expect(canAttachImages(store.getState(), 'slate-chat')).toBe(true);
  });

  it('auto image attachment uses a vision-capable model or explicit/manual role', () => {
    const store = createAppStore();
    store.getState().setModels(models(['slate-chat', 'slate-vision']));
    store.getState().setCapabilities({
      name: 'slate-chat', capabilities: ['completion'], thinkingValues: [], thinkingDefault: null,
      maxContextLength: 8192, fitContext: null, parameterSize: null, quantizationLevel: null,
    });
    // A legacy alias name alone is not enough: the helper must advertise vision.
    expect(canAttachImages(store.getState(), 'slate-chat')).toBe(false);
    expect(canAttachImages(store.getState(), 'cloud:cp-p:model')).toBe(false);
    store.getState().setCapabilities({
      name: 'slate-vision', capabilities: ['completion', 'vision'], thinkingValues: [], thinkingDefault: null,
      maxContextLength: 8192, fitContext: null, parameterSize: null, quantizationLevel: null,
    });
    expect(canAttachImages(store.getState(), 'slate-chat')).toBe(true);
    store.getState().setModels(models(['slate-chat']));
    expect(canAttachImages(store.getState(), 'slate-chat')).toBe(false);
    // A single unified model with vision covers attachment in auto mode.
    const unified = createAppStore();
    unified.getState().setModels(models(['slate-chat', 'slate-unified']));
    unified.getState().setCapabilities({
      name: 'slate-unified', capabilities: ['completion', 'tools', 'vision'], thinkingValues: [], thinkingDefault: null,
      maxContextLength: 8192, fitContext: null, parameterSize: null, quantizationLevel: null,
    });
    expect(canAttachImages(unified.getState(), 'slate-chat')).toBe(true);
  });
});
