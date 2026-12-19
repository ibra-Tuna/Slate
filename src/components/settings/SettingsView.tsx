import { useEffect, useRef, useState } from 'react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { m, useAnimationControls } from 'motion/react';
import { useShallow } from 'zustand/react/shallow';
import pkg from '../../../package.json';
import { THEMES } from '../../design/themes';
import { rememberThemeOrigin } from '../../design/applyAppearance';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { applyProfile, createProfile, deleteProfile, useProfiles } from '../../lib/profiles';
import { cloudModelId, type CloudProvider } from '../../store/slices/cloud';
import { openExternal } from '../../lib/openExternal';
import { PROVIDER_GUIDE, PROVIDER_GUIDE_VERIFIED } from './providerGuide';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';
import { Button } from '../../primitives/Button';
import { Chip } from '../../primitives/Chip';
import { Foldout } from '../../primitives/Foldout';
import { Segmented } from '../../primitives/Segmented';
import { Toggle } from '../../primitives/Toggle';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { refreshOllamaVersion, useModelsRuntime } from '../models/modelsRuntime';
import { DEFAULT_MODEL_ROOT } from '../models/ModelsView';
import { rowDomId, searchSettingRows, SETTINGS_SECTIONS } from './registry';
import { SettingRow } from './SettingRow';
import { useMainView } from './viewStore';
import s from './SettingsView.module.css';
const CLOUD_PRESETS = [
  { id: 'openai', name: 'OpenAI', kind: 'openai' as const, baseUrl: 'https://api.openai.com/v1', models: ['gpt-4o-mini', 'gpt-4o'] },
  { id: 'anthropic', name: 'Anthropic', kind: 'anthropic' as const, baseUrl: 'https://api.anthropic.com/v1', models: ['claude-sonnet-4-5', 'claude-haiku-4-5'] },
  { id: 'openrouter', name: 'OpenRouter', kind: 'openai' as const, baseUrl: 'https://openrouter.ai/api/v1', models: ['openai/gpt-4o-mini'] },
  { id: 'groq', name: 'Groq', kind: 'openai' as const, baseUrl: 'https://api.groq.com/openai/v1', models: ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b'] },
  { id: 'custom', name: 'Custom endpoint', kind: 'openai' as const, baseUrl: '', models: [] },
];
const KEEP_ALIVE_OPTIONS = [
  { value: '5m', label: '5 minutes (Ollama default)' },
  { value: '30m', label: '30 minutes' },
  { value: '2h', label: '2 hours' },
  { value: '-1', label: 'Keep loaded forever' },
  { value: '0', label: 'Unload right after each reply' },
];
const CONTEXT_SIZES = [4096, 8192, 16384, 32768, 65536, 131072];
const FONT_SIZES = [13, 14, 15, 16].map(n => ({ value: n, label: `${n}px` }));
const DENSITIES = [{ value: 'compact', label: 'Compact' }, { value: 'comfortable', label: 'Comfortable' }, { value: 'spacious', label: 'Spacious' }] as const;
const SECTION_HINTS: Record<string, string> = {
  general: 'Workspace appearance, shell and quiet defaults. Changes apply immediately and are stored per user.',
  models: 'Local models, context and sampling. Everything stays on this machine.',
  cloud: 'Provider keys and models. Keys are stored in the OS keychain and never returned to the window.',
  appearance: 'Theme, density, type size, motion and alignment for this profile.',
  agent: 'Permission and safety policy for tool calls made during agent runs.',
  interface: 'Send key, startup behaviour, confirmations and language.',
  profiles: 'Saved looks and default models. Switch or manage profiles here.',
  voice: 'Voice mode visualizer and startup behaviour.',
  about: 'Version and runtime details for this build.',
};

const MOTIONS = [{ value: 'system', label: 'System' }, { value: 'full', label: 'Full' }, { value: 'reduce', label: 'Reduced' }] as const;
const ALIGNS = [{ value: 'right', label: 'Right' }, { value: 'left', label: 'Left' }] as const;
const MONOS = [{ value: 'JetBrains Mono', label: 'JetBrains Mono' }, { value: 'System', label: 'System mono' }] as const;


function General() {
  const store = useAppStoreApi();
  const { models, providers, defaultModel, modelRoot, contextLength, keepAlive, baseUrl, allowRemote } = useAppStore(useShallow(st => ({
    models: st.models, providers: st.cloud.providers, defaultModel: st.settings.defaultModel ?? '', modelRoot: st.settings.modelRoot,
    contextLength: st.settings.contextLength, keepAlive: st.settings.keepAlive,
    baseUrl: st.settings.ollamaBaseUrl, allowRemote: st.settings.allowRemoteOllama,
  })));
  const update = store.getState().updateSettings;
  const ctxOptions = CONTEXT_SIZES.includes(contextLength) ? CONTEXT_SIZES : [...CONTEXT_SIZES, contextLength].sort((a, b) => a - b);
  const names = models.map(m => m.name);
  const cloudModels = providers.filter(p => p.hasKey).flatMap(p => p.models.map(m => ({ id: cloudModelId(p.id, m), label: `${p.name} \u00b7 ${m}` })));
  const known = new Set([...names, ...cloudModels.map(c => c.id)]);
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
      <SettingRow wide setting="general.ollamaAddress" htmlFor="set-ollama-url">
        <input
          id="set-ollama-url" className={s.input} value={baseUrl} spellCheck={false} autoComplete="off"
          onChange={e => update({ ollamaBaseUrl: e.target.value })}
        />
        <Toggle checked={allowRemote} onChange={v => update({ allowRemoteOllama: v })} label="Allow a remote Ollama address" />
        <span className={s.value}>Allow remote</span>
      </SettingRow>
      <SettingRow wide setting="general.modelRoot" htmlFor="set-model-root">
        <input
          id="set-model-root" className={s.input} value={modelRoot} spellCheck={false} autoComplete="off"
          placeholder={DEFAULT_MODEL_ROOT} onChange={e => update({ modelRoot: e.target.value })}
        />
        {!modelRoot && <Button size="sm" icon="refresh" onClick={() => update({ modelRoot: DEFAULT_MODEL_ROOT })}>Use default path</Button>}
      </SettingRow>
      <SettingRow setting="general.context" htmlFor="set-context">
        <select id="set-context" className={s.select} value={contextLength} onChange={e => update({ contextLength: Number(e.target.value) })}>
          {ctxOptions.map(n => <option key={n} value={n}>{n.toLocaleString('en-US')} tokens</option>)}
        </select>
      </SettingRow>
      <SettingRow setting="general.keepAlive" htmlFor="set-keepalive">
        <select id="set-keepalive" className={s.select} value={keepAlive} onChange={e => update({ keepAlive: e.target.value })}>
          {!KEEP_ALIVE_OPTIONS.some(o => o.value === keepAlive) && <option value={keepAlive}>{keepAlive}</option>}
          {KEEP_ALIVE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </SettingRow>
    </>
  );
}

function Models() {
  const { models, health, defaultModel } = useAppStore(useShallow(st => ({
    models: st.models, health: st.health, defaultModel: st.settings.defaultModel,
  })));
  const setView = useMainView(v => v.setView);
  const active = defaultModel ?? models[0]?.name;
  return (
    <>
      <SettingRow setting="models.installed">
        <span className={s.value}>{models.length === 0 ? 'None installed' : `${models.length} installed`}</span>
        <Chip font="sans" icon={health === 'ok' ? 'check' : 'cloud-off'} tone={health === 'ok' ? 'ok' : 'warn'}>
          {health === 'ok' ? 'Ollama running' : health === 'down' ? 'Ollama not running' : 'Checking Ollama'}
        </Chip>
      </SettingRow>
      <SettingRow setting="models.defaultModel">
        <span className={s.value}>{active ?? 'First installed model'}</span>
      </SettingRow>
      <SettingRow wide setting="models.manager">
        <Button size="sm" variant="primary" icon="grid" onClick={() => setView('models')}>Open model manager</Button>
      </SettingRow>
    </>
  );
}

function Cloud() {
  const providers = useAppStore(st => st.cloud.providers);
  const addProvider = useAppStore(st => st.addCloudProvider);
  const [presetId, setPresetId] = useState('openai');
  const [guideOpen, setGuideOpen] = useState(false);
  const count = useRef(providers.length);
  useEffect(() => {
    if (providers.length > count.current) {
      const inputs = document.querySelectorAll<HTMLInputElement>('[data-provider-name]');
      inputs[inputs.length - 1]?.focus();
    }
    count.current = providers.length;
  }, [providers.length]);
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
              addProvider({ name: p.name, kind: p.kind, baseUrl: p.baseUrl, models: p.models });
            }}
          >Add</Button>
        </div>
      </SettingRow>
      {providers.length === 0 && (
        <SettingRow setting="cloud.none">
          <span className={s.value}>Local models only</span>
        </SettingRow>
      )}
      {providers.map(p => <CloudCard key={p.id} provider={p} />)}
      <div className={s.cloudField}>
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
        <Chip font="sans" icon="cloud" tone="warn">Text only</Chip>
      </SettingRow>
    </>
  );
}

