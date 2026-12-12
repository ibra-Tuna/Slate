/**
 * Mock backend for `vite --mode mock` and Playwright (§5.13). Implements the generated
 * `commands` surface over Tauri's IPC mock so the app runs in a plain browser. Loaded only
 * when `import.meta.env.MODE === 'mock'` (tree-shaken from production builds).
 * Later tasks add canned Slate flows (streams, approvals, voice) here.
 */
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import type { ModelSummary, RunningModel } from '../shared/bindings';

const MODELS: ModelSummary[] = [];
const RUNNING: RunningModel[] = [];

type Handler = (args: Record<string, unknown>) => unknown;

export const mockHandlers: Record<string, Handler> = {
  health_check: () => true,
  list_models: () => MODELS,
  list_running_models: () => RUNNING,
  unload_model: () => null,
  abort_stream: () => null,
  // window plugin calls from the title bar
  'plugin:window|minimize': () => null,
  'plugin:window|toggle_maximize': () => null,
  'plugin:window|close': () => null,
  'plugin:window|is_maximized': () => false,
  'plugin:window|start_dragging': () => null,
  'plugin:event|listen': () => 0,
  'plugin:event|unlisten': () => null,
};

export function installMockBackend(extra: Record<string, Handler> = {}) {
  mockWindows('main');
  const handlers = { ...mockHandlers, ...extra };
  mockIPC((cmd, payload) => {
    const h = handlers[cmd];
    if (!h) return Promise.reject({ kind: 'Internal', message: `mock backend: ${cmd} not implemented` });
    return h((payload ?? {}) as Record<string, unknown>);
  }, { shouldMockEvents: true });
}
