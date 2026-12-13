import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import pkg from '../../../package.json';
import { THEMES } from '../../design/themes';
import { rememberThemeOrigin } from '../../design/applyAppearance';
import { applyProfile, createProfile, deleteProfile, useProfiles } from '../../lib/profiles';
import { cloudModelId, type CloudProvider } from '../../store/slices/cloud';
import { openExternal } from '../../lib/openExternal';
import { PROVIDER_GUIDE, PROVIDER_GUIDE_VERIFIED } from './providerGuide';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';
import { Button } from '../../primitives/Button';
import { Chip } from '../../primitives/Chip';
import { Segmented } from '../../primitives/Segmented';
import { Toggle } from '../../primitives/Toggle';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { refreshOllamaVersion, useModelsRuntime } from '../models/modelsRuntime';
import { DEFAULT_MODEL_ROOT } from '../models/ModelsView';
import { SettingRow } from './SettingRow';
import { useMainView, type SettingsSection } from './viewStore';
import s from './SettingsView.module.css';

const SECTIONS: { id: SettingsSection; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'models', label: 'Models' },
  { id: 'cloud', label: 'Cloud' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'agent', label: 'Agent' },
  { id: 'interface', label: 'Interface' },
  { id: 'profiles', label: 'Profiles' },
  { id: 'voice', label: 'Voice' },
  { id: 'about', label: 'About' },
];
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
      <SettingRow label="Default model" hint="Used for new replies. The model picker in the composer changes the same setting." htmlFor="set-default-model">
        <select id="set-default-model" className={s.select} value={defaultModel} onChange={e => update({ defaultModel: e.target.value || null })}>
          <option value="">First installed model</option>
          {defaultModel && !known.has(defaultModel) && <option value={defaultModel}>{defaultModel} (not installed)</option>}
          {names.length > 0 && <optgroup label="On this machine">{names.map(n => <option key={n} value={n}>{n}</option>)}</optgroup>}
          {cloudModels.length > 0 && <optgroup label="Cloud">{cloudModels.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</optgroup>}
        </select>
      </SettingRow>
      <SettingRow wide label="Ollama address" hint="Loopback by default. Point Slate at another machine only when you trust that network." htmlFor="set-ollama-url">
        <input
          id="set-ollama-url" className={s.input} value={baseUrl} spellCheck={false} autoComplete="off"
          onChange={e => update({ ollamaBaseUrl: e.target.value })}
        />
        <Toggle checked={allowRemote} onChange={v => update({ allowRemoteOllama: v })} label="Allow a remote Ollama address" />
        <span className={s.value}>Allow remote</span>
      </SettingRow>
      <SettingRow wide label="Model folder" hint="Where your local GGUF backup lives. scripts/import-local-models.ps1 reads it." htmlFor="set-model-root">
        <input
          id="set-model-root" className={s.input} value={modelRoot} spellCheck={false} autoComplete="off"
          placeholder={DEFAULT_MODEL_ROOT} onChange={e => update({ modelRoot: e.target.value })}
        />
        {!modelRoot && <Button size="sm" onClick={() => update({ modelRoot: DEFAULT_MODEL_ROOT })}>Use default path</Button>}
      </SettingRow>
      <SettingRow label="Context size" hint="Upper limit in tokens. The model's own maximum and your VRAM can lower it." htmlFor="set-context">
        <select id="set-context" className={s.select} value={contextLength} onChange={e => update({ contextLength: Number(e.target.value) })}>
          {ctxOptions.map(n => <option key={n} value={n}>{n.toLocaleString('en-US')} tokens</option>)}
        </select>
      </SettingRow>
      <SettingRow label="Keep model loaded" hint="How long Ollama keeps a model in memory after the last reply." htmlFor="set-keepalive">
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
      <SettingRow label="Installed models" hint="The local Ollama models Slate can run.">
        <span className={s.value}>{models.length === 0 ? 'None installed' : `${models.length} installed`}</span>
        <Chip font="sans" icon={health === 'ok' ? 'check' : 'cloud-off'} tone={health === 'ok' ? 'ok' : 'warn'}>
          {health === 'ok' ? 'Ollama running' : health === 'down' ? 'Ollama not running' : 'Checking Ollama'}
        </Chip>
      </SettingRow>
      <SettingRow label="Default model" hint="Used for new replies until you pick another one in the composer.">
        <span className={s.value}>{active ?? 'First installed model'}</span>
      </SettingRow>
      <SettingRow wide label="Model manager" hint="Pull a model by name, unload it from memory, delete it, or re-verify the local model folder.">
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
  return (
    <>
      <SettingRow wide label="Add a provider" hint="Cloud models run on the provider's servers. Slate stores the key in your OS keychain and sends it only to the endpoint below, never through this window.">
        <div className={s.inline}>
          <select className={s.select} value={presetId} onChange={e => setPresetId(e.target.value)} aria-label="Provider preset">
            {CLOUD_PRESETS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <Button
            size="sm" variant="primary" icon="plus"
            onClick={() => {
              const p = CLOUD_PRESETS.find(x => x.id === presetId)!;
              addProvider({ name: p.name, kind: p.kind, baseUrl: p.baseUrl, models: p.models });
            }}
          >Add</Button>
        </div>
      </SettingRow>
      {providers.length === 0 && (
        <SettingRow label="No cloud providers" hint="Add OpenAI, Anthropic, OpenRouter, Groq, or any OpenAI-compatible endpoint. Then pick a cloud model in the composer.">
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
        {guideOpen && (
          <div id="provider-guide" className={s.cloudGuide}>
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
          </div>
        )}
      </div>
      <SettingRow label="Cloud tools" hint="Cloud replies stream as plain text for now; tools, approvals and image attachments stay with local models.">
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
  const [saving, setSaving] = useState(false);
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
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Could not save the key to the OS keychain.');
    } finally {
      setSaving(false);
    }
  };
  const forgetKey = async () => {
    setError(null);
    try { await setCloudKey(p.id, ''); } catch { setError('Could not remove the key from the OS keychain.'); }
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
        <input className={s.input} value={p.name} aria-label="Provider name" onChange={e => patch({ name: e.target.value })} />
        <select className={s.select} value={p.kind} aria-label="Provider API" onChange={e => patch({ kind: e.target.value === 'anthropic' ? 'anthropic' : 'openai' })}>
          <option value="openai">OpenAI-compatible</option>
          <option value="anthropic">Anthropic</option>
        </select>
        <Button size="sm" variant="ghost" icon="trash" aria-label={`Remove ${p.name}`} onClick={() => remove(p.id)} />
      </div>
      <div className={s.cloudField}>
        <span className={s.cloudLabel}>
          API key{' '}
          {p.hasKey
            ? <Chip font="sans" icon="check" tone="ok">{`Saved${p.hint ? ` \u00b7\u00b7\u00b7\u00b7${p.hint}` : ''}`}</Chip>
            : <Chip font="sans" icon="cloud-off" tone="warn">Missing</Chip>}
        </span>
        <div className={s.inline}>
          <input
            className={s.input} type="password" value={key} spellCheck={false} autoComplete="off"
            placeholder={p.hasKey ? 'Replace key' : p.kind === 'anthropic' ? 'sk-ant-\u2026' : 'sk-\u2026'}
            onChange={e => setKey(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') void saveKey(); }}
            aria-label={`${p.name} API key`}
          />
          <Button size="sm" variant="primary" icon="check" onClick={() => void saveKey()} disabled={!key.trim() || saving}>Save</Button>
          {p.hasKey && <Button size="sm" variant="ghost" icon="trash" onClick={() => void forgetKey()}>Forget</Button>}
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
      <SettingRow label="Theme" hint="Twelve themes. Neutral ones are pure grey; the rest carry a tint.">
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
      <SettingRow label="Follow system" hint="Follow the operating system's light/dark setting, using your last theme of each tone.">
        <span className={s.value}>{a.followSystem ? `Following system · ${resolvedLabel}` : 'Manual'}</span>
        <Toggle checked={a.followSystem} onChange={v => set({ followSystem: v })} label="Follow system appearance" />
      </SettingRow>
      <SettingRow label="Font size">
        <Segmented label="Font size" value={a.fontSize} options={FONT_SIZES} onChange={v => set({ fontSize: v })} />
      </SettingRow>
      <SettingRow label="Density" hint="Row height and spacing in lists and menus.">
        <Segmented label="Density" value={a.density as 'compact' | 'comfortable' | 'spacious'} options={DENSITIES} onChange={v => set({ density: v })} />
      </SettingRow>
      <SettingRow label="Motion" hint="Reduced turns off slides and wipes; fades stay.">
        <Segmented label="Motion" value={a.reduceMotion as 'system' | 'full' | 'reduce'} options={MOTIONS} onChange={v => set({ reduceMotion: v })} />
      </SettingRow>
      <SettingRow label="Your messages" hint="Which side of the transcript your own messages sit on.">
        <Segmented label="Message alignment" value={a.userAlign as 'right' | 'left'} options={ALIGNS} onChange={v => set({ userAlign: v })} />
      </SettingRow>
      <SettingRow label="Code font">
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
      <SettingRow label="Auto-approve reads" hint="Let the agent read files in the workspace without asking.">
        <Toggle checked={reads} onChange={v => update({ autoApproveReads: v })} label="Auto-approve reads" />
      </SettingRow>
      <SettingRow label="Auto-approve edits" hint="Applies file edits without a review prompt. Diffs still land in Review.">
        <Toggle checked={edits} onChange={v => update({ autoApproveEdits: v })} label="Auto-approve edits" />
      </SettingRow>
      <SettingRow label="Auto-approve shell" hint="Run every command without asking. Only for sandboxes you trust.">
        <Toggle checked={shell} onChange={v => update({ autoApproveShell: v })} label="Auto-approve shell commands" />
      </SettingRow>
      <SettingRow wide label="Shell allowlist" hint="One exact argv prefix per line, e.g. npm test or git status. Matching commands skip the prompt.">
        <textarea
          className={s.textarea} value={list} spellCheck={false} rows={4}
          onChange={e => setList(e.target.value)}
          onBlur={() => update({ shellAllowlist: list.split('\n').map(v => v.trim()).filter(Boolean) })}
          aria-label="Shell allowlist"
        />
      </SettingRow>
      <SettingRow label="Allow outside workspace" hint="Let reads, edits and commands reach paths outside the project root.">
        <Toggle checked={outside} onChange={v => update({ allowOutsideWorkspace: v })} label="Allow access outside the workspace" />
      </SettingRow>
      <SettingRow label="Max tool steps" hint="Upper bound on tool calls in one agent run." htmlFor="set-steps">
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
      <SettingRow label="Send key" hint="Enter sends and Shift+Enter adds a line, or the other way round.">
        <Segmented
          label="Send key" value={ui.sendKey as 'enter' | 'ctrlEnter'}
          options={[{ value: 'enter', label: 'Enter' }, { value: 'ctrlEnter', label: 'Mod+Enter' }] as const}
          onChange={v => update({ ui: { sendKey: v } })}
        />
      </SettingRow>
      <SettingRow label="On startup" hint="Reopening the last session arrives with workspace restore; until then Slate starts on a fresh tab.">
        <Segmented
          label="Startup" value={ui.startup as 'restoreLast' | 'newSession'}
          options={[{ value: 'restoreLast', label: 'Restore last' }, { value: 'newSession', label: 'New session' }] as const}
          onChange={v => update({ ui: { startup: v } })}
          disabled
        />
      </SettingRow>
      <SettingRow label="Confirm destructive actions" hint="Ask before deleting, reverting or overwriting.">
        <Toggle checked={ui.confirmDestructive} onChange={v => update({ ui: { confirmDestructive: v } })} label="Confirm destructive actions" />
      </SettingRow>
      <SettingRow label="Show hints" hint="Inline key hints and empty-state guidance.">
        <Toggle checked={ui.showHints} onChange={v => update({ ui: { showHints: v } })} label="Show hints" />
      </SettingRow>
      <SettingRow label="Language" hint="Sets the document language for screen readers and spell-check." htmlFor="set-language">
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
  return (
    <>
      <SettingRow wide label="Create a profile" hint="Saves the current theme, density, font size and default model under a name.">
        <div className={s.inline}>
          <input className={s.input} value={name} onChange={e => setName(e.target.value)} placeholder="Work, Personal, Research…" maxLength={32} aria-label="New profile name" />
          <Button size="sm" variant="primary" disabled={!name.trim()} onClick={() => { createProfile(name, store); setName(''); }}>Create</Button>
        </div>
      </SettingRow>
      {profiles.map(p => (
        <SettingRow key={p.id} label={p.name} hint={`${THEMES.find(t => t.id === p.theme)?.label ?? p.theme} · ${p.density} · ${p.fontSize}px · ${p.defaultModel ?? 'first installed model'}`}>
          <span className={s.value}>{p.id === activeId ? 'Active' : ''}</span>
          {p.id !== activeId && <Button size="sm" onClick={() => applyProfile(p.id, store)}>Switch</Button>}
          <Button size="sm" variant="ghost" icon="trash" disabled={profiles.length <= 1} aria-label={`Delete profile ${p.name}`} onClick={() => deleteProfile(p.id, store)} />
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
      <SettingRow label="Voice mode" hint="Microphone input and speech are not part of this release. These preferences are kept for when they land.">
        <Chip font="sans" icon="mic" tone="warn">Not available yet</Chip>
      </SettingRow>
      <SettingRow label="Visualizer" hint="Style used by the voice stage.">
        <Segmented
          label="Voice visualizer" value={v.style as 'orb' | 'wave' | 'pillars'}
          options={[{ value: 'orb', label: 'Orb' }, { value: 'wave', label: 'Wave' }, { value: 'pillars', label: 'Pillars' }] as const}
          onChange={style => update({ voice: { style } })}
        />
      </SettingRow>
      <SettingRow label="Start minimized">
        <Toggle checked={v.startMinimized} onChange={startMinimized => update({ voice: { startMinimized } })} label="Start voice minimized" disabled />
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
      <SettingRow label="Slate"><span className={s.value}>Version {pkg.version}</span></SettingRow>
      <SettingRow label="Ollama" hint="Slate talks to the local Ollama daemon. Nothing leaves this computer.">
        <span className={s.value}>{version ? `Version ${version}` : 'Version unknown'}</span>
        <Chip font="sans" icon={health === 'ok' ? 'check' : 'cloud-off'} tone={health === 'ok' ? 'ok' : 'warn'}>{`Daemon: ${status}`}</Chip>
      </SettingRow>
      <SettingRow label="License"><span className={s.value}>MIT</span></SettingRow>
    </>
  );
}

/** Settings screen (Task 1.7): sections with a left list (top tabs when narrow); every control persists through updateSettings. */
export function SettingsView() {
  const { section, setView, closeView } = useMainView(useShallow(v => ({ section: v.section, setView: v.setView, closeView: v.closeView })));
  return (
    <section className={s.view} aria-label="Settings">
      <header className={s.head}>
        <Button size="sm" variant="ghost" icon="arrow-left" onClick={closeView}>Chat</Button>
        <h1 className={s.title}>Settings</h1>
      </header>
      <div className={s.layout}>
        <nav className={s.nav} aria-label="Settings sections">
          {SECTIONS.map(x => (
            <button
              key={x.id} type="button" className={s.navItem} aria-current={x.id === section ? 'page' : undefined}
              onClick={() => setView('settings', x.id)}
            >{x.label}</button>
          ))}
        </nav>
        <div className={s.panel}>
          <h2 className={s.sectionTitle}>{SECTIONS.find(x => x.id === section)?.label}</h2>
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
      </div>
    </section>
  );
}
