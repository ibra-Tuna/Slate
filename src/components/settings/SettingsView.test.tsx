import { beforeEach, describe, expect, it } from 'vitest';
import pkg from '../../../package.json';
import type { CatalogModel, CloudProviderInput, ProviderCatalog } from '../../shared/bindings';
import { mockBackend } from '../../test/ipc';
import { createAppStore } from '../../store/createAppStore';
import { fireEvent } from '@testing-library/react';
import { renderWithStore, screen, waitFor, within } from '../../test/render';
import { useModelsRuntime } from '../models/modelsRuntime';
import { useTelemetry } from '../telemetry/telemetryStore';
import { useVoiceStore } from '../../voice/voiceStore';
import { rowDomId, SETTING_ROWS, type SettingRowSpec } from './registry';
import { SettingsView } from './SettingsView';
import { useMainView } from './viewStore';

beforeEach(() => {
  useMainView.setState({ view: 'settings', section: 'general' });
  useModelsRuntime.setState({ ollamaVersion: null });
  useTelemetry.setState({ running: [], gpu: null, spills: [], unavailable: false, loaded: false });
  mockBackend({ ollama_version: () => '0.13.2' });
});

describe('settings view', () => {
  it('general: context size, thinking and keep-alive persist through updateSettings', async () => {
    const persisted: unknown[] = [];
    const store = createAppStore({ backend: { persistSettings: s => { persisted.push(s); }, persistDelayMs: 5 } });
    store.getState().setModels([{ name: 'slate-unified', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
    const { user } = renderWithStore(<SettingsView />, { store });
    await user.selectOptions(screen.getByLabelText('Context size'), '16384');
    await user.selectOptions(screen.getByLabelText('Thinking'), 'on');
    await user.selectOptions(screen.getByLabelText('Keep model loaded'), '30m');
    const s = store.getState().settings;
    expect([s.contextLength, s.thinkingSetting, s.keepAlive]).toEqual([16384, 'on', '30m']);
    await waitFor(() => expect(persisted.length).toBeGreaterThan(0));
    // Default model and Model folder now live in Settings → Models.
    expect(screen.queryByLabelText('Default model')).toBeNull();
    expect(screen.queryByLabelText('Model folder')).toBeNull();
  });

  it('models: default model selector persists through updateSettings', async () => {
    useMainView.setState({ section: 'models' });
    const store = createAppStore();
    store.getState().setModels([
      { name: 'slate-unified', modifiedAt: '', sizeBytes: 1, details: { families: [] } },
      { name: 'slate-router', modifiedAt: '', sizeBytes: 1, details: { families: [] } },
    ]);
    const { user } = renderWithStore(<SettingsView />, { store });
    await user.selectOptions(screen.getByLabelText('Default model'), 'slate-router');
    expect(store.getState().settings.defaultModel).toBe('slate-router');
  });

  it('defaults thinking to explicit off and shows the selected model support', async () => {
    const store = createAppStore();
    store.getState().setModels([{ name: 'slate-chat', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
    store.getState().setCapabilities({
      name: 'slate-chat', capabilities: ['completion', 'thinking'], thinkingValues: [false, true], thinkingDefault: true,
      maxContextLength: 131072, fitContext: 16384, parameterSize: null, quantizationLevel: null,
    });
    renderWithStore(<SettingsView />, { store });
    expect(screen.getByLabelText('Thinking')).toHaveValue('off');
    expect(await screen.findByTestId('thinking-model-note')).toHaveTextContent(/thinking on\/off/);
    expect(screen.getByTestId('thinking-model-note')).toHaveTextContent(/default on/);
  });

  it('context row shows effective/max and a warning when the model or fit lowers the ceiling', async () => {
    const store = createAppStore();
    store.getState().setModels([{ name: 'slate-chat', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
    store.getState().setCapabilities({
      name: 'slate-chat', capabilities: ['completion'], thinkingValues: [], thinkingDefault: null,
      maxContextLength: 131072, fitContext: 16384, parameterSize: null, quantizationLevel: null,
    });
    store.getState().updateSettings({ contextLength: 65536 });
    renderWithStore(<SettingsView />, { store });
    expect(screen.getByTestId('context-effective')).toHaveTextContent('Effective 16,384 tokens');
    expect(screen.getByTestId('context-effective')).toHaveTextContent('model max 131,072');
    expect(screen.getByTestId('context-effective')).toHaveTextContent('VRAM fit 16,384');
    expect(screen.getByTestId('context-tier')).toHaveTextContent('Context tight');
    expect(screen.getByTestId('context-warning')).toHaveTextContent(/VRAM fit/);
  });

  it('warns when a loaded model is CPU-only (GPU-only policy)', async () => {
    useTelemetry.setState({
      running: [{ name: 'slate-chat', sizeBytes: 3e9, sizeVramBytes: 0, contextLength: 8192, expiresAt: '', fullyOnGpu: false, offloadBytes: 3e9, fitsVram: false }],
      gpu: null, spills: [], unavailable: false, loaded: true,
    });
    try {
      const store = createAppStore();
      store.getState().setModels([{ name: 'slate-chat', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
      renderWithStore(<SettingsView />, { store });
      expect(screen.getByTestId('context-tier')).toHaveTextContent('CPU-only blocked');
      expect(screen.getByTestId('context-warning')).toHaveTextContent(/GPU-only policy/);
    } finally {
      useTelemetry.setState({ running: [], gpu: null, spills: [], unavailable: false, loaded: false });
    }
  });

  it('warns before a remote Ollama address is saved without allowing remote', async () => {
    const { user } = renderWithStore(<SettingsView />);
    const input = screen.getByLabelText('Ollama address');
    await user.clear(input);
    await user.type(input, 'http://10.0.0.5:11434');
    expect(await screen.findByTestId('ollama-url-warning')).toHaveTextContent('Allow remote Ollama');
    await user.clear(input);
    await user.type(input, 'ftp://example.com');
    expect(screen.getByTestId('ollama-url-warning')).toHaveTextContent('http:// or https://');
    await user.clear(input);
    await user.type(input, 'not a url');
    expect(screen.getByTestId('ollama-url-warning')).toHaveTextContent('Enter a full');
  });

  it('model folder is editable in Models and offers the real default path from the core', async () => {
    useMainView.setState({ section: 'models' });
    mockBackend({
      default_model_root: () => 'C:\\Users\\me\\Documents\\Slate-Models\\models',
      update_settings: () => null, get_settings: () => ({}),
    });
    const { user, store } = renderWithStore(<SettingsView />);
    expect(await screen.findByRole('button', { name: 'Use default path' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use default path' }));
    expect(store.getState().settings.modelRoot).toBe('C:\\Users\\me\\Documents\\Slate-Models\\models');
  });

  it('invalid Ollama URLs stay local until committed; valid URLs persist', async () => {
    const persisted: unknown[] = [];
    const store = createAppStore({ backend: { persistSettings: s => { persisted.push(s); }, persistDelayMs: 5 } });
    const { user } = renderWithStore(<SettingsView />, { store });
    const input = screen.getByLabelText('Ollama address');
    await user.clear(input);
    await user.type(input, 'http://10.0.0.5:11434');
    expect(store.getState().settings.ollamaBaseUrl).toBe('http://localhost:11434');
    expect(await screen.findByTestId('ollama-url-warning')).toHaveTextContent('Allow remote Ollama');
    await user.click(screen.getByRole('switch', { name: 'Allow a remote Ollama address' }));
    expect(store.getState().settings.ollamaBaseUrl).toBe('http://10.0.0.5:11434');
    await user.clear(input);
    await user.type(input, 'not a url');
    await user.tab();
    expect(store.getState().settings.ollamaBaseUrl).toBe('http://10.0.0.5:11434');
    await waitFor(() => expect(persisted.length).toBeGreaterThan(0));
    expect((persisted.at(-1) as { ollamaBaseUrl: string }).ollamaBaseUrl).toBe('http://10.0.0.5:11434');
  });

  it('models: embeds the full model manager with default selector, folder and free GPU memory', async () => {
    useMainView.setState({ section: 'models' });
    mockBackend({
      list_models: () => [{ name: 'slate-unified', modifiedAt: '', sizeBytes: 1, details: { families: [] } }],
      show_model: () => ({ name: 'slate-unified', capabilities: ['completion', 'thinking', 'tools', 'vision'], thinkingValues: [false, true], thinkingDefault: true }),
      list_running_models: () => [],
      ollama_version: () => '0.13.2',
    });
    const store = createAppStore();
    store.getState().setHealth('ok');
    store.getState().setModels([{ name: 'slate-unified', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
    renderWithStore(<SettingsView />, { store });
    expect(screen.getByLabelText('Default model')).toBeInTheDocument();
    expect(screen.getByLabelText('Model folder')).toBeInTheDocument();
    expect(await screen.findByTestId('models-panel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Free GPU memory' })).toBeInTheDocument();
    expect(screen.getByText('Ollama running')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open model manager' })).toBeNull();
    const installed = await screen.findByRole('list', { name: 'Installed models' });
    expect(within(installed).getByText('slate-unified')).toBeInTheDocument();
  });

  it('agent: model roles picker switches auto/manual and persists slots', async () => {
    useMainView.setState({ section: 'agent' });
    const store = createAppStore();
    store.getState().setModels([
      { name: 'slate-chat', modifiedAt: '', sizeBytes: 1, details: { families: [] } },
      { name: 'slate-tool', modifiedAt: '', sizeBytes: 1, details: { families: [] } },
      { name: 'slate-router', modifiedAt: '', sizeBytes: 1, details: { families: [] } },
    ]);
    const { user } = renderWithStore(<SettingsView />, { store });
    expect(store.getState().settings.modelRoles).toEqual({ mode: 'auto', chat: null, tool: null, router: null, vision: null, embeddings: null });
    expect(screen.getByLabelText('Router role')).toBeEnabled();
    await user.selectOptions(screen.getByLabelText('Router role'), 'slate-router');
    expect(store.getState().settings.modelRoles?.mode).toBe('auto');
    await user.click(screen.getByRole('radio', { name: 'Manual' }));
    expect(store.getState().settings.modelRoles?.mode).toBe('manual');
    expect(store.getState().settings.modelRoles?.router).toBe('slate-router');
    await user.selectOptions(screen.getByLabelText('Router role'), 'slate-router');
    await user.selectOptions(screen.getByLabelText('Tool caller role'), 'slate-tool');
    expect(store.getState().settings.modelRoles).toEqual({
      mode: 'manual', chat: null, tool: 'slate-tool', router: 'slate-router', vision: null, embeddings: null,
    });
    await user.selectOptions(screen.getByLabelText('Router role'), '');
    expect(store.getState().settings.modelRoles?.router).toBeNull();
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

  it('appearance: theme radio group supports arrow-key selection', async () => {
    useMainView.setState({ section: 'appearance' });
    const { user, store } = renderWithStore(<SettingsView />);
    const dark = screen.getByRole('radio', { name: 'Dark' });
    dark.focus();
    await user.keyboard('{ArrowRight}');
    expect(store.getState().settings.appearance.theme).toBe('oled');
    expect(screen.getByRole('radio', { name: 'OLED' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(store.getState().settings.appearance.theme).toBe('lavender');
    expect(screen.getByRole('radio', { name: 'Lavender' })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(store.getState().settings.appearance.theme).toBe('dark');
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

    const catalogModel = (providerId: string, id: string, contextMax: number | null = null): CatalogModel => ({
      id: `cloud:${providerId}:${id}`, providerModelId: id, displayName: id, providerId,
      contextMax, maxInputTokens: contextMax, maxOutputTokens: null,
      capabilities: { completion: true, tools: true, vision: false, thinking: true, embeddings: false },
      thinkingValues: [], thinkingDefault: null, fitContext: null, residency: null, metadataError: null,
    });

    const catalogFor = (inputs: CloudProviderInput[], models: CatalogModel[]): ProviderCatalog => ({
      providers: inputs.map(input => ({
        id: input.id, name: input.name, kind: input.kind, baseUrl: input.baseUrl,
        auth: input.kind === 'anthropic' ? 'xApiKey' : 'bearer', remote: true, local: false,
        enabled: true, hasKey: true, error: null,
        models: input.discover ? models : input.models.map(id => catalogModel(input.id, id, 131072)),
      })),
      diagnostics: [], generatedAt: '',
    });

    const renderCloud = async (opts: { models?: string[]; hasKey?: boolean; fetch?: (id: string, kind: 'openai' | 'anthropic', base: string) => Promise<Array<string | CatalogModel>> }) => {
      useMainView.setState({ section: 'cloud' });
      const store = createAppStore({ backend: {
        secretStatus: async () => (opts.hasKey === false ? { stored: false, hint: null } : { stored: true, hint: 'oss0' }),
      } });
      addGroq(store, opts.models ?? ['openai/gpt-oss-20b']);
      await store.getState().refreshCloudKeys();
      mockBackend({
        ollama_version: () => '0.13.2',
        provider_catalog: args => {
          const inputs = (args.providers ?? []) as CloudProviderInput[];
          const input = inputs[0];
          if (!input) return { providers: [], diagnostics: [], generatedAt: '' } satisfies ProviderCatalog;
          if (!input.discover || !opts.fetch) return catalogFor(inputs, []);
          return Promise.resolve().then(() => opts.fetch!(input.id, input.kind, input.baseUrl)).then(list =>
            catalogFor(inputs, list.map(m => typeof m === 'string' ? catalogModel(input.id, m) : m)));
        },
      });
      const view = renderWithStore(<SettingsView />, { store });
      fireEvent.click(screen.getByTestId('cloud-provider-toggle'));
      return view;
    };

    it('existing provider cards start collapsed and expand from the summary', async () => {
      useMainView.setState({ section: 'cloud' });
      const store = createAppStore({ backend: {
        secretStatus: async () => ({ stored: false, hint: null }),
      } });
      addGroq(store, ['openai/gpt-oss-20b']);
      await store.getState().refreshCloudKeys();
      renderWithStore(<SettingsView />, { store });
      expect(screen.queryByLabelText('Groq models')).not.toBeInTheDocument();
      const toggle = screen.getByTestId('cloud-provider-toggle');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(await screen.findByLabelText('Groq models')).toHaveValue('openai/gpt-oss-20b');
    });

    it('a newly added provider opens for editing', async () => {
      useMainView.setState({ section: 'cloud' });
      const { user } = renderWithStore(<SettingsView />);
      await user.click(screen.getByRole('button', { name: 'Add' }));
      const toggle = screen.getByTestId('cloud-provider-toggle');
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByLabelText('OpenAI API key')).toBeInTheDocument();
    });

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

    it('show/hide key uses the authored eye-toggle animated icon states', async () => {
      const { user } = await renderCloud({ hasKey: true });
      const show = screen.getByRole('button', { name: 'Show key' });
      expect(show.querySelector('svg.si-eye-toggle')).toHaveAttribute('data-state', 'hidden');
      await user.click(show);
      const hide = screen.getByRole('button', { name: 'Hide key' });
      expect(hide.querySelector('svg.si-eye-toggle')).toHaveAttribute('data-state', 'shown');
    });

    it('the groq preset ships free-plan ids only', async () => {
      useMainView.setState({ section: 'cloud' });
      const { user } = renderWithStore(<SettingsView />);
      await user.selectOptions(screen.getByLabelText('Provider preset'), 'groq');
      await user.click(screen.getByRole('button', { name: 'Add' }));
      const box = screen.getByLabelText('Groq models');
      expect(box).toHaveValue('openai/gpt-oss-20b\nopenai/gpt-oss-120b\nopenai/gpt-oss-safeguard-20b\nqwen/qwen3.8-27b');
      expect((box as HTMLTextAreaElement).value).not.toContain('llama-3');
    });

    it('stores catalog context limits and shows them on the provider card', async () => {
      const { user, store } = await renderCloud({
        fetch: async id => [catalogModel(id, 'openai/gpt-oss-safeguard-20b', 131072)],
      });
      await user.click(screen.getByRole('button', { name: 'Fetch models from provider' }));
      expect(await screen.findByTestId('cloud-model-context')).toHaveTextContent('128k');
      expect(store.getState().cloud.providers[0]?.contextByModel?.['openai/gpt-oss-safeguard-20b']).toBe(131072);
    });

    it('ignores stale provider catalog metadata after the endpoint changes', async () => {
      useMainView.setState({ section: 'cloud' });
      const store = createAppStore({ backend: {
        secretStatus: async () => ({ stored: true, hint: 'oss0' }),
      } });
      store.getState().addCloudProvider({ name: 'Groq', kind: 'openai', baseUrl: 'https://old.example/v1', models: ['old-model'] });
      await store.getState().refreshCloudKeys();
      let releaseFirst!: (catalog: ProviderCatalog) => void;
      let calls = 0;
      mockBackend({
        ollama_version: () => '0.13.2',
        provider_catalog: () => {
          calls += 1;
          if (calls === 1) return new Promise<ProviderCatalog>(resolve => { releaseFirst = resolve; });
          return { providers: [], diagnostics: [], generatedAt: '' };
        },
      });
      renderWithStore(<SettingsView />, { store });
      await waitFor(() => expect(releaseFirst).toBeTypeOf('function'));
      fireEvent.click(screen.getByTestId('cloud-provider-toggle'));
      fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'https://new.example/v1' } });
      const p = store.getState().cloud.providers[0]!;
      releaseFirst(catalogFor([{ id: p.id, name: p.name, kind: p.kind, baseUrl: 'https://old.example/v1', models: ['old-model'], discover: false }], []));
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(store.getState().cloud.providers[0]?.contextByModel).toBeUndefined();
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

    it('keeps the interface startup control live', async () => {
      useMainView.setState({ section: 'interface' });
      const first = renderWithStore(<SettingsView />);
      const startup = document.getElementById(rowDomId('interface.startup'))!;
      expect(within(startup).queryByText('Not available yet')).not.toBeInTheDocument();
      const restore = within(startup).getByRole('radio', { name: 'Restore last' });
      expect(restore).toBeEnabled();
      await first.user.click(within(startup).getByRole('radio', { name: 'New session' }));
      expect(first.store.getState().settings.ui.startup).toBe('newSession');
    });

    it('voice: controls are ungated and persist devices, gain, VAD, models and modes', async () => {
      useMainView.setState({ section: 'voice' });
      mockBackend({
        ollama_version: () => '0.13.2',
        voice_list_input_devices: () => [{ id: 'mic-1', name: 'Studio mic', kind: 'input', isDefault: true, channels: 1, sampleRate: 48000 }],
        voice_list_output_devices: () => [{ id: 'spk-1', name: 'Desk speakers', kind: 'output', isDefault: true, channels: 2, sampleRate: 48000 }],
        model_catalog: () => ({
          modelRoot: 'E:\\Local Models\\models', rootExists: true, errors: [],
          models: [
            { id: 'stt-parakeet-ultra', name: 'parakeet-ultra', engine: 'parakeetOnnx', roles: ['stt'], folder: null, files: [], capabilities: ['speech-to-text'], contextLength: null, sampleRate: 16000, license: 'CC-BY-4.0', attribution: null, status: 'ready', detail: null },
            { id: 'tts-chatterbox-nano-v2', name: 'chatterbox-nano-v2', engine: 'chatterboxOnnx', roles: ['tts'], folder: null, files: [], capabilities: ['text-to-speech'], contextLength: null, sampleRate: 24000, license: 'MIT', attribution: null, status: 'ready', detail: null },
          ],
        }),
      });
      const { user, store } = renderWithStore(<SettingsView />);
      expect(screen.queryByText('Not available yet')).not.toBeInTheDocument();
      expect(document.getElementById(rowDomId('voice.mode'))).toHaveTextContent('Local microphone capture');
      expect(screen.getByRole('radio', { name: 'Orb' })).toBeEnabled();

      await screen.findByRole('option', { name: 'Studio mic (default)' });
      await user.selectOptions(screen.getByLabelText('Input device'), 'mic-1');
      await user.selectOptions(screen.getByLabelText('Output device'), 'spk-1');
      fireEvent.change(screen.getByLabelText('Microphone gain'), { target: { value: '2.5' } });
      await screen.findByRole('option', { name: 'chatterbox-nano-v2' });
      await user.selectOptions(screen.getByLabelText('Voice', { selector: 'select' }), 'tts-chatterbox-nano-v2');
      await screen.findByRole('option', { name: 'parakeet-ultra' });
      await user.selectOptions(screen.getByLabelText('Speech model'), 'stt-parakeet-ultra');
      fireEvent.change(screen.getByLabelText('VAD sensitivity'), { target: { value: '0.8' } });
      await user.click(screen.getByRole('switch', { name: 'Voice activity detection' }));
      await user.click(screen.getByRole('switch', { name: 'Speak replies automatically' }));
      await user.click(screen.getByRole('switch', { name: 'Push to talk' }));
      await user.click(screen.getByRole('switch', { name: 'Start voice minimized' }));
      await user.click(screen.getByRole('radio', { name: 'Wave' }));

      expect(store.getState().settings.voice).toMatchObject({
        inputDeviceId: 'mic-1', outputDeviceId: 'spk-1', micGain: 2.5, voiceId: 'tts-chatterbox-nano-v2',
        sttModel: 'stt-parakeet-ultra', vadSensitivity: 0.8, vadEnabled: false, autoSpeak: false,
        pushToTalk: true, startMinimized: true, style: 'wave',
      });
      expect(document.getElementById(rowDomId('voice.ttsRate'))).toHaveTextContent('Model default');
      await user.selectOptions(screen.getByLabelText('Speech recognition engine'), 'parakeet');
      await user.selectOptions(screen.getByLabelText('Speech engine'), 'chatterbox');
      expect(store.getState().settings.voice.sttEngine).toBe('parakeet');
      expect(store.getState().settings.voice.ttsEngine).toBe('chatterbox');
    });

    it('voice: Open voice mode switches to Chat so the composer voice panel is visible', async () => {
      useMainView.setState({ section: 'voice' });
      mockBackend({ ollama_version: () => '0.13.2', voice_start: () => 'voice-1', voice_stop: () => null });
      const { user } = renderWithStore(<SettingsView />);
      await user.click(screen.getByRole('button', { name: 'Open voice mode' }));
      expect(useMainView.getState().view).toBe('chat');
      expect(useVoiceStore.getState().open).toBe(true);
    });

    it('voice: names unavailable device/voice discovery honestly', async () => {
      useMainView.setState({ section: 'voice' });
      mockBackend({ ollama_version: () => '0.13.2', model_catalog: () => ({ modelRoot: '', rootExists: false, models: [], errors: ['No model folder configured.'] }) });
      renderWithStore(<SettingsView />);
      expect((await screen.findAllByText('Could not list audio devices; system default will be used.')).length).toBeGreaterThan(0);
      expect((await screen.findAllByText('No model folder configured.')).length).toBeGreaterThan(0);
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
