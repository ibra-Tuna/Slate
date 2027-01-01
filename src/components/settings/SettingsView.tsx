import { useEffect, useRef, useState } from 'react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { m, useAnimationControls } from 'motion/react';
import { useShallow } from 'zustand/react/shallow';
import { THEMES } from '../../design/themes';
import { rememberThemeOrigin } from '../../design/applyAppearance';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { AVATAR_ACCEPT, applyProfile, createProfile, deleteProfile, readProfileAvatar, setProfileAvatar, useProfiles, type Profile } from '../../lib/profiles';
import { ProfileAvatar } from '../profiles/ProfileAvatar';
import { cloudModelId, modelLabel, parseCloudModel, type CloudProvider } from '../../store/slices/cloud';
import { providerReady } from '../../chat/cloudTarget';
import { createReport, type ReportResult } from '../../lib/diagnostics';
import { openExternal } from '../../lib/openExternal';
import { formatCombo } from '../../lib/shortcuts';
import { assessContext, contextCapSummary, contextTierLabel } from '../../chat/telemetry';
import { contextByModelFromCatalog, isLoopbackUrl, providerMaxContextFor } from '../../chat/providerContext';
import { commands, type AlwaysApproval, type BackupReport, type CloudProviderInput, type LocalModelDescriptor, type ModelRoles, type RestoreReport, type UpdateInfo, type VoiceDevice } from '../../shared/bindings';
import { openVoiceStage } from '../../voice/voiceActions';
import { ctxLabel } from '../models/format';
import { thinkingSettingOf, thinkingSupport } from '../../chat/thinking';
import { MIN_CONTEXT_LENGTH, MAX_CONTEXT_LENGTH } from '../../store/defaults';
import { PROVIDER_GUIDE, PROVIDER_GUIDE_VERIFIED } from './providerGuide';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';
import { Button } from '../../primitives/Button';
import { Chip } from '../../primitives/Chip';
import { Foldout } from '../../primitives/Foldout';
import { Segmented } from '../../primitives/Segmented';
import { Toggle } from '../../primitives/Toggle';
import { flushPersistence, freezePersistence } from '../../store/persistence';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { refreshOllamaVersion, useModelsRuntime } from '../models/modelsRuntime';
import { DEFAULT_MODEL_ROOT, ModelsPanel } from '../models/ModelsView';
import { sameModel } from '../telemetry/useRuntimeInfo';
import { useTelemetry, useTelemetryPolling } from '../telemetry/telemetryStore';
import { rowDomId, searchSettingRows, SETTINGS_SECTIONS } from './registry';
import { SettingRow } from './SettingRow';
import { useMainView } from './viewStore';
import s from './SettingsView.module.css';
const CLOUD_PRESETS = [
  { id: 'openai', name: 'OpenAI', kind: 'openai' as const, baseUrl: 'https://api.openai.com/v1', models: ['gpt-4o-mini', 'gpt-4o'] },
  { id: 'anthropic', name: 'Anthropic', kind: 'anthropic' as const, baseUrl: 'https://api.anthropic.com/v1', models: ['claude-sonnet-4-5', 'claude-haiku-4-5'] },
  { id: 'openrouter', name: 'OpenRouter', kind: 'openai' as const, baseUrl: 'https://openrouter.ai/api/v1', models: ['openai/gpt-4o-mini'] },
  { id: 'groq', name: 'Groq', kind: 'openai' as const, baseUrl: 'https://api.groq.com/openai/v1', models: ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'openai/gpt-oss-safeguard-20b', 'qwen/qwen3.8-27b'] },
  { id: 'xai', name: 'xAI', kind: 'openai' as const, baseUrl: 'https://api.x.ai/v1', models: [] },
  { id: 'custom', name: 'Custom endpoint', kind: 'openai' as const, baseUrl: '', models: [] },
];
const KEEP_ALIVE_OPTIONS = [
  { value: '5m', label: '5 minutes (Ollama default)' },
  { value: '30m', label: '30 minutes' },
  { value: '2h', label: '2 hours' },
  { value: '-1', label: 'Keep loaded forever' },
  { value: '0', label: 'Unload right after each reply' },
];
const THINKING_OPTIONS = [
  { value: 'off', label: 'Off (fastest)' },
  { value: 'default', label: 'Model default' },
  { value: 'on', label: 'On' },
] as const;
const CONTEXT_SIZES = [4096, 8192, 16384, 32768, 65536, 131072];
const FONT_SIZES = [13, 14, 15, 16].map(n => ({ value: n, label: `${n}px` }));
const DENSITIES = [{ value: 'compact', label: 'Compact' }, { value: 'comfortable', label: 'Comfortable' }, { value: 'spacious', label: 'Spacious' }] as const;
const SECTION_HINTS: Record<string, string> = {
  general: 'Ollama connection, context and memory defaults. Changes apply immediately and are stored per user.',
  models: 'Default model, model folder, installed local models and GPU memory controls. Everything stays on this machine.',
  cloud: 'Provider keys and models. Keys are stored in the OS keychain and never returned to the window.',
  appearance: 'Theme, density, type size, motion and alignment for this profile.',
  agent: 'Permission and safety policy for tool calls made during agent runs.',
  interface: 'Send key, startup behaviour, confirmations and language.',
  profiles: 'Saved looks and default models. Switch or manage profiles here.',
  voice: 'Microphone, local speech models and listening behaviour for voice mode.',
  about: 'Version and runtime details for this build.',
};

const MOTIONS = [{ value: 'system', label: 'System' }, { value: 'full', label: 'Full' }, { value: 'reduce', label: 'Reduced' }] as const;
const ALIGNS = [{ value: 'right', label: 'Right' }, { value: 'left', label: 'Left' }] as const;

const errorText = (e: unknown, fallback: string) => e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : fallback;

function ollamaUrlProblem(rawInput: string, allowRemote: boolean): string | null {
  const raw = rawInput.trim();
  if (!raw) return 'Enter the Ollama address, for example http://localhost:11434.';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'Ollama address must start with http:// or https://.';
  } catch {
    return 'Enter a full http(s) address.';
  }
  if (!allowRemote && !isLoopbackUrl(raw)) return 'Remote addresses need "Allow remote Ollama" turned on; saving this address will be rejected.';
  return null;
}