function CloudCard({ provider: p }: { provider: CloudProvider }) {
  const update = useAppStore(st => st.updateCloudProvider);
  const remove = useAppStore(st => st.removeCloudProvider);
  const setCloudKey = useAppStore(st => st.setCloudKey);
  const [models, setModels] = useState(p.models.join('\n'));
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
    if (ok) remove(p.id);
  };
  const fetchModels = async () => {
    if (!p.hasKey || fetching) return;
    const fn = api.backend.providerModels;
    if (!fn) { setNote({ ok: false, text: 'Model discovery is unavailable in this build.' }); return; }
    setFetching(true);
    setNote(null);
    try {
      const list = await fn(p.id, p.kind, p.baseUrl);
      patch({ models: list });
      setModels(list.join('\n'));
      setNote({ ok: true, text: list.length === 1 ? '1 model fetched' : `${list.length} models fetched` });
    } catch (e) {
      const kind = (e as { kind?: string } | null)?.kind;
      setNote({
        ok: false,
        text: kind === 'Secret'
          ? 'Key rejected by the provider'
          : kind === 'Config'
            ? 'No model list at this endpoint'
            : kind === 'PermissionDenied'
              ? 'This endpoint needs https'
              : 'Could not reach the provider',
      });
    } finally {
      setFetching(false);
    }
  };
  return (
    <div className={s.cloudCard}>
      <div className={s.cloudHead}>
        <input data-provider-name className={s.input} value={p.name} aria-label="Provider name" onChange={e => patch({ name: e.target.value })} />
        <select className={s.select} value={p.kind} aria-label="Provider API" onChange={e => patch({ kind: e.target.value === 'anthropic' ? 'anthropic' : 'openai' })}>
          <option value="openai">OpenAI-compatible</option>
          <option value="anthropic">Anthropic</option>
        </select>
      </div>
      <div className={s.cloudField}>
        <span className={s.cloudLabel}>
          API key{' '}
          {p.hasKey
            ? <Chip font="sans" iconNode={<AnimatedIcon name="status-done" size={12} play={1} />} tone="ok">{`Saved${p.hint ? ` \u00b7\u00b7\u00b7\u00b7${p.hint}` : ''}`}</Chip>
            : <Chip font="sans" icon="cloud-off" tone="warn">Missing</Chip>}
        </span>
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
          onChange={e => { patch({ baseUrl: e.target.value }); setNote(null); }}
        />
      </label>
      <div className={s.cloudField}>
        <div className={s.inline}>
          <span className={s.cloudLabel}>Models <span className={s.cloudHint}>one per line</span></span>
          <Button
            size="sm" variant="ghost" onClick={() => void fetchModels()}
            disabled={!p.hasKey || fetching}
            aria-label="Fetch models from provider"
            title={p.hasKey ? 'Ask the provider for its model ids' : 'Save a key first'}
          >{fetching ? 'Fetching\u2026' : 'Fetch models'}</Button>
        </div>
        <textarea
          className={s.textarea} rows={3} value={models} spellCheck={false}
          onChange={e => { setModels(e.target.value); setNote(null); }}
          onBlur={() => patch({ models: models.split('\n').map(v => v.trim()).filter(Boolean) })}
          aria-label={`${p.name} models`}
        />
        {note && <p className={s.cloudNote} role={note.ok ? undefined : 'alert'}>{note.text}</p>}
      </div>
      <p className={s.cloudNote}>The key is stored in the OS keychain and read by Slate's Rust core when a turn starts. It is never written to this app's storage or returned to the window.</p>
      <div className={s.cloudActions}>
        {p.hasKey && <Button size="sm" variant="ghost" icon="trash" onClick={() => void forgetKey()}>Forget</Button>}
        <Button size="sm" variant="ghost" icon="trash" className={s.cloudRemove} aria-label={`Remove ${p.name}`} onClick={() => void removeProvider()}>Remove</Button>
        <Button size="sm" variant={key.trim() ? 'primary' : 'secondary'} className={s.cloudSave} onClick={() => void saveKey()} disabled={!key.trim() || saving}>
          <AnimatedIcon name="saved" size={14} play={savedSeq || undefined} />Save
        </Button>
      </div>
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
  return (
    <>
      <SettingRow setting="appearance.theme">
        <div className={s.themes} role="radiogroup" aria-label="Theme">
          {THEMES.map(t => (
            <button
              key={t.id} type="button" role="radio" aria-checked={resolved === t.id} className={s.theme}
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
      <SettingRow setting="appearance.mono">
        <Segmented label="Code font" value={a.monoFont} options={MONOS} onChange={v => set({ monoFont: v })} />
      </SettingRow>
    </>
  );
}

function Agent() {
  const store = useAppStoreApi();
  const { reads, edits, shell, allowlist, outside, steps } = useAppStore(useShallow(st => ({
    reads: st.settings.autoApproveReads, edits: st.settings.autoApproveEdits, shell: st.settings.autoApproveShell,
    allowlist: st.settings.shellAllowlist, outside: st.settings.allowOutsideWorkspace, steps: st.settings.maxToolSteps,
  })));
  const update = store.getState().updateSettings;
  const [list, setList] = useState(allowlist.join('\n'));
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
          id="set-steps" className={s.input} type="number" min={1} max={200} value={steps}
          onChange={e => update({ maxToolSteps: Math.max(1, Math.min(200, Number(e.target.value) || 1)) })}
        />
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
          options={[{ value: 'enter', label: 'Enter' }, { value: 'ctrlEnter', label: 'Mod+Enter' }] as const}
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
        <SettingRow key={p.id} label={p.name} hint={`${THEMES.find(t => t.id === p.theme)?.label ?? p.theme} · ${p.density} · ${p.fontSize}px · ${p.defaultModel ?? 'first installed model'}`}>
          <span className={s.value}>{p.id === activeId ? 'Active' : ''}</span>
          {p.id !== activeId && <Button size="sm" icon="arrow-right" onClick={() => applyProfile(p.id, store)}>Switch</Button>}
          <Button size="sm" variant="ghost" icon="trash" disabled={profiles.length <= 1} aria-label={`Delete profile ${p.name}`} onClick={() => void removeProfile(p.id, p.name)} />
        </SettingRow>
      ))}
    </>
  );
}

