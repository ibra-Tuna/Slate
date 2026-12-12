import { refreshModels } from '../../chat/models';
import { Icon } from '../../design/icons/Icon';
import { Button } from '../../primitives/Button';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { CommandSnippet } from './CommandSnippet';
import { IMPORT_SCRIPT, OLLAMA_SERVE } from './blocks/ErrorBlock';
import s from './Composer.module.css';

/** First-run states above the composer: daemon down, or running with no models. */
export function SetupNotice() {
  const store = useAppStoreApi();
  const health = useAppStore(st => st.health);
  const error = useAppStore(st => st.modelsError);
  const count = useAppStore(st => st.models.length);
  const loading = useAppStore(st => st.modelsLoading);
  const hasCloud = useAppStore(st => st.cloud.providers.some(p => p.apiKey.trim() && p.models.length > 0));
  const retry = <Button size="sm" icon="refresh" disabled={loading} onClick={() => void refreshModels(store)}>Retry</Button>;
  if (hasCloud) return null;
  if (health === 'down') {
    const daemon = error?.kind === 'OllamaUnavailable';
    return (
      <div className={s.notice} role="alert" data-state="daemon-down">
        <span className={s.noticeHead}><Icon name="cloud-off" size={14} />{daemon ? 'Ollama is not running' : 'Could not load models'}</span>
        <span className={s.noticeText}>
          {daemon ? 'Slate runs models locally through Ollama. Start it, then retry.' : (error?.message || 'The Slate backend did not answer.')}
        </span>
        <span className={s.noticeRow}>
          {daemon && <CommandSnippet command={OLLAMA_SERVE} />}
          {retry}
        </span>
      </div>
    );
  }
  if (health === 'ok' && count === 0) {
    return (
      <div className={s.notice} role="status" data-state="no-models">
        <span className={s.noticeHead}><Icon name="database" size={14} />No models installed</span>
        <span className={s.noticeText}>Import your local models (Windows, PowerShell), or run <code>ollama pull</code> for a model, then retry.</span>
        <span className={s.noticeRow}>
          <CommandSnippet command={IMPORT_SCRIPT} />
          {retry}
        </span>
      </div>
    );
  }
  return null;
}
