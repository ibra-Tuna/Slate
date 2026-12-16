import { useEffect, useState, type FormEvent } from 'react';
import { Icon } from '../../design/icons/Icon';
import { Button } from '../../primitives/Button';
import { Chip } from '../../primitives/Chip';
import { SkeletonRows } from '../../primitives/Skeleton';
import type { ManifestFileStatus, ModelCapabilities, ModelSummary, RunningModel } from '../../shared/bindings';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { IMPORT_SCRIPT } from '../chat/blocks/ErrorBlock';
import { CommandSnippet } from '../chat/CommandSnippet';
import { useMainView } from '../settings/viewStore';
import { modelsApi, toView, friendlyError } from './api';
import { ctxLabel, gb, isLocalImport } from './format';
import { cancelPull, deleteModel, percentOf, pullModel, refreshAll, unloadModel, useModelsRuntime, validModelName, type PullState } from './modelsRuntime';
import s from './ModelsView.module.css';

export const DEFAULT_MODEL_ROOT = 'C:\\Users\\you\\Documents\\Slate-Models\\models';

function CapBadges({ caps }: { caps: ModelCapabilities | undefined }) {
  if (!caps) return null;
  const has = (c: string) => caps.capabilities.includes(c);
  const ctx = ctxLabel(caps.fitContext ?? caps.maxContextLength);
  return (
    <>
      {has('tools') && <Chip font="sans" icon="code">Tools</Chip>}
      {has('thinking') && <Chip font="sans" icon="sparkles">Thinking</Chip>}
      {has('vision') && <Chip font="sans" icon="eye">Vision</Chip>}
      {ctx && <Chip font="sans" icon="layers">ctx {ctx}</Chip>}
    </>
  );
}

const STATE_LABEL: Record<ManifestFileStatus['state'], string> = { ok: 'OK', mismatch: 'Mismatch', missing: 'Missing', unlisted: 'Not in manifest' };

