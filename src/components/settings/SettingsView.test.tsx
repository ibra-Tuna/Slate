import { beforeEach, describe, expect, it, vi } from 'vitest';
import pkg from '../../../package.json';
import { replayIntro } from '../../boot/boot';
import { mockBackend } from '../../test/ipc';
import { createAppStore } from '../../store/createAppStore';
import { renderWithStore, screen, waitFor, within } from '../../test/render';
import { useModelsRuntime } from '../models/modelsRuntime';
import { rowDomId, SETTING_ROWS, type SettingRowSpec } from './registry';
import { SettingsView } from './SettingsView';
import { useMainView } from './viewStore';

vi.mock('../../boot/boot', () => ({ replayIntro: vi.fn(() => Promise.resolve()) }));

beforeEach(() => {
  useMainView.setState({ view: 'settings', section: 'general' });
  useModelsRuntime.setState({ ollamaVersion: null });
  mockBackend({ ollama_version: () => '0.13.2' });
});

describe('settings view', () => {
  it('general: default model, context size and keep-alive persist through updateSettings', async () => {
    const persisted: unknown[] = [];
    const store = createAppStore({ backend: { persistSettings: s => { persisted.push(s); }, persistDelayMs: 5 } });
    store.getState().setModels([{ name: 'slate-chat', modifiedAt: '', sizeBytes: 1, details: { families: [] } }, { name: 'slate-vision', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
    const { user } = renderWithStore(<SettingsView />, { store });
    await user.selectOptions(screen.getByLabelText('Default model'), 'slate-vision');
    await user.selectOptions(screen.getByLabelText('Context size'), '16384');
    await user.selectOptions(screen.getByLabelText('Keep model loaded'), '30m');
    const s = store.getState().settings;
    expect([s.defaultModel, s.contextLength, s.keepAlive]).toEqual(['slate-vision', 16384, '30m']);
    await waitFor(() => expect(persisted.length).toBeGreaterThan(0));
  });

  it('model folder is editable and offers the default path verbatim', async () => {
    const { user, store } = renderWithStore(<SettingsView />);
    const input = screen.getByLabelText('Model folder');
    expect(input).toHaveAttribute('placeholder', 'C:\\Users\\you\\Documents\\Slate-Models\\models');
    await user.click(screen.getByRole('button', { name: 'Use default path' }));
    expect(store.getState().settings.modelRoot).toBe('C:\\Users\\you\\Documents\\Slate-Models\\models');
  });

  it('models: summarises the installed models and opens the model manager', async () => {
    useMainView.setState({ section: 'models' });
    const store = createAppStore();
    store.getState().setHealth('ok');
    store.getState().setModels([
      { name: 'slate-chat', modifiedAt: '', sizeBytes: 1, details: { families: [] } },
      { name: 'slate-vision', modifiedAt: '', sizeBytes: 1, details: { families: [] } },
    ]);
    const { user } = renderWithStore(<SettingsView />, { store });
    expect(screen.getByText('2 installed')).toBeInTheDocument();
    expect(screen.getByText('Ollama running')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open model manager' }));
    expect(useMainView.getState().view).toBe('models');
  });

  it('appearance: 12 themes, font size and density update the store', async () => {
    useMainView.setState({ section: 'appearance' });
    const { user, store } = renderWithStore(<SettingsView />);
    expect(screen.getAllByRole('radio', { name: /^(Dark|OLED|Nocturne|Moss|Dusk|Espresso|Nord|Oceanic|Light|Sand|Mist|Lavender)$/ })).toHaveLength(12);
    await user.click(screen.getByRole('radio', { name: 'Sand' }));
    expect(store.getState().settings.appearance.theme).toBe('sand');
    await user.click(screen.getByRole('radio', { name: '16px' }));
    await user.click(screen.getByRole('radio', { name: 'Compact' }));
    const a = store.getState().settings.appearance;
    expect([a.fontSize, a.density]).toEqual([16, 'compact']);
    expect(screen.getByRole('radio', { name: 'Sand' })).toHaveAttribute('aria-checked', 'true');
  });

  it('appearance: Replay intro triggers the startup overlay from a quiet ghost button', async () => {
    useMainView.setState({ section: 'appearance' });
    const { user } = renderWithStore(<SettingsView />);
    const button = screen.getByRole('button', { name: 'Replay startup intro' });
    expect(button).toHaveTextContent('Replay intro');
    await user.click(button);
    expect(vi.mocked(replayIntro)).toHaveBeenCalledTimes(1);
  });

  it('about: Slate version, Ollama version and daemon status', async () => {
    useMainView.setState({ section: 'about' });
    const store = createAppStore();
    store.getState().setHealth('ok');
    renderWithStore(<SettingsView />, { store });
    expect(screen.getByText(`Version ${pkg.version}`)).toBeInTheDocument();
    expect(await screen.findByText('Version 0.13.2')).toBeInTheDocument();
    expect(screen.getByText('Daemon: Running')).toBeInTheDocument();
  });

  it('Chat button returns to the conversation', async () => {
    const { user } = renderWithStore(<SettingsView />);
    await user.click(screen.getByRole('button', { name: 'Chat' }));
    expect(useMainView.getState().view).toBe('chat');
  });

  describe('cloud provider models', () => {
    beforeEach(() => { localStorage.clear(); });

    const addGroq = (store: ReturnType<typeof createAppStore>, models: string[]) => {
      store.getState().addCloudProvider({ name: 'Groq', kind: 'openai', baseUrl: 'https://api.groq.com/openai/v1', models });
    };

    const renderCloud = async (opts: { models?: string[]; hasKey?: boolean; fetch?: (id: string, kind: 'openai' | 'anthropic', base: string) => Promise<string[]> }) => {
      useMainView.setState({ section: 'cloud' });
      const store = createAppStore({ backend: {
        secretStatus: async () => (opts.hasKey === false ? { stored: false, hint: null } : { stored: true, hint: 'oss0' }),
        providerModels: opts.fetch,
      } });
      addGroq(store, opts.models ?? ['openai/gpt-oss-20b']);
      await store.getState().refreshCloudKeys();
      return renderWithStore(<SettingsView />, { store });
    };

    it('fetch models fills the textarea and names the count', async () => {
      const { user } = await renderCloud({ fetch: async () => ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b'] });
      await user.click(screen.getByRole('button', { name: 'Fetch models from provider' }));
      expect(await screen.findByText('2 models fetched')).toBeInTheDocument();
      expect(screen.getByLabelText('Groq models')).toHaveValue('openai/gpt-oss-20b\nqwen/qwen3.8-27b');
    });

    it('clears the fetched count once the list is edited by hand', async () => {
      const { user } = await renderCloud({ fetch: async () => ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b'] });
      await user.click(screen.getByRole('button', { name: 'Fetch models from provider' }));
      expect(await screen.findByText('2 models fetched')).toBeInTheDocument();
      await user.type(screen.getByLabelText('Groq models'), '\nopenai/gpt-oss-120b');
      expect(screen.queryByText('2 models fetched')).not.toBeInTheDocument();
    });

    it('a rejected key is named honestly and keeps the old list', async () => {
      const { user } = await renderCloud({ fetch: async () => { throw { kind: 'Secret' }; } });
      await user.click(screen.getByRole('button', { name: 'Fetch models from provider' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Key rejected by the provider');
      expect(screen.getByLabelText('Groq models')).toHaveValue('openai/gpt-oss-20b');
    });

    it('a missing list is not mistaken for an empty one', async () => {
      const { user } = await renderCloud({ fetch: async () => { throw { kind: 'Config' }; } });
      await user.click(screen.getByRole('button', { name: 'Fetch models from provider' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('No model list at this endpoint');
      expect(screen.getByLabelText('Groq models')).toHaveValue('openai/gpt-oss-20b');
    });

    it('fetch models is disabled without a stored key', async () => {
      await renderCloud({ hasKey: false });
      expect(screen.getByRole('button', { name: 'Fetch models from provider' })).toBeDisabled();
    });

    it('the button is disabled while fetching', async () => {
      let done!: (v: string[]) => void;
      const { user } = await renderCloud({ fetch: () => new Promise<string[]>(r => { done = r; }) });
      const button = screen.getByRole('button', { name: 'Fetch models from provider' });
      await user.click(button);
      expect(button).toBeDisabled();
      done(['qwen/qwen3.8-27b']);
      expect(await screen.findByText('1 model fetched')).toBeInTheDocument();
    });

    it('the groq preset ships free-plan ids only', async () => {
      useMainView.setState({ section: 'cloud' });
      const { user } = renderWithStore(<SettingsView />);
      await user.selectOptions(screen.getByLabelText('Provider preset'), 'groq');
      await user.click(screen.getByRole('button', { name: 'Add' }));
      const box = screen.getByLabelText('Groq models');
      expect(box).toHaveValue('openai/gpt-oss-20b\nopenai/gpt-oss-120b\nqwen/qwen3.8-27b');
      expect((box as HTMLTextAreaElement).value).not.toContain('llama-3');
    });
  });

  describe('provider guide', () => {
    beforeEach(() => { localStorage.clear(); });

    const openGuide = async () => {
      useMainView.setState({ section: 'cloud' });
      const view = renderWithStore(<SettingsView />);
      await view.user.click(screen.getByRole('button', { name: 'Provider guide' }));
      return view;
    };

    it('starts collapsed, expands, and lists free groq ids only', async () => {
      useMainView.setState({ section: 'cloud' });
      const { user } = renderWithStore(<SettingsView />);
      expect(screen.queryByText('https://api.groq.com/openai/v1')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Provider guide' }));
      expect(screen.getByText('https://api.groq.com/openai/v1')).toBeInTheDocument();
      expect(screen.getByText(/openai\/gpt-oss-20b/)).toBeInTheDocument();
      expect(screen.queryByText(/llama-3/)).not.toBeInTheDocument();
    });

    it('names every built-in provider and the custom option', async () => {
      await openGuide();
      const guide = within(document.getElementById('provider-guide')!);
      for (const name of ['OpenAI', 'Anthropic', 'OpenRouter', 'Groq', 'Custom OpenAI-compatible']) {
        expect(guide.getByText(name)).toBeInTheDocument();
      }
      expect(screen.getByText(/Verified 2026-12-13/)).toBeInTheDocument();
    });
  });

  describe('registry-driven rows', () => {
    it('renders every registry row with its label and hint', () => {
      for (const spec of SETTING_ROWS as readonly SettingRowSpec[]) {
        useMainView.setState({ section: spec.section });
        const { unmount } = renderWithStore(<SettingsView />);
        const row = document.querySelector(`[data-setting="${spec.id}"]`);
        expect(row, spec.id).not.toBeNull();
        expect(row as HTMLElement).toHaveTextContent(spec.label);
        if (spec.hint) expect(row as HTMLElement).toHaveTextContent(spec.hint);
        unmount();
      }
    });

    it('gates the startup and voice controls with a reason and a disabled fieldset', () => {
      useMainView.setState({ section: 'interface' });
      const first = renderWithStore(<SettingsView />);
      const startup = document.getElementById(rowDomId('interface.startup'))!;
      expect(within(startup).getByText('Not available yet')).toBeInTheDocument();
      expect(within(startup).getByText(/workspace restore is not in this build/i)).toBeInTheDocument();
      expect(within(startup).getByRole('radio', { name: 'Restore last' })).toBeDisabled();
      first.unmount();

      useMainView.setState({ section: 'voice' });
      renderWithStore(<SettingsView />);
      const mode = document.getElementById(rowDomId('voice.mode'))!;
      expect(within(mode).getByText(/not in this release/i)).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Orb' })).toBeDisabled();
      expect(screen.getByRole('radio', { name: 'Wave' })).toBeDisabled();
      expect(screen.getByRole('switch', { name: 'Start voice minimized' })).toBeDisabled();
    });

    it('search crosses sections, then clears and focuses the found row', async () => {
      const { user } = renderWithStore(<SettingsView />);
      const box = screen.getByRole('searchbox', { name: 'Search settings' });
      await user.type(box, 'visualizer');
      const hit = await screen.findByRole('button', { name: /Visualizer/ });
      expect(screen.getByRole('heading', { name: 'Voice' })).toBeInTheDocument();
      expect(screen.queryByText('Installed models')).not.toBeInTheDocument();

      await user.click(hit);
      expect(useMainView.getState().section).toBe('voice');
      expect(box).toHaveValue('');
      expect(document.activeElement).toBe(document.getElementById(rowDomId('voice.visualizer')));
    });

    it('search names the miss instead of showing an empty panel', async () => {
      const { user } = renderWithStore(<SettingsView />);
      await user.type(screen.getByRole('searchbox', { name: 'Search settings' }), 'qwertyuiop');
      expect(await screen.findByRole('status')).toHaveTextContent('No setting matches "qwertyuiop".');
    });
  });
});
