import { refreshModels } from '../../chat/models';
import { providerReady } from '../../chat/cloudTarget';
import { Icon } from '../../design/icons/Icon';
import { openExternal } from '../../lib/openExternal';
import { Button } from '../../primitives/Button';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { CommandSnippet } from './CommandSnippet';
import { RECOMMENDED_MODEL, OLLAMA_SERVE } from './blocks/ErrorBlock';
import { useMainView } from '../settings/viewStore';
import s from './Composer.module.css';

/** First-run states above the composer: daemon down, or running with no models. */
export function SetupNotice() {
  const store = useAppStoreApi();
  const health = useAppStore(st => st.health);
  const error = useAppStore(st => st.modelsError);
  const count = useAppStore(st => st.models.length);
  const loading = useAppStore(st => st.modelsLoading);
  const oldVersion = useAppStore(st => st.ollamaVersionError);
  const hasCloud = useAppStore(st => st.cloud.providers.some(p => providerReady(p) && p.models.length > 0));
  const retry = <Button size="sm" icon="refresh" disabled={loading} onClick={() => void refreshModels(store)}>Retry</Button>;
  // DRILL-1: an older Ollama can still answer list_models; show the core's version error and
  // the download page above the composer even when a cloud model is configured.
  if (oldVersion) {
    return (
      <div className={s.notice} role="alert" data-state="ollama-old">
        <span className={s.noticeHead}><Icon name="alert-circle" size={14} />Ollama is too old</span>
        <span className={s.noticeText}>{oldVersion}</span>
        <span className={s.noticeRow}>
          <Button size="sm" onClick={() => void openExternal('https://ollama.com/download')}>Download Ollama</Button>
          {retry}
        </span>
      </div>
    );
  }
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
        <span className={s.noticeText}>Open Models to pull a model, or run <code>ollama pull {RECOMMENDED_MODEL}</code> (a small model that can use tools), then retry.</span>
        <span className={s.noticeRow}>
          <CommandSnippet command={`ollama pull ${RECOMMENDED_MODEL}`} />
          <Button size="sm" onClick={() => useMainView.getState().setView('models')}>Open Models</Button>
          {retry}
        </span>
      </div>
    );
  }
  return null;
}