function General() {
  const store = useAppStoreApi();
  const { models, providers, capabilities, defaultModel, contextLength, autoFitContext, memoryProfile, contextSafety, thinkingSetting, keepAlive, baseUrl, allowRemote } = useAppStore(useShallow(st => ({
    models: st.models, providers: st.cloud.providers, capabilities: st.capabilities, defaultModel: st.settings.defaultModel ?? '',
    contextLength: st.settings.contextLength, autoFitContext: st.settings.autoFitContext, memoryProfile: st.settings.memoryProfile,
    contextSafety: st.settings.contextSafety,
    thinkingSetting: thinkingSettingOf(st.settings), keepAlive: st.settings.keepAlive,
    baseUrl: st.settings.ollamaBaseUrl, allowRemote: st.settings.allowRemoteOllama,
  })));
  const runningModels = useTelemetry(t => t.running);
  const gpu = useTelemetry(t => t.gpu);
  useTelemetryPolling(true);
  const update = store.getState().updateSettings;
  const [urlDraft, setUrlDraft] = useState(baseUrl);
  useEffect(() => { setUrlDraft(baseUrl); }, [baseUrl]);
  const ctxOptions = [...new Set([...CONTEXT_SIZES, contextLength])]
    .filter(n => n >= MIN_CONTEXT_LENGTH && n <= MAX_CONTEXT_LENGTH)
    .sort((a, b) => a - b);
  const names = models.map(m => m.name);
  const activeModel = defaultModel || names[0] || null;
  const parsedCloud = parseCloudModel(activeModel);
  const cloudProvider = parsedCloud ? providers.find(p => p.id === parsedCloud.providerId) : undefined;
  const caps = activeModel && !parsedCloud ? capabilities[activeModel] : undefined;
  const providerMax = parsedCloud && cloudProvider ? providerMaxContextFor(cloudProvider, parsedCloud.model) : null;
  const running = activeModel ? runningModels.find(r => sameModel(r.name, activeModel)) ?? null : null;
  const assessment = assessContext({
    requested: contextLength,
    modelMax: caps?.maxContextLength,
    providerMax,
    fit: autoFitContext ? caps?.fitContext : null,
    safety: contextSafety,
    running,
    gpu,
    cloud: !!parsedCloud,
    verifyGpu: !parsedCloud && isLoopbackUrl(baseUrl),
  });
  const support = thinkingSupport(caps);
  const thinkingNote = parsedCloud
    ? 'Cloud models follow the provider\u2019s own reasoning behaviour.'
    : caps
      ? !support.supported
        ? 'This model does not support thinking; Off sends no reasoning request.'
        : support.namedLevels.length > 0
          ? `Accepted levels: ${support.namedLevels.join(', ')}${support.canDisable ? ' \u00b7 Off supported' : ' \u00b7 Off falls back to the model default'}${support.defaultLabel ? ` \u00b7 default ${support.defaultLabel}` : ''}.`
          : support.canDisable
            ? `This model accepts thinking on/off${support.defaultLabel ? ` \u00b7 default ${support.defaultLabel}` : ''}.`
            : `This model only enables thinking; Off falls back to its default${support.defaultLabel ? ` (${support.defaultLabel})` : ''}.`
      : null;
  const defaultLabel = support.defaultLabel ? ` (${support.defaultLabel})` : '';
  const urlProblem = ollamaUrlProblem(urlDraft, allowRemote);
  const commitUrl = () => {
    if (urlProblem) return false;
    const next = urlDraft.trim();
    setUrlDraft(next);
    if (next !== baseUrl) update({ ollamaBaseUrl: next });
    return true;
  };
  const toggleRemote = (allow: boolean) => {
    const raw = urlDraft.trim();
    if (!allow && !isLoopbackUrl(raw)) {
      // Never send a combination the core refuses; reset the address and tell the user (CODE-7).
      update({ allowRemoteOllama: false, ollamaBaseUrl: 'http://localhost:11434' });
      setUrlDraft('http://localhost:11434');
      store.getState().pushToast({ message: 'Remote Ollama turned off, so the address was reset to http://localhost:11434.', tone: 'neutral' });
      return;
    }
    const commit = allow && !ollamaUrlProblem(raw, true) && raw !== baseUrl;
    update(commit ? { allowRemoteOllama: allow, ollamaBaseUrl: raw } : { allowRemoteOllama: allow });
  };
  return (
    <>
      <SettingRow wide setting="general.ollamaAddress" htmlFor="set-ollama-url">
        <input
          id="set-ollama-url" className={s.input} value={urlDraft} spellCheck={false} autoComplete="off"
          aria-invalid={urlProblem ? true : undefined}
          onChange={e => setUrlDraft(e.target.value)}
          onBlur={commitUrl}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commitUrl(); } }}
        />
        <Toggle checked={allowRemote} onChange={toggleRemote} label="Allow a remote Ollama address" />
        <span className={s.value}>Allow remote</span>
        {urlProblem && <p className={s.rowWarn} role="status" data-testid="ollama-url-warning">{urlProblem}</p>}
      </SettingRow>
      <SettingRow setting="general.context" htmlFor="set-context">
        <select id="set-context" className={s.select} value={contextLength} onChange={e => update({ contextLength: Number(e.target.value) })}>
          {ctxOptions.map(n => <option key={n} value={n}>{n.toLocaleString('en-US')} tokens</option>)}
        </select>
        <span className={s.rowMeta} data-testid="context-effective">{contextCapSummary(assessment.cap)}</span>
        {assessment.tier !== 'safe' && (
          <span className={s.rowMeta} data-testid="context-tier">{contextTierLabel(assessment.tier)}</span>
        )}
        {assessment.warnings.length > 0 && (
          <p className={s.rowWarn} role="status" data-testid="context-warning">{assessment.warnings.join(' ')}</p>
        )}
      </SettingRow>
      <SettingRow setting="general.autoFit" htmlFor="set-auto-fit">
        <Toggle id="set-auto-fit" checked={autoFitContext} onChange={v => update({ autoFitContext: v })} label="Auto context (fits VRAM)" />
        <span className={s.rowMeta}>{autoFitContext ? 'Effective context can be capped below the ceiling by free VRAM.' : 'Manual ceiling only (model/provider limits still apply).'}</span>
      </SettingRow>
      <SettingRow setting="general.thinking" htmlFor="set-thinking">
        <select id="set-thinking" className={s.select} value={thinkingSetting} onChange={e => update({ thinkingSetting: e.target.value })}>
          {!THINKING_OPTIONS.some(o => o.value === thinkingSetting) && <option value={thinkingSetting}>{thinkingSetting}</option>}
          {THINKING_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.value === 'default' ? `Model default${defaultLabel}` : o.label}</option>)}
        </select>
        {thinkingNote && <span className={s.rowMeta} data-testid="thinking-model-note">{thinkingNote}</span>}
      </SettingRow>
      <SettingRow setting="general.keepAlive" htmlFor="set-keepalive">
        <select id="set-keepalive" className={s.select} value={keepAlive} onChange={e => update({ keepAlive: e.target.value })}>
          {!KEEP_ALIVE_OPTIONS.some(o => o.value === keepAlive) && <option value={keepAlive}>{keepAlive}</option>}
          {KEEP_ALIVE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </SettingRow>
      <SettingRow setting="general.memoryProfile" htmlFor="set-memory-profile">
        <select id="set-memory-profile" className={s.select} value={memoryProfile} onChange={e => update({ memoryProfile: e.target.value })}>
          <option value="low">Low memory</option>
          <option value="balanced">Balanced (recommended)</option>
          <option value="keep">Keep loaded</option>
        </select>
      </SettingRow>
    </>
  );
}

