import { describe, expect, it } from 'vitest';
import { commands, type AppSettings } from '../shared/bindings';
import { defaultSettings } from '../store/defaults';
import { mockHandlers } from './mockBackend';

const snake = (s: string) => s.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);

/**
 * CODE-93: commands the stand-in intentionally leaves out. Keep this list written and short;
 * each entry is a real gap in `vite --mode mock` only, never a reason to weaken a UI test.
 */
const EXCEPTIONS = new Set([
  'add_attachment',          // file dialog upload is covered by composer tests with a mocked backend
  'relocate_workspace_tab',  // repairing a relocated folder is tested through FilesPane's mock
  'diagnostics_bundle',      // report zip is produced by the Rust core
  'grep_search',             // sandbox search needs real workspace files
  'default_model_root',      // host model-folder lookup
  'spawn_terminal',          // real PTY
  'write_terminal',          // real PTY
  'resize_terminal',         // real PTY
  'kill_terminal',           // real PTY
  'start_voice_session',     // contract alias of voice_start
  'stop_voice_session',      // contract alias of voice_stop
  'voice_interrupt',         // contract alias of voice_cancel
]);

const settingsWith = (patch: Partial<AppSettings>): AppSettings => ({ ...defaultSettings(), ...patch });
const kindOf = (fn: () => unknown): string | null => {
  try { fn(); return null; } catch (e) { return e && typeof e === 'object' && 'kind' in e ? String((e as { kind: unknown }).kind) : 'unknown'; }
};

describe('mock backend parity (CODE-93)', () => {
  it('implements every binding command except the written exceptions', () => {
    const bindingNames = Object.keys(commands).map(snake);
    const implemented = new Set(Object.keys(mockHandlers).filter(k => !k.startsWith('plugin:')));
    const missing = bindingNames.filter(n => !implemented.has(n) && !EXCEPTIONS.has(n));
    expect(missing).toEqual([]);
    for (const name of EXCEPTIONS) expect(bindingNames).toContain(name);
    expect([...EXCEPTIONS].filter(name => implemented.has(name))).toEqual([]);
  });

  it('update_settings refuses a remote address without allowRemoteOllama', () => {
    expect(kindOf(() => mockHandlers.update_settings!({ settings: settingsWith({ ollamaBaseUrl: 'http://192.168.1.20:11434', allowRemoteOllama: false }) }))).toBe('PermissionDenied');
    expect(mockHandlers.update_settings!({ settings: settingsWith({ ollamaBaseUrl: 'http://192.168.1.20:11434', allowRemoteOllama: true }) })).toBeNull();
  });

  it('update_settings refuses URLs with a query and non-whole tool steps', () => {
    expect(kindOf(() => mockHandlers.update_settings!({ settings: settingsWith({ ollamaBaseUrl: 'http://localhost:11434/?x=1' }) }))).toBe('Config');
    expect(kindOf(() => mockHandlers.update_settings!({ settings: settingsWith({ maxToolSteps: 1.5 }) }))).toBe('Config');
    expect(kindOf(() => mockHandlers.update_settings!({ settings: settingsWith({ maxToolSteps: 201 }) }))).toBe('Config');
    expect(kindOf(() => mockHandlers.update_settings!({ settings: settingsWith({ maxToolSteps: 0 }) }))).toBe('Config');
  });

  it('provider_catalog reads hasKey from stored secrets and discovery names the missing key', () => {
    const input = { id: 'code93-test', name: 'Test', kind: 'openai' as const, baseUrl: 'https://api.example.test/v1', models: ['m1'], discover: true };
    const before = mockHandlers.provider_catalog!({ providers: [input] }) as { providers: Array<{ id: string; hasKey: boolean; enabled: boolean; error: string | null }>; diagnostics: unknown[] };
    const missing = before.providers.find(p => p.id === 'code93-test')!;
    expect(missing.hasKey).toBe(false);
    expect(missing.enabled).toBe(false);
    expect(missing.error).toMatch(/no API key/i);
    mockHandlers.secret_set!({ provider: 'code93-test', secret: 'sk-test' });
    const after = mockHandlers.provider_catalog!({ providers: [input] }) as { providers: Array<{ id: string; hasKey: boolean; enabled: boolean; error: string | null }> };
    const stored = after.providers.find(p => p.id === 'code93-test')!;
    expect(stored.hasKey).toBe(true);
    expect(stored.enabled).toBe(true);
    expect(stored.error).toBeNull();
  });
});
