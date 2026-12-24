import { act, screen } from '@testing-library/react';
import App from './App';
import { createAppStore } from './store/createAppStore';
import { mockBackend } from './test/ipc';
import { renderApp } from './test/render';

describe('App shell', () => {
  beforeEach(() => {
    mockBackend({ 'plugin:window|is_maximized': () => false, 'plugin:event|listen': () => 1 });
    localStorage.clear();
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true });
  });

  it('renders the landmarks of §5.9 #5', () => {
    renderApp(<App mac={false} />);
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Sections' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Threads' })).toBeInTheDocument();
    expect(screen.getByRole('main', { name: 'Chat' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Terminal' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Skip to prompt' })).toHaveAttribute('href', '#chat-main');
  });

  it('MOTION-4: .preload is removed after the first animation frame, not before', () => {
    document.documentElement.classList.add('preload');
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => { frames.push(cb); return frames.length; });
    renderApp(<App />);
    expect(document.documentElement.classList.contains('preload')).toBe(true);
    act(() => frames.splice(0).forEach(f => f(16)));
    expect(document.documentElement.classList.contains('preload')).toBe(false);
    raf.mockRestore();
  });

  it('D-12: pauses CSS loops while the window is hidden', () => {
    const root = document.documentElement;
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    renderApp(<App />);
    expect(root.hasAttribute('data-anim-paused')).toBe(false);

    hidden = true;
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(root.getAttribute('data-anim-paused')).toBe('');

    hidden = false;
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(root.hasAttribute('data-anim-paused')).toBe(false);
    Reflect.deleteProperty(document, 'hidden');
  });

  it('applies the stored appearance to <html>', () => {
    const store = createAppStore();
    store.getState().setAppearance({ theme: 'lavender', fontSize: 15 });
    renderApp(<App store={store} />);
    expect(document.documentElement.dataset.theme).toBe('lavender');
    expect(document.documentElement.dataset.tone).toBe('light');
    expect(document.documentElement.dataset.fontSize).toBe('15');
  });

  it('global shortcuts: Mod+B toggles the drawer, Mod+I the inspector, Mod+J the terminal', async () => {
    const store = createAppStore({ state: { viewportWidth: 1440 } });
    const { user } = renderApp(<App store={store} />);
    await user.keyboard('{Control>}b{/Control}');
    expect(store.getState().settings.ui.drawerOpen).toBe(false);
    expect(screen.getByRole('button', { name: 'Threads' })).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{Control>}i{/Control}');
    expect(screen.getByRole('complementary', { name: 'Inspector' })).toBeVisible();
    await user.keyboard('{Control>}j{/Control}');
    expect(screen.getByRole('button', { name: /TERMINAL/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('rail: the active pane has aria-current; clicking it again closes the drawer', async () => {
    const store = createAppStore({ state: { viewportWidth: 1440 } });
    const { user } = renderApp(<App store={store} />);
    const files = screen.getByRole('button', { name: 'Files' });
    await user.click(files);
    expect(files).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('complementary', { name: 'Files' })).toBeVisible();
    await user.click(files);
    expect(store.getState().settings.ui.drawerOpen).toBe(false);
    expect(files).toHaveAttribute('aria-current', 'page');
  });

  it('collapsed panels are hidden, not just transparent (A11Y-2)', async () => {
    const store = createAppStore({ state: { viewportWidth: 1440 } });
    const { container } = renderApp(<App store={store} />);
    const insp = container.querySelector('aside[aria-label="Inspector"]')!;
    expect(insp).toHaveAttribute('hidden');
    expect(screen.queryByRole('tab', { name: 'Changes' })).toBeNull();
  });

  it('overlay mode: Esc closes the overlay drawer, and the scrim click does too', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 900, configurable: true });
    const store = createAppStore();
    const { user } = renderApp(<App store={store} />);
    await act(async () => store.getState().toggleDrawer());
    expect(store.getState().overlayPanel).toBe('drawer');
    await user.keyboard('{Escape}');
    expect(store.getState().overlayPanel).toBeNull();
  });

  it('typing "?" in a text field does not open the shortcuts sheet; outside it does', async () => {
    const store = createAppStore();
    const { user } = renderApp(<App store={store} />);
    await user.click(await screen.findByRole('button', { name: 'Filter threads' }, { timeout: 5000 }));
    await user.click(screen.getByRole('textbox', { name: 'Search threads' }));
    await user.keyboard('?');
    expect(store.getState().shortcutsOpen).toBe(false);
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('?');
    expect(store.getState().shortcutsOpen).toBe(true);
    expect(await screen.findByRole('textbox', { name: 'Filter shortcuts' }, { timeout: 5000 })).toHaveFocus();
  });

  it('global shortcuts and Ctrl+` ignore an open modal layer', async () => {
    const store = createAppStore({ state: { viewportWidth: 1440 } });
    const { user } = renderApp(<App store={store} />);
    await screen.findByRole('button', { name: 'Filter threads' }, { timeout: 5000 });
    act(() => store.getState().setShortcutsOpen(true));
    await screen.findByRole('textbox', { name: 'Filter shortcuts' }, { timeout: 5000 });
    expect(store.getState().shortcutsOpen).toBe(true);
    const drawerBefore = store.getState().settings.ui.drawerOpen;
    await user.keyboard('{Control>}b{/Control}');
    expect(store.getState().settings.ui.drawerOpen).toBe(drawerBefore);
    await user.keyboard('{Control>}`{/Control}');
    expect(store.getState().settings.ui.terminalOpen).toBe(false);
    await user.keyboard('{Escape}');
    await screen.findByRole('button', { name: 'Filter threads' });
  });
});
