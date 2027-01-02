import { useEffect, useState, type FormEvent } from 'react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { m } from 'motion/react';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { Button } from '../../primitives/Button';
import { Odometer } from '../../primitives/Odometer';
import { commands, type LocalModelDescriptor, type ManifestFileStatus, type ModelCapabilities, type ModelSummary, type RunningModel } from '../../shared/bindings';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';

import { formatVramBytes, gpuAdapterLabel, gpuMemoryLabel, offloadBytesOf, residencyOf } from '../../chat/telemetry';
import { modelsApi, toView, friendlyError } from './api';
import { ctxLabel, gb, isLocalImport, modelCategory } from './format';
import { cancelPull, deleteModel, percentOf, pullModel, refreshAll, unloadModel, useModelsRuntime, validModelName, type PullState } from './modelsRuntime';
import { detectOs } from '../../lib/platform';
import s from './ModelsView.module.css';

const MODEL_ROOT_OS = detectOs();
export const DEFAULT_MODEL_ROOT = MODEL_ROOT_OS === 'windows'
  ? 'C:\\Users\\you\\Documents\\Slate-Models\\models'
  : MODEL_ROOT_OS === 'mac'
    ? '/Users/you/Documents/Slate-Models/models'
    : '/home/you/Documents/Slate-Models/models';

function CapList({ caps }: { caps: ModelCapabilities | undefined }) {
  if (!caps) return null;
  const has = (c: string) => caps.capabilities.includes(c);
  const ctx = ctxLabel(caps.fitContext ?? caps.maxContextLength);
  const items = [
    has('tools') ? 'Tools' : null,
    has('thinking') ? 'Thinking' : null,
    has('vision') ? 'Vision' : null,
    ctx ? `ctx ${ctx}` : null,
  ].filter((v): v is string => !!v);
  if (items.length === 0) return null;
  return (
    <span className={s.caps}>
      {items.map((item, i) => (
        <span key={item} className={s.capItem}>
          {i > 0 && <span className={s.sep} aria-hidden="true">·</span>}
          <span>{item}</span>
        </span>
      ))}
    </span>
  );
}

const STATE_LABEL: Record<ManifestFileStatus['state'], string> = { ok: 'OK', mismatch: 'Mismatch', missing: 'Missing', unlisted: 'Not in manifest' };