function Models() {
  const store = useAppStoreApi();
  const { models, providers, defaultModel, modelRoot } = useAppStore(useShallow(st => ({
    models: st.models, providers: st.cloud.providers,
    defaultModel: st.settings.defaultModel ?? '', modelRoot: st.settings.modelRoot,
  })));
  const update = store.getState().updateSettings;
  const [defaultRoot, setDefaultRoot] = useState<string | null>(null);
  useEffect(() => { void commands.defaultModelRoot().then(setDefaultRoot, () => setDefaultRoot(null)); }, []);
  const busy = useAppStore(st => Object.values(st.streams).some(stream => stream.status === 'streaming' || stream.status === 'stopping'));
  const [freeBusy, setFreeBusy] = useState(false);
  const [freeNote, setFreeNote] = useState<string | null>(null);
  const names = models.map(m => m.name);
  const cloudModels = providers.filter(p => providerReady(p)).flatMap(p => p.models.map(m => ({ id: cloudModelId(p.id, m), label: `${p.name} \u00b7 ${m}` })));
  const known = new Set([...names, ...cloudModels.map(c => c.id)]);
  const freeMemory = async () => {
    setFreeBusy(true);
    setFreeNote(null);
    try {
      const freed = await commands.freeGpuMemory();
      setFreeNote(freed.length ? `Unloaded ${freed.join(', ')}` : 'No models were loaded');
    } catch (e) {
      setFreeNote(errorText(e, 'Could not free GPU memory'));
    } finally {
      setFreeBusy(false);
    }
  };
  return (
    <>
      <SettingRow setting="general.defaultModel" htmlFor="set-default-model">
        <select id="set-default-model" className={s.select} value={defaultModel} onChange={e => update({ defaultModel: e.target.value || null })}>
          <option value="">First installed model</option>
          {defaultModel && !known.has(defaultModel) && <option value={defaultModel}>{defaultModel} (not installed)</option>}
          {names.length > 0 && <optgroup label="On this machine">{names.map(n => <option key={n} value={n}>{n}</option>)}</optgroup>}
          {cloudModels.length > 0 && <optgroup label="Cloud">{cloudModels.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</optgroup>}
        </select>
      </SettingRow>
      <SettingRow wide setting="general.modelRoot" htmlFor="set-model-root">
        <input
          id="set-model-root" className={s.input} value={modelRoot} spellCheck={false} autoComplete="off"
          placeholder={defaultRoot ?? DEFAULT_MODEL_ROOT} onChange={e => update({ modelRoot: e.target.value })}
        />
        {!modelRoot && defaultRoot && <Button size="sm" icon="refresh" onClick={() => update({ modelRoot: defaultRoot })}>Use default path</Button>}
      </SettingRow>
      <SettingRow wide setting="models.manager">
        <div className={s.inline}>
          <Button size="sm" variant="ghost" icon="x" disabled={freeBusy || busy} title={busy ? 'Stop the active reply or agent run first' : undefined} onClick={() => void freeMemory()}>{freeBusy ? 'Freeing…' : 'Free GPU memory'}</Button>
          {freeNote && <span className={s.rowMeta} role="status">{freeNote}</span>}
        </div>
      </SettingRow>
      <ModelsPanel />
    </>
  );
}

function Cloud() {
  const store = useAppStoreApi();
  const providers = useAppStore(st => st.cloud.providers);
  const addProvider = useAppStore(st => st.addCloudProvider);
  const updateProvider = useAppStore(st => st.updateCloudProvider);
  const [presetId, setPresetId] = useState('openai');
  const [guideOpen, setGuideOpen] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const count = useRef(providers.length);
  const synced = useRef('');
  useEffect(() => {
    if (providers.length > count.current) {
      const inputs = document.querySelectorAll<HTMLInputElement>('[data-provider-name]');
      inputs[inputs.length - 1]?.focus();
    }
    count.current = providers.length;
  }, [providers.length]);
  useEffect(() => {
    if (providers.length === 0) return;
    const snapshot = new Map(providers.map(p => [p.id, `${p.kind}\u0000${p.baseUrl}\u0000${p.models.join('\u0001')}`]));
    const sig = providers.map(p => `${p.id}\u0000${snapshot.get(p.id)}`).join('\u0002');
    if (synced.current === sig) return;
    synced.current = sig;
    const inputs: CloudProviderInput[] = providers.map(p => ({
      id: p.id, name: p.name, kind: p.kind, baseUrl: p.baseUrl, models: p.models, discover: false,
    }));
    let live = true;
    void commands.providerCatalog(inputs).then(res => {
      if (!live) return;
      for (const cp of res.providers) {
        if (cp.kind === 'ollama') continue;
        const contextByModel = contextByModelFromCatalog(cp);
        if (Object.keys(contextByModel).length === 0) continue;
        // Ignore metadata for a provider whose endpoint, kind or model list changed while resolving.
        const current = store.getState().cloud.providers.find(p => p.id === cp.id);
        if (!current) continue;
        const currentSig = `${current.kind}\u0000${current.baseUrl}\u0000${current.models.join('\u0001')}`;
        if (snapshot.get(cp.id) !== currentSig) continue;
        const prev = current.contextByModel ?? {};
        const same = Object.keys(contextByModel).length === Object.keys(prev).length
          && Object.entries(contextByModel).every(([model, max]) => prev[model] === max);
        if (!same) updateProvider(cp.id, { contextByModel });
      }
    }).catch(() => { /* metadata is optional; fetching models still works */ });
    return () => { live = false; };
  }, [providers, updateProvider, store]);
  return (
    <>
      <SettingRow wide setting="cloud.add">
        <div className={s.inline}>
          <select className={s.select} value={presetId} onChange={e => setPresetId(e.target.value)} aria-label="Provider preset">
            {CLOUD_PRESETS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <Button
            size="sm" variant={providers.length === 0 ? 'primary' : 'secondary'} icon="plus"
            onClick={() => {
              const p = CLOUD_PRESETS.find(x => x.id === presetId)!;
              const id = addProvider({ name: p.name, kind: p.kind, baseUrl: p.baseUrl, models: p.models });
              setExpanded(prev => ({ ...prev, [id]: true }));
            }}
          >Add</Button>
        </div>
      </SettingRow>
      {providers.length === 0 && (
        <SettingRow setting="cloud.none">
          <span className={s.value}>Local models only</span>
        </SettingRow>
      )}
      {providers.length > 0 && (
        <div className={s.cloudList}>
          {providers.map(p => (
            <CloudCard
              key={p.id}
              provider={p}
              open={!!expanded[p.id]}
              onToggle={() => setExpanded(prev => ({ ...prev, [p.id]: !prev[p.id] }))}
            />
          ))}
        </div>
      )}
      <div className={`${s.cloudField} ${s.guideWrap}`}>
        <div className={s.inline}>
          <Button
            size="sm" variant="ghost" aria-expanded={guideOpen} aria-controls="provider-guide"
            onClick={() => setGuideOpen(v => !v)}
          >Provider guide</Button>
          <span className={s.cloudHint}>Where each key comes from. Verified {PROVIDER_GUIDE_VERIFIED}.</span>
        </div>
        <Foldout open={guideOpen} id="provider-guide" className={s.guideFold} contentClassName={s.cloudGuide}>
          {PROVIDER_GUIDE.map(g => (
            <div key={g.name} className={s.cloudGuideRow}>
              <strong>{g.name}</strong>
              <span className={s.cloudHint}>{g.baseUrl}</span>
              <span>{`Key ${g.keyHint} \u00b7 ${g.auth}`}</span>
              <span className={s.cloudHint}>{g.free}</span>
              {g.keyUrl && (
                <Button size="sm" variant="ghost" onClick={() => void openExternal(g.keyUrl)}>Create key</Button>
              )}
            </div>
          ))}
        </Foldout>
      </div>
      <SettingRow setting="cloud.tools">
        <Chip icon="cloud" tone="warn">Text only</Chip>
      </SettingRow>
    </>
  );
}

function CloudCard({ provider: p, open, onToggle }: { provider: CloudProvider; open: boolean; onToggle: () => void }) {
  const update = useAppStore(st => st.updateCloudProvider);
  const remove = useAppStore(st => st.removeCloudProvider);
  const setCloudKey = useAppStore(st => st.setCloudKey);
  const [models, setModels] = useState(p.models.join('\n'));
  const modelsRef = useRef(models);
  modelsRef.current = models;
  const [key, setKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedSeq, setSavedSeq] = useState(0);
  const [fetching, setFetching] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const api = useAppStoreApi();
  const patch = (v: Partial<CloudProvider>) => update(p.id, v);
  const saveKey = async () => {
    if (!key.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await setCloudKey(p.id, key);
      setKey('');
      setSavedSeq(n => n + 1);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Could not save the key to the OS keychain.');
    } finally {
      setSaving(false);
    }
  };
  const forgetKey = async () => {
    const ok = await api.getState().requestConfirm({
      title: `Forget ${p.name} key?`,
      body: 'The API key is removed from the OS keychain. Saved models stay, but requests to this provider fail until you add a key again.',
      confirmLabel: 'Forget', danger: true, hold: true,
    });
    if (!ok) return;
    setError(null);
    try { await setCloudKey(p.id, ''); } catch { setError('Could not remove the key from the OS keychain.'); }
  };
  const removeProvider = async () => {
    const ok = await api.getState().requestConfirm({
      title: `Remove ${p.name}?`,
      body: 'This removes the provider from Slate and deletes its stored API key from the OS keychain. This cannot be undone.',
      confirmLabel: 'Remove', danger: true, hold: true,
    });
    if (!ok) return;
    await remove(p.id);
  };
  const localServer = isLoopbackUrl(p.baseUrl);
  const ready = providerReady(p);
  const fetchModels = async () => {
    if (!ready || fetching) return;
    setFetching(true);
    setNote(null);
    const startKind = p.kind;
    const startUrl = p.baseUrl;
    const startProviderModels = p.models.join('\n');
    const startText = modelsRef.current;
    const failureText = (kind?: string, message?: string) => {
      const lower = (message ?? '').toLowerCase();
      if (lower.includes('no api key')) return 'Save a key first';
      if (kind === 'Secret') return 'Key rejected by the provider';
      if (kind === 'Config') return 'No model list at this endpoint';
      if (kind === 'PermissionDenied') return 'This endpoint needs https';
      if (lower.includes('rejected') || lower.includes('api key')) return 'Key rejected by the provider';
      if (lower.includes('no model list') || lower.includes('no such endpoint')) return 'No model list at this endpoint';
      if (lower.includes('https')) return 'This endpoint needs https';
      return 'Could not reach the provider';
    };
    try {
      const input: CloudProviderInput = {
        id: p.id, name: p.name, kind: p.kind, baseUrl: p.baseUrl, models: [], discover: true,
      };
      const catalog = await commands.providerCatalog([input]);
      const provider = catalog.providers.find(x => x.id === p.id);
      if (provider?.error) {
        setNote({ ok: false, text: failureText(undefined, provider.error) });
        return;
      }
      const models = provider?.models ?? [];
      const list = models.map(m => m.providerModelId);
      const contextByModel = provider ? contextByModelFromCatalog(provider) : {};
      // Discard a response whose endpoint/kind/models changed while the request was in flight.
      const current = api.getState().cloud.providers.find(x => x.id === p.id);
      if (!current || current.kind !== startKind || current.baseUrl !== startUrl
        || current.models.join('\n') !== startProviderModels || modelsRef.current !== startText) return;
      patch({ models: list, contextByModel });
      setModels(list.join('\n'));
      setNote({ ok: true, text: list.length === 1 ? '1 model fetched' : `${list.length} models fetched` });
    } catch (e) {
      const err = e as { kind?: string; message?: string } | null;
      setNote({ ok: false, text: failureText(err?.kind, err?.message) });
    } finally {
      setFetching(false);
    }
  };
  const bodyId = `cloud-card-${p.id}`;
  const kindLabel = p.kind === 'anthropic' ? 'Anthropic' : 'OpenAI-compatible';
  const modelCount = p.models.length === 1 ? '1 model' : `${p.models.length} models`;
  return (
    <div className={s.cloudCard} data-open={open ? '' : undefined}>
      <button
        type="button"
        className={s.cloudSummary}
        data-testid="cloud-provider-toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
      >
        <span className={s.cloudSummaryMain}>
          <span className={s.cloudName}>{p.name.trim() || 'Untitled provider'}</span>
          <span className={s.cloudKind}>{kindLabel}</span>
        </span>
        <span className={s.cloudSummaryMeta}>
          {p.hasKey
            ? <Chip iconNode={<AnimatedIcon name="status-done" size={12} play={savedSeq || undefined} />} tone="ok">{`Saved${p.hint ? ` \u00b7\u00b7\u00b7\u00b7${p.hint}` : ''}`}</Chip>
            : localServer
              ? <Chip icon="check" tone="ok">Optional</Chip>
              : <Chip icon="cloud-off" tone="warn">Missing</Chip>}
          <span className={s.cloudCount}>{modelCount}</span>
          <Icon name="chevron-down" size={14} className={s.cloudChevron} />
        </span>
      </button>
      <Foldout open={open} id={bodyId}>
        <div className={s.cloudBody}>
          <div className={s.cloudHead}>
            <input data-provider-name className={s.input} value={p.name} aria-label="Provider name" onChange={e => patch({ name: e.target.value })} />
            <select className={s.select} value={p.kind} aria-label="Provider API" onChange={e => patch({ kind: e.target.value === 'anthropic' ? 'anthropic' : 'openai', contextByModel: undefined })}>
              <option value="openai">OpenAI-compatible</option>
              <option value="anthropic">Anthropic</option>
            </select>
          </div>
          <div className={s.cloudField}>
            <span className={s.cloudLabel}>API key</span>
            <div className={s.inline}>
              <input
                className={s.input} type={showKey ? 'text' : 'password'} value={key} spellCheck={false} autoComplete="off"
                placeholder={p.hasKey ? 'Replace key' : p.kind === 'anthropic' ? 'sk-ant-\u2026' : 'sk-\u2026'}
                onChange={e => setKey(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') void saveKey(); }}
                aria-label={`${p.name} API key`}
              />
              <Button
                size="sm" variant="ghost"
                aria-label={showKey ? 'Hide key' : 'Show key'}
                title={showKey ? 'Hide key' : 'Show key'}
                onClick={() => setShowKey(v => !v)}
              ><AnimatedIcon name="eye-toggle" size={14} state={showKey ? 'shown' : 'hidden'} /></Button>
            </div>
            {error && <p className={s.cloudNote} role="alert">{error}</p>}
          </div>
          <label className={s.cloudField}>
            <span className={s.cloudLabel}>Base URL</span>
            <input
              className={s.input} value={p.baseUrl} spellCheck={false} autoComplete="off"
              placeholder="https://api.openai.com/v1"
              onChange={e => { patch({ baseUrl: e.target.value, contextByModel: undefined }); setNote(null); }}
            />
          </label>
          <div className={s.cloudField}>
            <div className={s.cloudFieldRow}>
              <span className={s.cloudLabel}>Models <span className={s.cloudHint}>one per line</span></span>
              <Button
                size="sm" variant="ghost" onClick={() => void fetchModels()}
                disabled={!ready || fetching}
                aria-label="Fetch models from provider"
                title={ready ? 'Ask the provider for its model ids' : 'Save a key first'}
              >{fetching ? 'Fetching\u2026' : 'Fetch models'}</Button>
            </div>
            <textarea
              className={s.textarea} rows={3} value={models} spellCheck={false}
              onChange={e => { setModels(e.target.value); setNote(null); }}
              onBlur={() => patch({ models: models.split('\n').map(v => v.trim()).filter(Boolean) })}
              aria-label={`${p.name} models`}
            />
            {(() => {
              const known = p.models
                .map(model => ({ model, max: providerMaxContextFor(p, model) }))
                .filter((item): item is { model: string; max: number } => typeof item.max === 'number');
              if (known.length === 0) return null;
              const shown = known.slice(0, 3).map(item => `${item.model} ${ctxLabel(item.max)}`).join(' \u00b7 ');
              return (
                <span className={s.cloudHint} data-testid="cloud-model-context">
                  Max context: {shown}{known.length > 3 ? ` \u00b7 +${known.length - 3} more` : ''}
                </span>
              );
            })()}
            {note && <p className={s.cloudNote} role={note.ok ? undefined : 'alert'}>{note.text}</p>}
          </div>
          <p className={s.cloudNote}>The key is stored in the OS keychain and read by Slate's Rust core when a turn starts. It is never written to this app's storage or returned to the window.</p>
        </div>
        <div className={s.cloudActions}>
          {p.hasKey && <Button size="sm" variant="ghost" icon="trash" onClick={() => void forgetKey()}>Forget</Button>}
          <Button size="sm" variant="ghost" icon="trash" className={s.cloudRemove} aria-label={`Remove ${p.name}`} onClick={() => void removeProvider()}>Remove</Button>
          <Button size="sm" variant={key.trim() ? 'primary' : 'secondary'} className={s.cloudSave} onClick={() => void saveKey()} disabled={!key.trim() || saving}>
            <AnimatedIcon name="saved" size={14} play={savedSeq || undefined} />Save
          </Button>
        </div>
      </Foldout>
    </div>
  );
}

function Appearance() {
  const store = useAppStoreApi();
  const a = useAppStore(st => st.settings.appearance);
  const painted = useResolvedTheme();
  const resolved = a.followSystem ? painted : (a.theme as typeof painted);
  const resolvedLabel = THEMES.find(t => t.id === resolved)?.label ?? resolved;
  const set = store.getState().setAppearance;
  const themeRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const activeThemeIndex = Math.max(0, THEMES.findIndex(t => t.id === resolved));
  const moveTheme = (to: number) => {
    const n = (to + THEMES.length) % THEMES.length;
    const next = THEMES[n]!;
    set({ theme: next.id, followSystem: false });
    themeRefs.current[n]?.focus();
  };
  const onThemesKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const map: Record<string, number> = {
      ArrowRight: activeThemeIndex + 1, ArrowDown: activeThemeIndex + 1,
      ArrowLeft: activeThemeIndex - 1, ArrowUp: activeThemeIndex - 1,
      Home: 0, End: THEMES.length - 1,
    };
    const to = map[e.key];
    if (to === undefined) return;
    e.preventDefault();
    moveTheme(to);
  };
  return (
    <>
      <SettingRow setting="appearance.theme">
        <div className={s.themes} role="radiogroup" aria-label="Theme" onKeyDown={onThemesKeyDown}>
          {THEMES.map((t, i) => (
            <button
              key={t.id} type="button" role="radio" aria-checked={resolved === t.id} className={s.theme}
              ref={el => { themeRefs.current[i] = el; }}
              tabIndex={resolved === t.id ? 0 : -1}
              data-tone={t.tone} onClick={e => { rememberThemeOrigin(e.currentTarget); set({ theme: t.id, followSystem: false }); }}
              style={{ '--sw-canvas': t.swatch.canvas, '--sw-sidebar': t.swatch.sidebar, '--sw-rail': t.swatch.rail, '--sw-ink': t.swatch.ink, '--sw-line': t.swatch.line } as React.CSSProperties}
            >
              <span className={s.swatch} aria-hidden="true"><span className={s.swRail} /><span className={s.swSide} /><span className={s.swInk} /></span>
              <span className={s.themeName}>{t.label}</span>
            </button>
          ))}
        </div>
      </SettingRow>
      <SettingRow setting="appearance.followSystem">
        <span className={s.value}>{a.followSystem ? `Following system · ${resolvedLabel}` : 'Manual'}</span>
        <Toggle checked={a.followSystem} onChange={v => set({ followSystem: v })} label="Follow system appearance" />
      </SettingRow>
      <SettingRow setting="appearance.fontSize">
        <Segmented label="Font size" value={a.fontSize} options={FONT_SIZES} onChange={v => set({ fontSize: v })} />
      </SettingRow>
      <SettingRow setting="appearance.density">
        <Segmented label="Density" value={a.density as 'compact' | 'comfortable' | 'spacious'} options={DENSITIES} onChange={v => set({ density: v })} />
      </SettingRow>
      <SettingRow setting="appearance.motion">
        <Segmented label="Motion" value={a.reduceMotion as 'system' | 'full' | 'reduce'} options={MOTIONS} onChange={v => set({ reduceMotion: v })} />
      </SettingRow>
      <SettingRow setting="appearance.align">
        <Segmented label="Message alignment" value={a.userAlign as 'right' | 'left'} options={ALIGNS} onChange={v => set({ userAlign: v })} />
      </SettingRow>
    </>
  );
}

const AGENT_ROLE_FIELDS: readonly { key: 'chat' | 'tool' | 'router' | 'vision' | 'embeddings'; label: string; auto: string }[] = [
  { key: 'chat', label: 'Chat role', auto: 'Active chat model' },
  { key: 'tool', label: 'Tool caller role', auto: 'Auto (slate-unified or tools-capable)' },
  { key: 'router', label: 'Router role', auto: 'Auto (slate-router when installed)' },
  { key: 'vision', label: 'Vision role', auto: 'Auto (slate-unified or vision model)' },
  { key: 'embeddings', label: 'Embeddings role', auto: 'Auto (embedding model)' },
];
const DEFAULT_AGENT_ROLES: ModelRoles = { mode: 'auto', chat: null, tool: null, router: null, vision: null, embeddings: null };

function Agent() {
  const store = useAppStoreApi();
  const { reads, edits, shell, allowlist, outside, steps, modelRoles } = useAppStore(useShallow(st => ({
    reads: st.settings.autoApproveReads, edits: st.settings.autoApproveEdits, shell: st.settings.autoApproveShell,
    allowlist: st.settings.shellAllowlist, outside: st.settings.allowOutsideWorkspace, steps: st.settings.maxToolSteps,
    modelRoles: st.settings.modelRoles ?? null,
  })));
  const models = useAppStore(st => st.models);
  const update = store.getState().updateSettings;
  const [list, setList] = useState(allowlist.join('\n'));
  const [stepsDraft, setStepsDraft] = useState(String(steps));
  // CODE-107: persistent "Always" permissions can be seen and taken back here.
  const [always, setAlways] = useState<AlwaysApproval[] | null>(null);
  const [alwaysError, setAlwaysError] = useState<string | null>(null);
  const reloadAlways = async () => {
    try {
      setAlways(await commands.listAlwaysApprovals());
      setAlwaysError(null);
    } catch (e) {
      setAlwaysError(e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not load remembered permissions');
    }
  };
  useEffect(() => { void reloadAlways(); }, []);
  useEffect(() => { setStepsDraft(String(steps)); }, [steps]);
  const removeAlways = async (a: AlwaysApproval) => {
    try {
      await commands.removeAlwaysApproval(a.tool, a.target);
      setAlways(prev => prev ? prev.filter(x => !(x.tool === a.tool && x.target === a.target)) : prev);
      setAlwaysError(null);
    } catch (e) {
      setAlwaysError(e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not remove that permission');
    }
  };
  const clearAlways = async () => {
    const ok = await store.getState().requestConfirm({
      title: 'Remove all remembered permissions?',
      body: 'Slate will ask again before opening those apps, paths or creating those folders.',
      confirmLabel: 'Remove all', danger: true,
    });
    if (!ok) return;
    try {
      await commands.clearAlwaysApprovals();
      setAlways([]);
      setAlwaysError(null);
    } catch (e) {
      setAlwaysError(e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not clear remembered permissions');
    }
  };
  const commitSteps = () => {
    const trimmed = stepsDraft.trim();
    const n = Number(trimmed);
    if (!trimmed || !Number.isFinite(n)) { setStepsDraft(String(steps)); return; }
    const next = Math.max(1, Math.min(200, Math.round(n)));
    setStepsDraft(String(next));
    if (next !== steps) update({ maxToolSteps: next });
  };
  const roles = modelRoles ?? DEFAULT_AGENT_ROLES;
  const roleNames = Array.from(new Set(models.map(m => m.name)));
  const setRoles = (patch: Partial<ModelRoles>) => update({ modelRoles: { ...roles, ...patch } });
  const setRole = (key: typeof AGENT_ROLE_FIELDS[number]['key'], value: string) =>
    setRoles({ [key]: value.trim() ? value : null } as Partial<ModelRoles>);
  return (
    <>
      <SettingRow setting="agent.reads">
        <Toggle checked={reads} onChange={v => update({ autoApproveReads: v })} label="Auto-approve reads" />
      </SettingRow>
      <SettingRow setting="agent.edits">
        <Toggle checked={edits} onChange={v => update({ autoApproveEdits: v })} label="Auto-approve edits" />
      </SettingRow>
      <SettingRow setting="agent.shell">
        <Toggle checked={shell} onChange={v => update({ autoApproveShell: v })} label="Auto-approve shell commands" />
      </SettingRow>
      <SettingRow wide setting="agent.allowlist">
        <textarea
          className={s.textarea} value={list} spellCheck={false} rows={4}
          onChange={e => setList(e.target.value)}
          onBlur={() => update({ shellAllowlist: list.split('\n').map(v => v.trim()).filter(Boolean) })}
          aria-label="Shell allowlist"
        />
      </SettingRow>
      <SettingRow setting="agent.outside">
        <Toggle checked={outside} onChange={v => update({ allowOutsideWorkspace: v })} label="Allow access outside the workspace" />
      </SettingRow>
      <SettingRow setting="agent.steps" htmlFor="set-steps">
        <input
          id="set-steps" className={s.input} type="text" inputMode="numeric" value={stepsDraft}
          onChange={e => setStepsDraft(e.target.value)}
          onBlur={commitSteps}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commitSteps(); e.currentTarget.blur(); } }}
        />
      </SettingRow>
      <SettingRow wide label="Remembered Always permissions" hint="Actions you chose Always for are remembered across restarts. Remove one to be asked again next time.">
        <div className={s.inline} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          {always === null && !alwaysError && <span className={s.rowMeta}>Loading…</span>}
          {always !== null && always.length === 0 && <span className={s.rowMeta}>No remembered permissions.</span>}
          {always?.map(a => (
            <div key={`${a.tool}:${a.target}`} className={s.inline} style={{ justifyContent: 'space-between' }}>
              <span className={s.rowMeta}><code>{a.tool}</code> · <code>{a.target}</code></span>
              <Button size="sm" variant="ghost" icon="trash" onClick={() => void removeAlways(a)} aria-label={`Remove permission ${a.tool} ${a.target}`}>Remove</Button>
            </div>
          ))}
          {alwaysError && (
            <span className={s.rowMeta} role="alert">
              {alwaysError}
              <Button size="sm" variant="ghost" icon="refresh" onClick={() => void reloadAlways()}>Retry</Button>
            </span>
          )}
          {always && always.length > 1 && (
            <div><Button size="sm" variant="ghost" icon="trash" onClick={() => void clearAlways()}>Remove all</Button></div>
          )}
        </div>
      </SettingRow>
      <SettingRow wide setting="agent.modelRoles">
        <div className={s.inline}>
          <Segmented
            label="Model roles mode" value={roles.mode}
            options={[{ value: 'auto', label: 'Auto' }, { value: 'manual', label: 'Manual' }] as const}
            onChange={v => setRoles({ mode: v })}
          />
          <span className={s.rowMeta}>
            {roles.mode === 'auto'
              ? 'Installed models are matched to each role; explicit slots apply in Manual.'
              : 'Only the assigned slots are used; empty helper slots stay off.'}
          </span>
        </div>
        <div className={s.inline}>
          {AGENT_ROLE_FIELDS.map(field => {
            const value = roles[field.key] ?? '';
            const known = !value || roleNames.includes(value);
            return (
              <label key={field.key} className={s.inline} style={{ width: 'auto' }}>
                <span className={s.value}>{field.label}</span>
                <select
                  className={s.select} aria-label={field.label} value={value}
                  onChange={e => setRole(field.key, e.target.value)}
                >
                  <option value="">{field.auto}</option>
                  {!known && <option value={value}>{value} (not installed)</option>}
                  {roleNames.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
              </label>
            );
          })}
        </div>
      </SettingRow>
    </>
  );
}

function Interface() {
  const store = useAppStoreApi();
  const ui = useAppStore(st => st.settings.ui);
  const update = store.getState().updateSettings;
  return (
    <>
      <SettingRow setting="interface.sendKey">
        <Segmented
          label="Send key" value={ui.sendKey as 'enter' | 'ctrlEnter'}
          options={[{ value: 'enter', label: 'Enter' }, { value: 'ctrlEnter', label: formatCombo('Mod+Enter') }] as const}
          onChange={v => update({ ui: { sendKey: v } })}
        />
      </SettingRow>
      <SettingRow setting="interface.startup">
        <Segmented
          label="Startup" value={ui.startup as 'restoreLast' | 'newSession'}
          options={[{ value: 'restoreLast', label: 'Restore last' }, { value: 'newSession', label: 'New session' }] as const}
          onChange={v => update({ ui: { startup: v } })}
        />
      </SettingRow>
      <SettingRow setting="interface.confirm">
        <Toggle checked={ui.confirmDestructive} onChange={v => update({ ui: { confirmDestructive: v } })} label="Confirm destructive actions" />
      </SettingRow>
      <SettingRow setting="interface.hints">
        <Toggle checked={ui.showHints} onChange={v => update({ ui: { showHints: v } })} label="Show hints" />
      </SettingRow>
      <SettingRow setting="interface.language" htmlFor="set-language">
        <select id="set-language" className={s.select} value={ui.language} onChange={e => update({ ui: { language: e.target.value } })}>
          <option value="en">English</option>
          <option value="de">Deutsch</option>
          <option value="fr">Français</option>
          <option value="ar">العربية</option>
        </select>
      </SettingRow>
    </>
  );
}

function Profiles() {
  const store = useAppStoreApi();
  const { profiles, activeId } = useProfiles();
  const [name, setName] = useState('');
  const removeProfile = async (id: string, label: string) => {
    const ok = await store.getState().requestConfirm({
      title: `Delete profile "${label}"?`,
      body: 'The saved profile and its look settings are removed from this computer. This cannot be undone.',
      confirmLabel: 'Delete', danger: true, hold: true,
    });
    if (ok) deleteProfile(id, store);
  };
  return (
    <>
      <SettingRow wide setting="profiles.create">
        <div className={s.inline}>
          <input className={s.input} value={name} onChange={e => setName(e.target.value)} placeholder="Work, Personal, Research…" maxLength={32} aria-label="New profile name" />
          <Button size="sm" variant="primary" icon="plus" disabled={!name.trim()} onClick={() => { createProfile(name, store); setName(''); }}>Create</Button>
        </div>
      </SettingRow>
      {profiles.map(p => (
        <SettingRow key={p.id} label={<span className={s.profileIdentity}><ProfileAvatar profile={p} /><span>{p.name}</span></span>} hint={`${THEMES.find(t => t.id === p.theme)?.label ?? p.theme} · ${p.density} · ${p.fontSize}px · ${p.defaultModel ? modelLabel(store.getState(), p.defaultModel) : 'first installed model'}`}>
          <ProfileIconActions profile={p} />
          <span className={s.value}>{p.id === activeId ? 'Active' : ''}</span>
          {p.id !== activeId && <Button size="sm" icon="arrow-right" onClick={() => applyProfile(p.id, store)}>Switch</Button>}
          <Button size="sm" variant="ghost" icon="trash" disabled={profiles.length <= 1} aria-label={`Delete profile ${p.name}`} onClick={() => void removeProfile(p.id, p.name)} />
        </SettingRow>
      ))}
    </>
  );
}

/** Per-profile icon upload/remove controls (stored locally beside the profile look). */
function ProfileIconActions({ profile }: { profile: Profile }) {
  const store = useAppStoreApi();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      setProfileAvatar(profile.id, await readProfileAvatar(file));
    } catch (err) {
      store.getState().pushToast({ message: err instanceof Error ? err.message : 'Could not use that image.', tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <input
        ref={inputRef} type="file" accept={AVATAR_ACCEPT} hidden
        aria-label={`Upload icon for ${profile.name}`}
        onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; void pick(file); }}
      />
      <Button size="sm" variant="ghost" icon="upload" disabled={busy} aria-label={`Change icon for ${profile.name}`} onClick={() => inputRef.current?.click()}>Icon</Button>
      {profile.avatar && (
        <Button size="sm" variant="ghost" icon="trash" aria-label={`Remove icon for ${profile.name}`} onClick={() => setProfileAvatar(profile.id, null)}>Remove icon</Button>
      )}
    </>
  );
}

const VOICE_STT_ENGINES = [{ value: 'parakeet', label: 'Local Parakeet Ultra ONNX' }] as const;
const VOICE_TTS_ENGINES = [{ value: 'chatterbox', label: 'Local Chatterbox Nano v2 ONNX' }] as const;
const VOICE_STYLES = [{ value: 'orb', label: 'Orb' }, { value: 'wave', label: 'Wave' }, { value: 'pillars', label: 'Pillars' }] as const;

function Voice() {
  const store = useAppStoreApi();
  const v = useAppStore(st => st.settings.voice);
  const update = store.getState().updateSettings;
  const [inputs, setInputs] = useState<VoiceDevice[] | null>(null);
  const [outputs, setOutputs] = useState<VoiceDevice[] | null>(null);
  const [devicesFailed, setDevicesFailed] = useState(false);
  const [catalog, setCatalog] = useState<LocalModelDescriptor[] | null>(null);
  const [catalogErrors, setCatalogErrors] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    void Promise.allSettled([commands.voiceListInputDevices(), commands.voiceListOutputDevices()]).then(([nextInputs, nextOutputs]) => {
      if (cancelled) return;
      if (nextInputs.status === 'fulfilled') setInputs(nextInputs.value);
      else { setInputs([]); setDevicesFailed(true); }
      if (nextOutputs.status === 'fulfilled') setOutputs(nextOutputs.value);
      else { setOutputs([]); setDevicesFailed(true); }
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void commands.modelCatalog(false).then(
      res => { if (!cancelled) { setCatalog(res.models); setCatalogErrors(res.errors); } },
      e => { if (!cancelled) { setCatalog([]); setCatalogErrors([e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not scan the model folder']); } },
    );
    return () => { cancelled = true; };
  }, [v.sttEngine, v.ttsEngine, v.voiceId]);

  const gain = Math.min(4, Math.max(0, v.micGain ?? 1));
  const sensitivity = Math.min(1, Math.max(0, v.vadSensitivity ?? 0.5));
  const inputList = inputs ?? [];
  const outputList = outputs ?? [];
  const inputKnown = inputList.some(d => d.id === (v.inputDeviceId ?? ''));
  const outputKnown = outputList.some(d => d.id === (v.outputDeviceId ?? ''));
  const sttModels = (catalog ?? []).filter(m => m.roles.includes('stt'));
  const ttsModels = (catalog ?? []).filter(m => m.roles.includes('tts'));
  const sttModelKnown = sttModels.some(m => m.id === (v.sttModel ?? ''));
  const ttsVoiceKnown = ttsModels.some(m => m.id === (v.voiceId ?? ''));

  const deviceMeta = (list: VoiceDevice[] | null, kind: 'input' | 'output') => {
    if (list === null) return 'Loading audio devices…';
    if (list.length === 0) {
      return devicesFailed
        ? 'Could not list audio devices; system default will be used.'
        : `No ${kind === 'input' ? 'microphones' : 'speakers'} found; system default will be used.`;
    }
    const noun = kind === 'input' ? 'microphone' : 'speaker';
    return `${list.length} ${noun}${list.length === 1 ? '' : 's'} available.`;
  };

  return (
    <>
      <SettingRow wide setting="voice.mode">
        <div className={s.inline}>
          <Button
            size="sm"
            variant="primary"
            icon="mic"
            onClick={() => {
              useMainView.getState().setView('chat');
              openVoiceStage(store);
            }}
          >Open voice mode</Button>
          <span className={s.value}>Ctrl+M</span>
        </div>
      </SettingRow>
      <SettingRow wide setting="voice.inputDevice" htmlFor="set-voice-input">
        <select
          id="set-voice-input" className={s.select} value={v.inputDeviceId ?? ''}
          onChange={e => update({ voice: { inputDeviceId: e.target.value || null } })}
        >
          <option value="">System default</option>
          {inputList.map(d => <option key={d.id} value={d.id}>{`${d.name}${d.isDefault ? ' (default)' : ''}`}</option>)}
          {v.inputDeviceId && !inputKnown && <option value={v.inputDeviceId}>{`${v.inputDeviceId} (unavailable)`}</option>}
        </select>
        <span className={s.rowMeta}>{deviceMeta(inputs, 'input')}</span>
      </SettingRow>
      <SettingRow wide setting="voice.outputDevice" htmlFor="set-voice-output">
        <select
          id="set-voice-output" className={s.select} value={v.outputDeviceId ?? ''}
          onChange={e => update({ voice: { outputDeviceId: e.target.value || null } })}
        >
          <option value="">System default</option>
          {outputList.map(d => <option key={d.id} value={d.id}>{`${d.name}${d.isDefault ? ' (default)' : ''}`}</option>)}
          {v.outputDeviceId && !outputKnown && <option value={v.outputDeviceId}>{`${v.outputDeviceId} (unavailable)`}</option>}
        </select>
        <span className={s.rowMeta}>{deviceMeta(outputs, 'output')}</span>
      </SettingRow>
      <SettingRow setting="voice.micGain" htmlFor="set-voice-gain">
        <div className={s.rangeWrap}>
          <input
            id="set-voice-gain" className={s.range} type="range" min={0} max={4} step={0.1} value={gain}
            onChange={e => update({ voice: { micGain: Number(e.target.value) } })}
          />
          <span className={s.value}>{`${gain.toFixed(1)}×`}</span>
        </div>
      </SettingRow>
      <SettingRow setting="voice.sttEngine" htmlFor="set-voice-stt-engine">
        <select
          id="set-voice-stt-engine" className={s.select} value={v.sttEngine}
          onChange={e => update({ voice: { sttEngine: e.target.value } })}
        >
          {!VOICE_STT_ENGINES.some(o => o.value === v.sttEngine.trim().toLowerCase()) && (
            <option value={v.sttEngine}>{`${v.sttEngine || 'Empty'} (unsupported)`}</option>
          )}
          {VOICE_STT_ENGINES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </SettingRow>
      <SettingRow wide setting="voice.sttModel" htmlFor="set-voice-stt-model">
        <select
          id="set-voice-stt-model" className={s.select} value={v.sttModel ?? ''}
          onChange={e => update({ voice: { sttModel: e.target.value || null } })}
        >
          <option value="">Auto (first ready Parakeet ONNX model)</option>
          {sttModels.map(m => (
            <option key={m.id} value={m.id}>{`${m.name}${m.status === 'ready' ? '' : ' (not ready)'}`}</option>
          ))}
          {v.sttModel && !sttModelKnown && <option value={v.sttModel}>{`${v.sttModel} (not in catalog)`}</option>}
        </select>
        <span className={s.rowMeta}>
          {catalog === null
            ? 'Scanning model folder…'
            : sttModels.length === 0
              ? (catalogErrors[0] ?? 'No Parakeet Ultra ONNX model found under the model folder’s stt directory.')
              : `${sttModels.length} speech model${sttModels.length === 1 ? '' : 's'} in catalog.`}
        </span>
        {(() => {
          const picked = sttModels.find(m => m.id === (v.sttModel ?? '')) ?? sttModels[0];
          return picked?.attribution || picked?.license
            ? <span className={s.rowMeta} data-testid="stt-attribution">{picked.attribution}{picked.attribution && picked.license ? ' · ' : ''}{picked.license}</span>
            : null;
        })()}
      </SettingRow>
      <SettingRow setting="voice.ttsEngine" htmlFor="set-voice-tts-engine">
        <select
          id="set-voice-tts-engine" className={s.select} value={v.ttsEngine}
          onChange={e => update({ voice: { ttsEngine: e.target.value } })}
        >
          {!VOICE_TTS_ENGINES.some(o => o.value === v.ttsEngine.trim().toLowerCase()) && (
            <option value={v.ttsEngine}>{`${v.ttsEngine || 'Empty'} (unsupported)`}</option>
          )}
          {VOICE_TTS_ENGINES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </SettingRow>
      <SettingRow wide setting="voice.voiceId" htmlFor="set-voice-voice">
        <select
          id="set-voice-voice" className={s.select} value={v.voiceId ?? ''}
          onChange={e => update({ voice: { voiceId: e.target.value || null } })}
        >
          <option value="">Auto (first ready Chatterbox ONNX model, default voice)</option>
          {ttsModels.map(m => (
            <option key={m.id} value={m.id}>{`${m.name}${m.status === 'ready' ? '' : ' (not ready)'}`}</option>
          ))}
          {v.voiceId && !ttsVoiceKnown && <option value={v.voiceId}>{`${v.voiceId} (not in catalog)`}</option>}
        </select>
        <span className={s.rowMeta}>
          {catalog === null
            ? 'Scanning model folder…'
            : ttsModels.length === 0
              ? (catalogErrors[0] ?? 'No Chatterbox ONNX model found under the model folder’s tts directory.')
              : `${ttsModels.length} speech model${ttsModels.length === 1 ? '' : 's'} in catalog.`}
        </span>
        {(() => {
          const picked = ttsModels.find(m => m.id === (v.voiceId ?? '')) ?? ttsModels[0];
          return picked?.attribution || picked?.license
            ? <span className={s.rowMeta} data-testid="tts-attribution">{picked.attribution}{picked.attribution && picked.license ? ' · ' : ''}{picked.license}</span>
            : null;
        })()}
      </SettingRow>
      <SettingRow setting="voice.ttsRate">
        <span className={s.value}>Model default</span>
      </SettingRow>
      <SettingRow setting="voice.vadEnabled">
        <Toggle checked={v.vadEnabled} onChange={vadEnabled => update({ voice: { vadEnabled } })} label="Voice activity detection" />
      </SettingRow>
      <SettingRow setting="voice.vadSensitivity" htmlFor="set-voice-vad-sensitivity">
        <div className={s.rangeWrap}>
          <input
            id="set-voice-vad-sensitivity" className={s.range} type="range" min={0} max={1} step={0.05} value={sensitivity}
            onChange={e => update({ voice: { vadSensitivity: Number(e.target.value) } })}
          />
          <span className={s.value}>{`${Math.round(sensitivity * 100)}%`}</span>
        </div>
      </SettingRow>
      <SettingRow setting="voice.autoSpeak">
        <Toggle
          checked={v.autoSpeak}
          onChange={autoSpeak => update({ voice: { autoSpeak } })}
          label="Speak replies automatically"
        />
      </SettingRow>
      <SettingRow setting="voice.pushToTalk">
        <Toggle checked={v.pushToTalk} onChange={pushToTalk => update({ voice: { pushToTalk } })} label="Push to talk" />
      </SettingRow>
      <SettingRow setting="voice.visualizer">
        <Segmented
          label="Voice visualizer" value={v.style as 'orb' | 'wave' | 'pillars'}
          options={VOICE_STYLES}
          onChange={style => update({ voice: { style } })}
        />
      </SettingRow>
      <SettingRow setting="voice.startMinimized">
        <Toggle checked={v.startMinimized} onChange={startMinimized => update({ voice: { startMinimized } })} label="Start voice minimized" />
      </SettingRow>
    </>
  );
}

function About() {
  const health = useAppStore(st => st.health);
  const version = useModelsRuntime(r => r.ollamaVersion);
  const baseUrl = useAppStore(st => st.settings.ollamaBaseUrl);
  const defaultModel = useAppStore(st => st.settings.defaultModel);
  const providers = useAppStore(st => st.cloud.providers);
  const store = useAppStoreApi();
  const [reportBusy, setReportBusy] = useState(false);
  const [report, setReport] = useState<ReportResult | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [dataBusy, setDataBusy] = useState(false);
  const [dataPath, setDataPath] = useState<string | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNote, setResetNote] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [backup, setBackup] = useState<BackupReport | null>(null);
  const [restored, setRestored] = useState<RestoreReport | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  useEffect(() => { void refreshOllamaVersion(); }, []);
  const errText = (e: unknown, fallback: string) => errorText(e, fallback);
  const makeReport = async () => {
    setReportBusy(true);
    setReportError(null);
    try {
      setReport(await createReport());
    } catch (e) {
      setReportError(errText(e, 'Could not create the problem report'));
    } finally {
      setReportBusy(false);
    }
  };
  // SURV-5: only a user-requested check. Nothing is downloaded or installed.
  const checkUpdates = async () => {
    setUpdateBusy(true);
    setUpdateError(null);
    try {
      setUpdate(await commands.checkForUpdate());
    } catch (e) {
      setUpdateError(errText(e, 'Could not check for updates'));
    } finally {
      setUpdateBusy(false);
    }
  };
  const resetWebview = async () => {
    setResetBusy(true);
    setResetNote(null);
    try {
      await commands.resetWebviewCache();
      setResetNote('WebView cache reset is queued. Close and reopen Slate to apply it; settings and projects are untouched.');
    } catch (e) {
      setResetNote(errText(e, 'Could not queue the WebView cache reset'));
    } finally {
      setResetBusy(false);
    }
  };
  const openDataFolder = async () => {
    setDataBusy(true);
    setDataError(null);
    try {
      setDataPath(await commands.openDataFolder());
    } catch (e) {
      setDataError(errText(e, 'Could not open the data folder'));
    } finally {
      setDataBusy(false);
    }
  };
  const backupNow = async () => {
    setBackupBusy(true);
    setBackupError(null);
    setRestored(null);
    try {
      // Flush debounced drafts/settings/conversation saves so the archive captures the latest data.
      await flushPersistence(store, true);
      const { save } = await import('@tauri-apps/plugin-dialog');
      const dest = await save({ defaultPath: 'slate-backup.zip', filters: [{ name: 'Zip archive', extensions: ['zip'] }] });
      if (!dest) return;
      setBackup(await commands.backupData(dest));
    } catch (e) {
      setBackupError(errText(e, 'Could not create the backup'));
    } finally {
      setBackupBusy(false);
    }
  };
  const restoreNow = async () => {
    setBackupError(null);
    setRestored(null);
    try {
      // Pick the archive before the destructive confirmation so Cancel is never confusing.
      const { open } = await import('@tauri-apps/plugin-dialog');
      const picked = await open({ multiple: false, filters: [{ name: 'Zip archive', extensions: ['zip'] }] });
      if (typeof picked !== 'string') return;
      const ok = await store.getState().requestConfirm({
        title: 'Restore from this backup?',
        body: `Archive: ${picked}\n\nYour current settings, tabs, drafts, conversations and attachments are moved aside to a recovery folder first, then the backup is unpacked. Slate stops saving immediately after the restore and needs a restart to load the restored data. The previous data stays in the recovery folder.`,
        confirmLabel: 'Restore',
        danger: true,
      });
      if (!ok) return;
      setRestoreBusy(true);
      const report = await commands.restoreBackup(picked);
      // Protect the restored files: no autosave or unload flush may write old in-memory state.
      freezePersistence(store);
      setRestored(report);
    } catch (e) {
      setBackupError(errText(e, 'Could not restore that backup'));
    } finally {
      setRestoreBusy(false);
    }
  };
  const restartNow = async () => {
    freezePersistence(store);
    try {
      await commands.restartApp();
    } catch (e) {
      setBackupError(errText(e, 'Could not restart Slate. Close Slate and open it again; the restored data is already on disk and saving is paused.'));
    }
  };
  const status = health === 'ok' ? 'Running' : health === 'down' ? 'Not running' : 'Checking';
  const cloud = parseCloudModel(defaultModel ?? null);
  const cloudProvider = cloud ? providers.find(p => p.id === cloud.providerId) : undefined;
  const privacy = cloud
    ? `Cloud model selected${cloudProvider ? ` (${cloudProvider.name})` : ''}: the whole thread is sent to that provider.`
    : !isLoopbackUrl(baseUrl)
      ? `Ollama is remote (${baseUrl}): chats are sent to that machine.`
      : 'Nothing leaves this computer.';
  return (
    <>
      <SettingRow setting="about.slate"><span className={s.value}>Version {__APP_VERSION__}</span></SettingRow>
      <SettingRow setting="about.ollama" hintOverride={privacy}>
        <span className={s.value}>{version ? `Version ${version}` : 'Version unknown'}</span>
        <Chip icon={health === 'ok' ? 'check' : 'cloud-off'} tone={health === 'ok' ? 'ok' : 'warn'}>{`Daemon: ${status}`}</Chip>
      </SettingRow>
      <SettingRow setting="about.license"><span className={s.value}>MIT</span></SettingRow>
      <SettingRow wide setting="about.updates">
        <div className={s.inline}>
          <Button size="sm" variant="secondary" icon="refresh" disabled={updateBusy} onClick={() => void checkUpdates()}>
            {updateBusy ? 'Checking…' : 'Check for updates'}
          </Button>
          {update && (
            <span className={s.rowMeta} role="status">
              {update.updateAvailable
                ? `Version ${update.latestVersion} is available (you have ${update.currentVersion}).`
                : `You have the newest version (${update.currentVersion}).`}
            </span>
          )}
          {update?.updateAvailable && (
            <Button size="sm" variant="ghost" icon="external" onClick={() => void openExternal(update.releaseUrl)}>Open release page</Button>
          )}
          {updateError && <span className={s.rowMeta} role="alert">{updateError}</span>}
        </div>
      </SettingRow>
      <SettingRow wide setting="about.data">
        <div className={s.inline}>
          <Button size="sm" variant="secondary" icon="folder" disabled={dataBusy} onClick={() => void openDataFolder()}>Open data folder</Button>
          <Button size="sm" variant="ghost" icon="refresh" disabled={resetBusy} onClick={() => void resetWebview()}>{resetBusy ? 'Resetting…' : 'Reset WebView cache'}</Button>
          {dataPath && <span className={s.rowMeta} role="status"><code>{dataPath}</code></span>}
          {dataError && <span className={s.rowMeta} role="alert">{dataError}</span>}
          {resetNote && <span className={s.rowMeta} role="status">{resetNote}</span>}
        </div>
      </SettingRow>
      <SettingRow wide setting="about.backup">
        <div className={s.inline}>
          <Button size="sm" variant="secondary" icon="download" disabled={backupBusy || restoreBusy} onClick={() => void backupNow()}>{backupBusy ? 'Backing up…' : 'Back up everything'}</Button>
          <Button size="sm" variant="ghost" icon="upload" disabled={backupBusy || restoreBusy} onClick={() => void restoreNow()}>{restoreBusy ? 'Restoring…' : 'Restore from backup'}</Button>
          {backup && <span className={s.rowMeta} role="status">Saved {backup.files} {backup.files === 1 ? 'file' : 'files'} to <code>{backup.path}</code> (API keys stay in the OS keychain and are not included).</span>}
          {restored && (
            <>
              <span className={s.rowMeta} role="status">Restored {restored.files} {restored.files === 1 ? 'file' : 'files'}. Previous data kept at <code>{restored.asidePath}</code>. Saving is paused until Slate restarts.</span>
              {restored.restartRequired && <Button size="sm" variant="primary" icon="refresh" onClick={() => void restartNow()}>Restart Slate</Button>}
            </>
          )}
          {backupError && <span className={s.rowMeta} role="alert">{backupError}</span>}
        </div>
      </SettingRow>
      <SettingRow wide setting="about.report">
        <div className={s.inline}>
          <Button size="sm" variant="secondary" icon="download" disabled={reportBusy} onClick={() => void makeReport()}>
            {reportBusy ? 'Creating report…' : 'Create problem report'}
          </Button>
          {report && (
            <span className={s.rowMeta} role="status">
              Saved to <code>{report.path}</code>
              {report.revealed ? ' (shown in its folder)' : report.copied ? ' (path copied)' : ''}
            </span>
          )}
          {reportError && <span className={s.rowMeta} role="alert">{reportError}</span>}
        </div>
      </SettingRow>
    </>
  );
}

/** Settings screen (Task 1.7): sections with a left list (top tabs when narrow); every control persists through updateSettings. */
export function SettingsView() {
  const { section, setView, closeView } = useMainView(useShallow(v => ({ section: v.section, setView: v.setView, closeView: v.closeView })));
  const [query, setQuery] = useState('');
  const [focusId, setFocusId] = useState<string | null>(null);
  const [resultsRef] = useAutoAnimate<HTMLDivElement>({ duration: 150, easing: 'ease-out' });
  const cardsControls = useAnimationControls();
  const hits = searchSettingRows(query);
  const groups = SETTINGS_SECTIONS
    .map(sec => ({ sec, rows: hits.filter(row => row.section === sec.id) }))
    .filter(group => group.rows.length > 0);
  useEffect(() => {
    if (document.documentElement.dataset.motion !== 'full') return;
    void cardsControls.start({ opacity: [0.4, 1], y: [4, 0] }, { duration: 0.16, ease: 'easeOut' });
  }, [section, cardsControls]);
  useEffect(() => {
    if (!focusId) return;
    const row = document.getElementById(rowDomId(focusId));
    row?.focus();
    row?.scrollIntoView({ block: 'nearest' });
    setFocusId(null);
  }, [focusId, section]);
  const openRow = (id: string, target: typeof section) => {
    setQuery('');
    setFocusId(id);
    setView('settings', target);
  };
  const title = SETTINGS_SECTIONS.find(x => x.id === section)?.label;
  const hint = SECTION_HINTS[section];
  return (
    <section className={s.view} aria-label="Settings">
      <header className={s.head}>
        <Button size="sm" variant="ghost" icon="arrow-left" onClick={closeView}>Chat</Button>
        <h1 className={s.title}>Settings</h1>
        <span className={s.version}>v{__APP_VERSION__}</span>
        <div className={s.searchWrap} role="search">
          <Icon name="search" size={14} className={s.searchIcon} />
          <input
            type="search" className={s.search} value={query} placeholder="Search settings"
            aria-label="Search settings" onChange={e => setQuery(e.target.value)}
          />
        </div>
      </header>
      <div className={s.layout}>
        <nav className={s.nav} aria-label="Settings sections">
          <span className={s.navLabel}>Preferences</span>
          {SETTINGS_SECTIONS.map(x => (
            <button
              key={x.id} type="button" className={s.navItem} aria-current={x.id === section ? 'page' : undefined}
              onClick={() => { setQuery(''); setView('settings', x.id); }}
            >
              {x.id === section && <m.span layoutId="settings-nav-pill" className={s.navPill} aria-hidden="true" />}
              <span className={s.navItemLabel}>{x.label}</span>
            </button>
          ))}
        </nav>
        <div className={s.panel}>
          <m.div className={s.cards} animate={cardsControls}>
            {query.trim() ? (
              <section className={s.card}>
                <header className={s.cardHead}>
                  <h2 className={s.cardTitle}>Settings search</h2>
                  <p className={s.cardHint}>Matches across every preferences section.</p>
                </header>
                <div className={s.cardBody}>
                  {groups.length === 0 ? (
                    <p className={s.noResults} role="status">No setting matches "{query.trim()}".</p>
                  ) : (
                    <div className={s.results} ref={resultsRef}>
                      {groups.map(({ sec, rows }) => (
                        <div key={sec.id}>
                          <h3 className={s.resultGroupTitle}>{sec.label}</h3>
                          {rows.map(row => (
                            <button key={row.id} type="button" className={s.result} onClick={() => openRow(row.id, sec.id)}>
                              <span className={s.resultLabel}>{row.label}</span>
                              {row.hint && <span className={s.resultHint}>{row.hint}</span>}
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            ) : (
              <section className={s.card} aria-label={title}>
                <header className={s.cardHead}>
                  <h2 className={s.cardTitle}>{title}</h2>
                  {hint && <p className={s.cardHint}>{hint}</p>}
                </header>
                <div className={s.cardBody}>
                  {section === 'general' && <General />}
                  {section === 'models' && <Models />}
                  {section === 'cloud' && <Cloud />}
                  {section === 'appearance' && <Appearance />}
                  {section === 'agent' && <Agent />}
                  {section === 'interface' && <Interface />}
                  {section === 'profiles' && <Profiles />}
                  {section === 'voice' && <Voice />}
                  {section === 'about' && <About />}
                </div>
              </section>
            )}
          </m.div>
        </div>
      </div>
    </section>
  );
}
