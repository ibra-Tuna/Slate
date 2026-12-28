import { commands, type AppErrorView } from '../shared/bindings';
import type { AppStore } from '../store/createAppStore';

function toView(err: unknown): AppErrorView {
  if (err && typeof err === 'object' && 'kind' in err) {
    const e = err as { kind: unknown; message?: unknown };
    return { kind: String(e.kind), message: typeof e.message === 'string' ? e.message : '' };
  }
  return { kind: 'Internal', message: typeof err === 'string' ? err : 'Could not reach the Slate backend' };
}

/**
 * Loads installed models (`list_models`, slate-unified first) and their capabilities (`show_model`)
 * into the store. A failure is kept as `modelsError` so the chat can show the right
 * first-run state (daemon down vs. nothing installed).
 */
export async function refreshModels(store: AppStore): Promise<void> {
  const st = () => store.getState();
  st().setModelsStatus({ loading: true });
  try {
    const models = await commands.listModels();
    st().setModels(models);
    st().setHealth('ok');
    st().setModelsStatus({ loading: false, error: null });
    // DRILL-1: call the existing version check on every successful connect/retry.
    try {
      await commands.ollamaVersionCheck();
      st().setOllamaVersionError(null);
    } catch (err) {
      const view = toView(err);
      st().setOllamaVersionError(view.kind === 'Config' ? view.message : null);
    }
    await Promise.all(models.map(m =>
      commands.showModel(m.name).then(c => st().setCapabilities(c), () => {})));
  } catch (err) {
    st().setHealth('down');
    st().setOllamaVersionError(null);
    st().setModelsStatus({ loading: false, error: toView(err) });
  }
}