/** Re-verify: Rust stream-hashes every MANIFEST.json entry; no file content reaches the webview. */
function ReverifyPanel({ root }: { root: string | null }) {
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<ManifestFileStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verifyRef] = useAutoAnimate<HTMLUListElement>({ duration: 150, easing: 'ease-out' });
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
      <Button size="sm" variant="ghost" icon="refresh" onClick={run} disabled={busy} aria-busy={busy}>{busy ? 'Verifying…' : 'Re-verify'}</Button>
      {error && <p className={s.error} role="alert"><Icon name="alert-circle" size={14} />{error}</p>}
      {rows && (
        <>
          <p className={`${s.verifyNote} pulse-confirm`} role="status" data-anim>
            {rows.length === 0 ? 'The manifest lists no files.' : bad === 0 ? `All ${good} listed files match.` : `${bad} file${bad === 1 ? '' : 's'} failed verification.`}
          </p>
          <ul ref={verifyRef} className={s.verifyList} aria-label="Verification results">
            {rows.map(r => (
              <li key={r.path} className={s.verifyRow} data-state={r.state} title={r.state === 'mismatch' ? `expected ${r.expected ?? ''}\nactual ${r.actual ?? ''}` : undefined}>
                <code className={s.path}>{r.path}</code>
                <span className={s.verifyState}><span className={s.statusDot} data-state={r.state} aria-hidden="true" />{STATE_LABEL[r.state]}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function PullRow({ model, pull, morphTarget }: { model: string; pull: PullState; morphTarget: boolean }) {
  const store = useAppStoreApi();
  const pct = percentOf(pull);
  const failed = !!pull.error;
  const retry = () => { void cancelPull(model).then(() => pullModel(store, model)); };
  return (
    <li className={s.pull} data-failed={failed ? '' : undefined}>
      <div className={s.pullHead}>
        <span className={s.name}>{model}</span>
        <span className={s.status} data-state={failed ? 'error' : 'pulling'}>
          {failed
            ? <span className={s.statusDot} data-state="error" aria-hidden="true" />
            : <AnimatedIcon name="downloading" size={12} className={s.pullIcon} />}
          {failed ? 'Failed' : pct != null ? <>{pull.status} · <Odometer value={pct} suffix="%" /></> : pull.status}
        </span>
        {failed && <Button size="sm" variant="ghost" onClick={retry} aria-label={`Retry ${model}`}>Retry</Button>}
        <Button size="sm" variant="ghost" className={s.pullCancel} onClick={() => void cancelPull(model)} aria-label={failed ? `Dismiss ${model}` : `Cancel pull of ${model}`}>
          {failed ? 'Dismiss' : 'Cancel'}
        </Button>
      </div>
      {failed ? (
        <p className={s.pullError} role="alert"><Icon name="alert-circle" size={14} />{pull.error}</p>
      ) : (
        <m.div
          layoutId={morphTarget ? 'models-pull-action' : undefined}
          className={s.bar} role="progressbar" aria-label={`Pulling ${model}`}
          aria-valuemin={0} aria-valuemax={100} {...(pct != null ? { 'aria-valuenow': pct } : {})}
        >
          <span className={s.fill} data-indeterminate={pct == null ? '' : undefined} style={pct != null ? { transform: `scaleX(${pct / 100})` } : undefined} />
        </m.div>
      )}
    </li>
  );
}

interface RowProps {
  model: ModelSummary; caps: ModelCapabilities | undefined; running: RunningModel | undefined;
  isDefault: boolean; busy: 'delete' | 'unload' | undefined;
  busyRun?: boolean;
  onUnload: () => void; onDelete: () => void;
}
function ModelRow({ model: m, caps, running, isDefault, busy, busyRun, onUnload, onDelete }: RowProps) {
  const local = isLocalImport(m.name);
  const category = modelCategory(m.name, caps?.capabilities);
  const detail = [m.details.family, m.details.parameterSize, m.details.quantizationLevel, gb(m.sizeBytes)].filter(Boolean).join(' · ');
  const residency = running ? residencyOf(running) : null;
  const statusText = !running
    ? 'Available'
    : residency === 'full_gpu'
      ? `Loaded · Fully on GPU · ${gb(running.sizeVramBytes)} in VRAM`
      : residency === 'gpu_ram_offload'
        ? `Loaded · GPU+RAM offload (slower) · ${gb(offloadBytesOf(running))} in RAM`
        : residency === 'cpu_only'
          ? 'Blocked · CPU-only inference is disabled'
          : 'Loaded · residency unknown';
  const statusState = !running
    ? 'idle'
    : residency === 'full_gpu'
      ? 'ok'
      : residency === 'gpu_ram_offload'
        ? 'warn'
        : residency === 'cpu_only'
          ? 'error'
          : 'idle';
  return (
    <li className={s.row} data-model={m.name} data-status={statusState}>
      <div className={s.rowMain}>
        <div className={s.rowTitle}>
          <span className={s.name}>{m.name}</span>
          {isDefault && <span className={s.tag}>Default</span>}
          {local && <span className={s.tag}>Local</span>}
        </div>
        <div className={s.rowMeta}>
          <span className={s.category}>{category}</span>
          <span className={s.sep} aria-hidden="true">·</span>
          <span className={s.detail}>{detail}</span>
          {caps && <><span className={s.sep} aria-hidden="true">·</span><CapList caps={caps} /></>}
          <span className={s.sep} aria-hidden="true">·</span>
          <span className={s.status} data-state={statusState}>
            <span className={s.statusDot} data-state={statusState} aria-hidden="true" />
            {statusText}
          </span>
        </div>
      </div>
      <div className={s.actions}>
        {running && <Button size="sm" variant="ghost" disabled={busy === 'unload' || busyRun} title={busyRun ? 'Stop the active reply or agent run first' : undefined} onClick={onUnload} aria-label={`Unload ${m.name}`}>Unload</Button>}
        <Button size="sm" variant="ghost" className={s.deleteBtn} icon="trash" disabled={busy === 'delete' || busyRun} title={busyRun ? 'Stop the active reply or agent run before deleting a model' : undefined} onClick={onDelete} aria-label={`Delete ${m.name}`}>Delete</Button>
      </div>
    </li>
  );
}

/** Embedded model manager (Settings → Models): installed models, running state, pull with progress, delete, unload. */
export function ModelsPanel() {
  const store = useAppStoreApi();
  const models = useAppStore(st => st.models);
  const caps = useAppStore(st => st.capabilities);
  const health = useAppStore(st => st.health);
  const loadError = useAppStore(st => st.modelsError);
  const loading = useAppStore(st => st.modelsLoading);
  const defaultModel = useAppStore(st => st.settings.defaultModel ?? st.models[0]?.name ?? null);
  const modelRoot = useAppStore(st => st.settings.modelRoot);
  const activeRun = useAppStore(st => Object.values(st.streams).some(stream => stream.status === 'streaming' || stream.status === 'stopping'));
  const { running, gpu, busy, pulls, lastDone, error } = useModelsRuntime();
  const [name, setName] = useState('');
  const [doneModel, setDoneModel] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<LocalModelDescriptor[] | null>(null);
  const [catalogErrors, setCatalogErrors] = useState<string[]>([]);
  const [installedRef] = useAutoAnimate<HTMLUListElement>({ duration: 150, easing: 'ease-out' });
  const [downloadsRef] = useAutoAnimate<HTMLUListElement>({ duration: 150, easing: 'ease-out' });
  const loadCatalog = () => {
    void commands.modelCatalog(false).then(
      result => {
        setCatalog(result.models.filter(m => m.roles.includes('stt') || m.roles.includes('tts')));
        setCatalogErrors(result.errors);
      },
      e => {
        setCatalog([]);
        setCatalogErrors([e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not scan the model folder']);
      },
    );
  };
  useEffect(() => { void refreshAll(store); }, [store]);
  useEffect(() => { loadCatalog(); }, [modelRoot]);
  useEffect(() => {
    if (!lastDone) return;
    setDoneModel(lastDone.model);
    useModelsRuntime.getState().patch({ lastDone: null });
  }, [lastDone]);

  const valid = validModelName(name);
  const pullEntries = Object.entries(pulls);
  const activePullName = [...pullEntries].reverse().find(([, p]) => !p.error)?.[0] ?? null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || activePullName) return;
    setDoneModel(null);
    void pullModel(store, valid);
    setName('');
  };
  const changeName = (value: string) => {
    setName(value);
    if (doneModel) setDoneModel(null);
  };
  const healthState = health === 'ok' ? 'ok' : health === 'down' ? 'error' : 'pending';
  const gpuMem = gpu ? gpuMemoryLabel(gpu) : null;
  const gpuLine = !gpu
    ? 'GPU: checking…'
    : gpuMem
      ? `GPU: ${gpuAdapterLabel(gpu)} · ${gpuMem} device VRAM${gpu.sharedMemoryBytes ? ` · ${formatVramBytes(gpu.sharedMemoryBytes)} shared` : ''} · ${gpu.source}`
      : gpu.source === 'unavailable'
        ? 'GPU: Unavailable (GPU-only mode)'
        : `GPU: ${gpuAdapterLabel(gpu)}${gpu.sharedMemoryBytes ? ` · ${formatVramBytes(gpu.sharedMemoryBytes)} shared` : ''} · ${gpu.source}`;

  return (
    <section className={s.panel} aria-label="Models" data-testid="models-panel">
      <header className={s.head}>
        <p className={s.gpuLine} data-testid="models-gpu">{gpuLine}</p>
        <div className={s.headActions}>
          <span className={s.health} data-state={healthState}>
            <span className={s.statusDot} data-state={healthState} aria-hidden="true" />
            {health === 'ok' ? 'Ollama running' : health === 'down' ? 'Ollama not running' : 'Checking Ollama'}
          </span>
          <Button size="sm" variant="ghost" icon="refresh" disabled={loading} onClick={() => { void refreshAll(store); loadCatalog(); }}>Refresh</Button>
        </div>
      </header>
      <div className={s.body}>
        {(health === 'down' || error) && (
          <div className={s.error} role="alert">
            <Icon name="alert-circle" size={14} />
            <span className={s.errorText}>
              {error ?? (loadError?.kind === 'OllamaUnavailable'
                ? 'Ollama is not running. Start it with "ollama serve", then press Retry.'
                : loadError?.message || 'Could not load the model list.')}
            </span>
            <Button size="sm" variant="ghost" icon="refresh" onClick={() => void refreshAll(store)}>Retry</Button>
          </div>
        )}

        <form className={s.pullForm} onSubmit={submit} aria-label="Pull a model">
          <label className={s.field}>
            <span className={s.label}>Pull a model by name</span>
            <input
              className={s.input} value={name} onChange={e => changeName(e.target.value)}
              placeholder="model:tag" spellCheck={false} autoComplete="off" aria-label="Model name"
              aria-invalid={name.trim().length > 0 && !valid ? true : undefined}
              aria-describedby={name.trim().length > 0 && !valid ? 'pull-name-hint' : undefined}
            />
            {name.trim().length > 0 && !valid && (
              <span id="pull-name-hint" className={s.pullError} role="status">Use a name like model:tag (no spaces).</span>
            )}
          </label>
          <span className={s.pullAction}>
            {!activePullName && doneModel ? (
              <m.span layoutId="models-pull-action" className={s.pullDone} role="status">
                <AnimatedIcon name="download-done" size={14} play={1} />
                <span>Done</span>
              </m.span>
            ) : !activePullName ? (
              <Button type="submit" variant="primary" icon="download" layoutId="models-pull-action" disabled={!valid}>Pull</Button>
            ) : null}
          </span>
        </form>

        {pullEntries.length > 0 && (
          <section className={s.section} aria-label="Downloads">
            <div className={s.sectionHead}><h3 className={s.sub}>Downloads</h3><span className={s.count}>{pullEntries.length}</span></div>
            <m.ul ref={downloadsRef} className={s.list} aria-label="Downloads">
              {pullEntries.map(([model, p]) => <PullRow key={model} model={model} pull={p} morphTarget={model === activePullName} />)}
            </m.ul>
          </section>
        )}

        <section className={s.section} aria-label="Installed">
          <div className={s.sectionHead}>
            <h3 className={s.sub}>Installed</h3>
            <span className={s.count}>{models.length > 0 ? models.length : ''}</span>
          </div>
          {(loading || (health === 'unknown' && !loadError)) && models.length === 0 ? null : models.length === 0 ? (
            <div className={s.empty}>
              <span className={s.emptyTitle}>{health === 'down' ? 'Ollama is not running' : 'No models installed yet'}</span>
              <span className={s.emptyHint}>{health === 'down' ? 'Start the daemon to see installed models.' : 'Pull one above or import your local models below.'}</span>
            </div>
          ) : (
            <m.ul ref={installedRef} className={s.list} aria-label="Installed models">
              {models.map(m => (
                <ModelRow
                  key={m.name} model={m} caps={caps[m.name]} running={running.find(r => r.name === m.name)}
                  isDefault={m.name === defaultModel} busy={busy[m.name]} busyRun={activeRun}
                  onUnload={() => void unloadModel(store, m.name)}
                  onDelete={() => void deleteModel(store, m.name)}
                />
              ))}
            </m.ul>
          )}
        </section>

        <aside className={s.local} aria-label="Import local models">
          <div className={s.localHead}>
            <span className={s.localTitle}><Icon name="folder-open" size={14} />Local models</span>
            <span className={s.localFolders}>Folders: llm · router · stt · tts</span>
          </div>
          <p className={s.localText}>
            <strong>Chat and tool models</strong> live in Ollama&rsquo;s own model store (<code>ollama list</code>; <code>~/.ollama/models</code> or <code>OLLAMA_MODELS</code>). The import script below copies your local GGUF files into that store — raw files stay untouched.
          </p>
          <p className={s.localText}>
            <strong>Slate&rsquo;s Model folder</strong> is read-only: it verifies <code>MANIFEST.json</code> and holds local voice models under <code>stt/</code> and <code>tts/</code>. It does not configure Ollama.
          </p>
          <p className={s.localText}>
            Use <code>scripts/import-local-models.ps1</code> (or <code>.sh</code>) and <code>docs/LOCAL_MODELS.md</code> to import your local GGUFs as <code>slate-unified</code> (with <code>slate-chat</code>, <code>slate-tool</code> and <code>slate-vision</code> compatibility aliases) and <code>slate-router</code>. Pulling an official model from the Model field above is optional.
          </p>
          <p className={s.localText}>Models folder: <code className={s.path}>{modelRoot || DEFAULT_MODEL_ROOT}</code></p>
          <div className={s.voiceReadiness} data-testid="local-voice-models">
            <span className={s.voiceReadinessTitle}>Local voice engines (Parakeet STT · Chatterbox TTS)</span>
            {catalog === null ? (
              <span className={s.localText}>Scanning the model folder…</span>
            ) : catalog.length === 0 ? (
              <span className={s.localText}>
                No local speech models found under the model folder&rsquo;s <code>stt/</code> and <code>tts/</code> folders.
                {catalogErrors[0] ? ` ${catalogErrors[0]}` : ''}
              </span>
            ) : (
              <ul className={s.voiceList}>
                {catalog.map(item => (
                  <li key={item.id} className={s.voiceRow} data-state={item.status === 'ready' ? 'ok' : 'warn'}>
                    <span className={s.voiceName}>{item.name}</span>
                    <span className={s.voiceRole}>{item.roles.join(' / ')}</span>
                    <span className={s.voiceState}>
                      <span className={s.statusDot} data-state={item.status === 'ready' ? 'ok' : 'error'} aria-hidden="true" />
                      {item.status === 'ready' ? 'Ready' : item.status === 'missingFiles' ? 'Missing files' : 'Invalid'}
                    </span>
                    {item.detail && item.status !== 'ready' && <span className={s.voiceDetail}>{item.detail}</span>}
                  </li>
                ))}
              </ul>
            )}
            {catalogErrors.length > 0 && catalog && catalog.length > 0 && (
              <span className={s.localText} role="status">{catalogErrors[0]}</span>
            )}
          </div>
          <ReverifyPanel root={modelRoot || null} />
        </aside>
      </div>
    </section>
  );
}