/** Re-verify: Rust stream-hashes every MANIFEST.json entry; no file content reaches the webview. */
function ReverifyPanel({ root }: { root: string }) {
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<ManifestFileStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = () => {
    setBusy(true); setError(null);
    modelsApi.verifyManifest(root)
      .then(setRows, (e: unknown) => { setRows(null); setError(friendlyError(toView(e), 'verify the models folder')); })
      .finally(() => setBusy(false));
  };
  const bad = rows ? rows.filter(r => r.state === 'mismatch' || r.state === 'missing').length : 0;
  const good = rows ? rows.filter(r => r.state === 'ok').length : 0;
  return (
    <div className={s.verify}>
      <Button size="sm" icon="refresh" onClick={run} disabled={busy} aria-busy={busy}>{busy ? 'Verifying…' : 'Re-verify'}</Button>
      {error && <p className={s.error} role="alert"><Icon name="alert-circle" size={14} />{error}</p>}
      {rows && (
        <>
          <p className={s.hintText} role="status">
            {rows.length === 0 ? 'The manifest lists no files.' : bad === 0 ? `All ${good} listed files match.` : `${bad} file${bad === 1 ? '' : 's'} failed verification.`}
          </p>
          <ul className={s.verifyList} aria-label="Verification results">
            {rows.map(r => (
              <li key={r.path} className={s.verifyRow} data-state={r.state} title={r.state === 'mismatch' ? `expected ${r.expected ?? ''}\nactual ${r.actual ?? ''}` : undefined}>
                <code className={s.path}>{r.path}</code>
                <span className={s.verifyState}>{STATE_LABEL[r.state]}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function PullRow({ model, pull }: { model: string; pull: PullState }) {
  const pct = percentOf(pull);
  const failed = !!pull.error;
  return (
    <li className={s.pull} data-failed={failed ? '' : undefined}>
      <div className={s.pullHead}>
        <span className={s.name}>{model}</span>
        <span className={s.pullStatus}>{failed ? 'Failed' : pct != null ? `${pull.status} · ${pct}%` : pull.status}</span>
        <Button size="sm" variant="ghost" onClick={() => void cancelPull(model)} aria-label={failed ? `Dismiss ${model}` : `Cancel pull of ${model}`}>
          {failed ? 'Dismiss' : 'Cancel'}
        </Button>
      </div>
      {failed ? (
        <p className={s.error} role="alert"><Icon name="alert-circle" size={14} />{pull.error}</p>
      ) : (
        <div
          className={s.bar} role="progressbar" aria-label={`Pulling ${model}`}
          aria-valuemin={0} aria-valuemax={100} {...(pct != null ? { 'aria-valuenow': pct } : {})}
        >
          <span className={s.fill} data-indeterminate={pct == null ? '' : undefined} style={pct != null ? { width: `${pct}%` } : undefined} />
        </div>
      )}
    </li>
  );
}

interface RowProps {
  model: ModelSummary; caps: ModelCapabilities | undefined; running: RunningModel | undefined;
  isDefault: boolean; busy: 'delete' | 'unload' | undefined;
  onDefault: () => void; onUnload: () => void; onDelete: () => void;
}
function ModelRow({ model: m, caps, running, isDefault, busy, onDefault, onUnload, onDelete }: RowProps) {
  const detail = [m.details.parameterSize, m.details.quantizationLevel, gb(m.sizeBytes)].filter(Boolean).join(' · ');
  return (
    <li className={s.row} data-model={m.name}>
      <div className={s.rowMain}>
        <div className={s.rowTitle}>
          <span className={s.name}>{m.name}</span>
          {isDefault && <Chip font="sans" icon="check" tone="ok">Default</Chip>}
          {isLocalImport(m.name) && <Chip font="sans" icon="folder">Local</Chip>}
          {running && (
            <Chip font="sans" icon="cpu" tone={running.fullyOnGpu ? 'ok' : 'warn'}>
              {running.fullyOnGpu ? `Loaded · ${gb(running.sizeVramBytes)} VRAM` : `Loaded · partly on CPU (${gb(running.sizeVramBytes)} VRAM)`}
            </Chip>
          )}
        </div>
        <div className={s.rowMeta}>{detail}</div>
        <div className={s.badges}><CapBadges caps={caps} /></div>
      </div>
      <div className={s.actions}>
        {!isDefault && <Button size="sm" onClick={onDefault}>Set default</Button>}
        {running && <Button size="sm" disabled={busy === 'unload'} onClick={onUnload} aria-label={`Unload ${m.name}`}>Unload</Button>}
        <Button size="sm" variant="danger" disabled={busy === 'delete'} onClick={onDelete} aria-label={`Delete ${m.name}`}>Delete</Button>
      </div>
    </li>
  );
}

/** Models screen (Task 1.6): installed models, running state, pull with progress, delete, unload, default. */
export function ModelsView() {
  const store = useAppStoreApi();
  const models = useAppStore(st => st.models);
  const caps = useAppStore(st => st.capabilities);
  const health = useAppStore(st => st.health);
  const loadError = useAppStore(st => st.modelsError);
  const loading = useAppStore(st => st.modelsLoading);
  const defaultModel = useAppStore(st => st.settings.defaultModel ?? st.models[0]?.name ?? null);
  const modelRoot = useAppStore(st => st.settings.modelRoot);
  const { running, busy, pulls, error } = useModelsRuntime();
  const closeView = useMainView(v => v.closeView);
  const [name, setName] = useState('');
  useEffect(() => { void refreshAll(store); }, [store]);

  const valid = validModelName(name);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    void pullModel(store, valid);
    setName('');
  };
  const pullEntries = Object.entries(pulls);

  return (
    <section className={s.view} aria-label="Models">
      <header className={s.head}>
        <Button size="sm" variant="ghost" icon="arrow-left" onClick={closeView}>Chat</Button>
        <h1 className={s.title}>Models</h1>
        <Chip font="sans" icon={health === 'ok' ? 'check' : 'cloud-off'} tone={health === 'ok' ? 'ok' : 'warn'}>
          {health === 'ok' ? 'Ollama running' : health === 'down' ? 'Ollama not running' : 'Checking Ollama'}
        </Chip>
        <Button size="sm" icon="refresh" disabled={loading} onClick={() => void refreshAll(store)}>Refresh</Button>
      </header>
      <div className={s.body}>
        {(health === 'down' || error) && (
          <p className={s.error} role="alert">
            <Icon name="alert-circle" size={14} />
            {error ?? (loadError?.kind === 'OllamaUnavailable'
              ? 'Ollama is not running. Start it with "ollama serve", then press Refresh.'
              : loadError?.message || 'Could not load the model list.')}
          </p>
        )}

        <form className={s.pullForm} onSubmit={submit} aria-label="Pull a model">
          <label className={s.field}>
            <span className={s.label}>Pull a model by name</span>
            <input
              className={s.input} value={name} onChange={e => setName(e.target.value)}
              placeholder="qwen3.5:4b" spellCheck={false} autoComplete="off" aria-label="Model name"
            />
          </label>
          <Button type="submit" variant="primary" icon="download" disabled={!valid}>Pull</Button>
        </form>
        {pullEntries.length > 0 && (
          <ul className={s.list} aria-label="Downloads">
            {pullEntries.map(([model, p]) => <PullRow key={model} model={model} pull={p} />)}
          </ul>
        )}

        <h2 className={s.sub}>Installed</h2>
        {(loading || (health === 'unknown' && !loadError)) && models.length === 0 ? (
          <SkeletonRows label="Loading models" count={3} rowHeight={72} />
        ) : models.length === 0 ? (
          <p className={s.empty}>{health === 'down' ? 'Models appear here once Ollama is running.' : 'No models installed yet. Pull one above, or import your local models below.'}</p>
        ) : (
          <ul className={`${s.list} ${s.reveal}`} aria-label="Installed models">
            {models.map(m => (
              <ModelRow
                key={m.name} model={m} caps={caps[m.name]} running={running.find(r => r.name === m.name)}
                isDefault={m.name === defaultModel} busy={busy[m.name]}
                onDefault={() => store.getState().updateSettings({ defaultModel: m.name })}
                onUnload={() => void unloadModel(store, m.name)}
                onDelete={() => void deleteModel(store, m.name)}
              />
            ))}
          </ul>
        )}

        <aside className={s.hint} aria-label="Import local models">
          <span className={s.hintHead}><Icon name="folder-open" size={14} />Import your local models</span>
          <p className={s.hintText}>
            Your GGUF files are imported into Ollama as slate-chat, slate-router, slate-tool and slate-vision. In PowerShell, from the Slate folder, run:
          </p>
          <CommandSnippet command={IMPORT_SCRIPT} />
          <p className={s.hintText}>Models folder: <code className={s.path}>{modelRoot || DEFAULT_MODEL_ROOT}</code></p>
          <ReverifyPanel root={modelRoot || DEFAULT_MODEL_ROOT} />
        </aside>
      </div>
    </section>
  );
}
