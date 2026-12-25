import { listen, type EventCallback } from '@tauri-apps/api/event';
import { useEffect, useRef } from 'react';
import { isTauri } from '../lib/platform';

/**
 * Subscribes to a low-frequency Rust event (§4.2). `listen` is async: the cleanup waits for
 * the registration, so a fast unmount never leaks a listener. No-op outside Tauri unless
 * the mock backend installed the IPC bridge.
 */
export function useTauriEvent<T>(name: string, handler: EventCallback<T>) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    listen<T>(name, e => ref.current(e)).then(
      fn => {
        if (disposed) {
          try { fn(); } catch { /* bridge gone */ }
        } else {
          unlisten = fn;
        }
      },
      () => {},
    );
    return () => {
      disposed = true;
      try { unlisten?.(); } catch { /* bridge gone */ }
    };
  }, [name]);
}
