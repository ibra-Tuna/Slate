import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';

/** A handler receives the raw invoke payload (camelCase args, including Channel ids). */
export type CommandHandler = (args: Record<string, unknown>) => unknown;

export interface MockBackendCall {
  cmd: string;
  args: Record<string, unknown>;
}

/**
 * Installs a Tauri IPC mock for a test. Unknown commands reject with an AppError-shaped
 * value so missing handlers fail loudly. Events work through `shouldMockEvents`.
 * `clearMocks()` runs in `afterEach` (src/test/setup.ts).
 */
export function mockBackend(handlers: Record<string, CommandHandler> = {}): MockBackendCall[] {
  const calls: MockBackendCall[] = [];
  mockWindows('main');
  mockIPC(
    (cmd, payload) => {
      const args = (payload ?? {}) as Record<string, unknown>;
      calls.push({ cmd, args });
      const handler = handlers[cmd];
      if (!handler) {
        return Promise.reject({ kind: 'Internal', message: `unmocked command: ${cmd}` });
      }
      return handler(args);
    },
    { shouldMockEvents: true },
  );
  return calls;
}
