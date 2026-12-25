import { Channel, invoke } from '@tauri-apps/api/core';
import { commands, type AppErrorView, type PullProgress } from '../../shared/bindings';

/** Model-management commands (Task 1.6) over the generated bindings. */
export const modelsApi = {
  /** Stream-hashes MANIFEST.json entries in Rust (`verify_model_manifest`). */
  verifyManifest: (modelRoot: string | null) => commands.verifyModelManifest(modelRoot),
  pull(model: string, onProgress: (p: PullProgress) => void): Promise<null> {
    const channel = new Channel<PullProgress>();
    channel.onmessage = onProgress;
    return commands.pullModel(model, channel);
  },
  cancelPull: (model: string) => commands.cancelPull(model),
  deleteModel: (model: string) => commands.deleteModel(model),
  /** No generated command yet: callers treat a rejection as "unknown version". */
  ollamaVersion: () => invoke<string>('ollama_version'),
};

export function toView(err: unknown): AppErrorView {
  if (err && typeof err === 'object' && 'kind' in err) {
    const e = err as { kind: unknown; message?: unknown };
    return { kind: String(e.kind), message: typeof e.message === 'string' ? e.message : '' };
  }
  return { kind: 'Internal', message: typeof err === 'string' ? err : 'Could not reach the Slate backend' };
}

/** Plain-words copy for the failures a model screen can hit (no stack traces, no jargon). */
export function friendlyError(err: AppErrorView, action: string): string {
  const detail = err.message.trim();
  const network = /connection|connect|timed?\s?out|timeout|dns|network|reset|unreachable|send request|closed/i;
  const withDetail = detail ? `Could not ${action}: ${detail}` : null;
  switch (err.kind) {
    case 'OllamaUnavailable': return `Could not ${action}: Ollama is not running. Start it with "ollama serve", then try again.`;
    case 'ModelNotFound': return withDetail ?? `Could not ${action}: Ollama has no model with that name. Check the spelling.`;
    case 'Http':
      if (detail && !network.test(detail)) return withDetail!;
      return `Could not ${action}: the download failed. Check your internet connection and try again.`;
    case 'Secret': return withDetail ?? `Could not ${action}: the provider rejected this API key.`;
    case 'Config': return withDetail ?? `Could not ${action}: check the settings and try again.`;
    case 'Io': return withDetail ?? `Could not ${action}: the disk is full or the models folder is not writable.`;
    case 'Busy': return `Could not ${action}: that model is busy right now. Try again in a moment.`;
    case 'PermissionDenied': return `Could not ${action}: Slate is not allowed to do that.`;
    default: return withDetail ?? `Could not ${action}. Try again.`;
  }
}