function Voice() {
  const store = useAppStoreApi();
  const v = useAppStore(st => st.settings.voice);
  const update = store.getState().updateSettings;
  return (
    <>
      <SettingRow setting="voice.mode">{null}</SettingRow>
      <SettingRow setting="voice.visualizer">
        <Segmented
          label="Voice visualizer" value={v.style as 'orb' | 'wave' | 'pillars'}
          options={[{ value: 'orb', label: 'Orb' }, { value: 'wave', label: 'Wave' }, { value: 'pillars', label: 'Pillars' }] as const}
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
  useEffect(() => { void refreshOllamaVersion(); }, []);
  const status = health === 'ok' ? 'Running' : health === 'down' ? 'Not running' : 'Checking';
  return (
    <>
      <SettingRow setting="about.slate"><span className={s.value}>Version {pkg.version}</span></SettingRow>
      <SettingRow setting="about.ollama">
        <span className={s.value}>{version ? `Version ${version}` : 'Version unknown'}</span>
        <Chip font="sans" icon={health === 'ok' ? 'check' : 'cloud-off'} tone={health === 'ok' ? 'ok' : 'warn'}>{`Daemon: ${status}`}</Chip>
      </SettingRow>
      <SettingRow setting="about.license"><span className={s.value}>MIT</span></SettingRow>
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
        <span className={s.version}>v{pkg.version}</span>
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
