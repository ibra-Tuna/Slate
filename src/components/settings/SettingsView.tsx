import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import pkg from '../../../package.json';
import { THEMES } from '../../design/themes';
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
  { id: 'appearance', label: 'Appearance' },
  { id: 'about', label: 'About' },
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

function General() {
  const store = useAppStoreApi();
  const { models, defaultModel, modelRoot, contextLength, keepAlive } = useAppStore(useShallow(st => ({
    models: st.models, defaultModel: st.settings.defaultModel ?? '', modelRoot: st.settings.modelRoot, contextLength: st.settings.contextLength, keepAlive: st.settings.keepAlive,
  })));
  const update = store.getState().updateSettings;
  const ctxOptions = CONTEXT_SIZES.includes(contextLength) ? CONTEXT_SIZES : [...CONTEXT_SIZES, contextLength].sort((a, b) => a - b);
  const names = models.map(m => m.name);
  return (
    <>
      <SettingRow label="Default model" hint="Used for new replies. The model picker in the composer changes the same setting." htmlFor="set-default-model">
        <select id="set-default-model" className={s.select} value={defaultModel} onChange={e => update({ defaultModel: e.target.value || null })}>
          <option value="">First installed model</option>
          {defaultModel && !names.includes(defaultModel) && <option value={defaultModel}>{defaultModel} (not installed)</option>}
          {names.map(n => <option key={n} value={n}>{n}</option>)}
        </select>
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

function Appearance() {
  const store = useAppStoreApi();
  const a = useAppStore(st => st.settings.appearance);
  const set = store.getState().setAppearance;
  return (
    <>
      <SettingRow label="Theme" hint="Twelve themes. Neutral ones are pure grey; the rest carry a tint.">
        <div className={s.themes} role="radiogroup" aria-label="Theme">
          {THEMES.map(t => (
            <button
              key={t.id} type="button" role="radio" aria-checked={a.theme === t.id} className={s.theme}
              data-tone={t.tone} onClick={() => set({ theme: t.id, followSystem: false })}
              style={{ '--sw-canvas': t.swatch.canvas, '--sw-sidebar': t.swatch.sidebar, '--sw-rail': t.swatch.rail, '--sw-ink': t.swatch.ink, '--sw-line': t.swatch.line } as React.CSSProperties}
            >
              <span className={s.swatch} aria-hidden="true"><span className={s.swRail} /><span className={s.swSide} /><span className={s.swInk} /></span>
              <span className={s.themeName}>{t.label}</span>
            </button>
          ))}
        </div>
      </SettingRow>
      <SettingRow label="Follow system" hint="Switch between your last dark and light theme with the operating system.">
        <Toggle checked={a.followSystem} onChange={v => set({ followSystem: v })} label="Follow system appearance" />
      </SettingRow>
      <SettingRow label="Font size">
        <Segmented label="Font size" value={a.fontSize} options={FONT_SIZES} onChange={v => set({ fontSize: v })} />
      </SettingRow>
      <SettingRow label="Density" hint="Row height and spacing in lists and menus.">
        <Segmented label="Density" value={a.density as 'compact' | 'comfortable' | 'spacious'} options={DENSITIES} onChange={v => set({ density: v })} />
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
          {section === 'appearance' && <Appearance />}
          {section === 'about' && <About />}
        </div>
      </div>
    </section>
  );
}
