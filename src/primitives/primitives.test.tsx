import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { allowsNativeContextMenu, useSuppressNativeContextMenu } from '../hooks/useNativeContextMenu';
import { Toaster } from '../overlays/Toaster';
import { createAppStore } from '../store/createAppStore';
import { renderWithStore } from '../test/render';
import { Chip } from './Chip';
import { IconButton } from './IconButton';
import { Kbd } from './Kbd';
import { Segmented } from './Segmented';
import { Splitter } from './Splitter';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './Tabs';
import { Toggle } from './Toggle';
import { Tooltip, TooltipProvider } from './Tooltip';

function SplitterHarness({ onReset = () => {} }: { onReset?: () => void }) {
  const [v, setV] = useState(300);
  return <Splitter orientation="vertical" label="Resize" value={v} min={240} max={420} onChange={setV} onReset={() => { setV(280); onReset(); }} />;
}

describe('Splitter', () => {
  it('is a focusable separator with aria values; arrows move 16px, Home/End clamp, Enter resets', async () => {
    const user = userEvent.setup();
    const reset = vi.fn();
    render(<SplitterHarness onReset={reset} />);
    const sep = screen.getByRole('separator', { name: 'Resize' });
    expect(sep).toHaveAttribute('aria-valuemin', '240');
    expect(sep).toHaveAttribute('aria-valuemax', '420');
    sep.focus();
    await user.keyboard('{ArrowRight}');
    expect(sep).toHaveAttribute('aria-valuenow', '316');
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(sep).toHaveAttribute('aria-valuenow', '284');
    await user.keyboard('{End}');
    expect(sep).toHaveAttribute('aria-valuenow', '420');
    await user.keyboard('{Home}');
    expect(sep).toHaveAttribute('aria-valuenow', '240');
    await user.keyboard('{Enter}');
    expect(sep).toHaveAttribute('aria-valuenow', '280');
    fireEvent.doubleClick(sep);
    expect(reset).toHaveBeenCalledTimes(2);
  });

  it('throttles a drag to one update per frame and commits once on release', async () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    render(<Splitter orientation="vertical" label="Resize" value={300} min={240} max={420} onChange={onChange} onCommit={onCommit} onReset={() => {}} />);
    const sep = screen.getByRole('separator');
    fireEvent.pointerDown(sep, { button: 0, pointerId: 1, clientX: 100 });
    expect(document.documentElement.dataset.resizing).toBe('vertical');
    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 140 });
    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 160 });
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(360);
    fireEvent.pointerUp(sep, { pointerId: 1, clientX: 160 });
    expect(onCommit).toHaveBeenCalledOnce();
    expect(onCommit).toHaveBeenLastCalledWith(360);
    expect(document.documentElement.dataset.resizing).toBeUndefined();
  });

  it('clamps a drag and never commits past the bounds', async () => {
    const onCommit = vi.fn();
    render(<Splitter orientation="horizontal" invert label="Terminal" value={240} min={120} max={480} onChange={() => {}} onCommit={onCommit} onReset={() => {}} />);
    const sep = screen.getByRole('separator');
    fireEvent.pointerDown(sep, { button: 0, pointerId: 1, clientY: 100 });
    fireEvent.pointerMove(sep, { pointerId: 1, clientY: -1000 });
    await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
    fireEvent.pointerUp(sep, { pointerId: 1, clientY: -1000 });
    expect(onCommit).toHaveBeenLastCalledWith(480);
  });

  it('inverted splitters grow toward the start', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onCommit = vi.fn();
    render(<Splitter orientation="horizontal" invert label="Terminal" value={240} min={120} max={480} onChange={onChange} onCommit={onCommit} onReset={() => {}} />);
    screen.getByRole('separator').focus();
    await user.keyboard('{ArrowUp}');
    expect(onChange).toHaveBeenLastCalledWith(256);
    expect(onCommit).toHaveBeenLastCalledWith(256);
  });

  it('rubber-bands visually past the bound while dragging, then springs back on release', async () => {
    const onCommit = vi.fn();
    render(<Splitter orientation="vertical" label="Resize" value={300} min={240} max={420} onChange={() => {}} onCommit={onCommit} onReset={() => {}} />);
    const sep = screen.getByRole('separator');
    fireEvent.pointerDown(sep, { button: 0, pointerId: 1, clientX: 100 });
    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 1200 });
    await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
    expect(sep).toHaveAttribute('data-overscroll', '');
    expect((sep as HTMLElement).style.transform).toBe('translateX(14px)');
    expect(sep).toHaveAttribute('aria-valuenow', '300');
    fireEvent.pointerUp(sep, { pointerId: 1, clientX: 1200 });
    expect(sep).not.toHaveAttribute('data-overscroll');
    expect((sep as HTMLElement).style.transform).toBe('');
    expect(onCommit).toHaveBeenLastCalledWith(420);
  });

  it('hard-clamps without overshoot under reduced motion', async () => {
    document.documentElement.dataset.motion = 'reduce';
    try {
      const onCommit = vi.fn();
      render(<Splitter orientation="horizontal" invert label="Terminal" value={240} min={120} max={480} onChange={() => {}} onCommit={onCommit} onReset={() => {}} />);
      const sep = screen.getByRole('separator');
      fireEvent.pointerDown(sep, { button: 0, pointerId: 1, clientY: 100 });
      fireEvent.pointerMove(sep, { pointerId: 1, clientY: -1000 });
      await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
      expect(sep).not.toHaveAttribute('data-overscroll');
      expect((sep as HTMLElement).style.transform).toBe('');
      fireEvent.pointerUp(sep, { pointerId: 1, clientY: -1000 });
      expect(onCommit).toHaveBeenLastCalledWith(480);
    } finally {
      delete document.documentElement.dataset.motion;
    }
  });
});

describe('Tooltip', () => {
  it('renders in a portal (outside overflow containers) with the label and shortcut', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <TooltipProvider>
        <div style={{ overflow: 'hidden' }}>
          <Tooltip label="Toggle inspector" shortcut="Mod+I"><button>btn</button></Tooltip>
        </div>
      </TooltipProvider>,
    );
    await user.hover(screen.getByText('btn'));
    const tip = await screen.findByRole('tooltip', {}, { timeout: 2000 });
    expect(tip).toHaveTextContent('Toggle inspector');
    expect(container.contains(tip)).toBe(false);
    expect(document.body.contains(tip)).toBe(true);
  });

  it('IconButton names itself with aria-label and exposes the shortcut', () => {
    render(<TooltipProvider><IconButton icon="panel-right" label="Toggle inspector" shortcut="Mod+I" pressed /></TooltipProvider>);
    const b = screen.getByRole('button', { name: 'Toggle inspector' });
    expect(b).toHaveAttribute('aria-pressed', 'true');
    expect(b).toHaveAttribute('aria-keyshortcuts', expect.stringMatching(/^(Control|Meta)\+I$/));
  });
});

describe('Tabs, Segmented, Toggle, Chip, Kbd', () => {
  it('tabs use roving tabindex with arrow keys', async () => {
    const user = userEvent.setup();
    render(
      <Tabs defaultValue="a">
        <TabsList aria-label="Views">
          <TabsTrigger value="a">A</TabsTrigger>
          <TabsTrigger value="b">B</TabsTrigger>
        </TabsList>
        <TabsContent value="a">pane a</TabsContent>
        <TabsContent value="b">pane b</TabsContent>
      </Tabs>,
    );
    await user.click(screen.getByRole('tab', { name: 'A' }));
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'B' })).toHaveFocus();
    expect(screen.getByRole('tab', { name: 'B' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('pane b')).toBeVisible();
  });

  it('segmented is a radiogroup with arrow-key selection', async () => {
    const user = userEvent.setup();
    const Harness = () => {
      const [v, setV] = useState<'compact' | 'comfortable' | 'spacious'>('comfortable');
      return <Segmented label="Density" value={v} onChange={setV} options={[{ value: 'compact', label: 'Compact' }, { value: 'comfortable', label: 'Comfortable' }, { value: 'spacious', label: 'Spacious' }]} />;
    };
    render(<Harness />);
    const current = screen.getByRole('radio', { name: 'Comfortable' });
    expect(current).toHaveAttribute('tabindex', '0');
    current.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Spacious' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Spacious' })).toHaveFocus();
  });

  it('toggle is a switch', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Toggle checked={false} onChange={onChange} label="Keyboard hints" />);
    await user.click(screen.getByRole('switch', { name: 'Keyboard hints' }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('status chips carry an icon and a word, kbd renders key caps', () => {
    const { container } = render(<><Chip tone="warn" icon="alert">Needs approval</Chip><Chip tone="ok" iconNode={<svg data-custom-icon />}>Saved</Chip><Kbd combo="Mod+Shift+K" /></>);
    expect(screen.getByText('Needs approval').parentElement!.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('svg[data-custom-icon]')).not.toBeNull();
    expect(container.querySelectorAll('kbd span')).toHaveLength(3);
  });
});

describe('Toaster', () => {
  it('status vs alert roles, action runs and dismisses, auto-dismiss pauses on hover', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const store = createAppStore();
    renderWithStore(<Toaster />, { store });
    const run = vi.fn();
    act(() => { store.getState().pushToast({ message: 'Saved', tone: 'success', ms: 1000 }); });
    act(() => { store.getState().pushToast({ message: 'Failed', tone: 'danger', action: { label: 'Retry', run } }); });
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    expect(screen.getByRole('alert')).toHaveTextContent('Failed');
    fireEvent.mouseEnter(screen.getByRole('status'));
    act(() => { vi.advanceTimersByTime(1500); });
    expect(screen.getByRole('status')).toBeInTheDocument();
    fireEvent.mouseLeave(screen.getByRole('status'));
    act(() => { vi.advanceTimersByTime(1100); });
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(run).toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    vi.useRealTimers();
  });
});

describe('native context menu (D-13)', () => {
  function Harness() {
    useSuppressNativeContextMenu();
    return <><p>text</p><input aria-label="field" /><div className="xterm"><span>term</span></div></>;
  }
  it('is suppressed except in text inputs and the terminal', () => {
    render(<Harness />);
    const fire = (el: Element) => { const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented; };
    expect(fire(screen.getByText('text'))).toBe(true);
    expect(fire(screen.getByRole('textbox', { name: 'field' }))).toBe(false);
    expect(fire(screen.getByText('term'))).toBe(false);
    expect(allowsNativeContextMenu(null)).toBe(false);
  });
});
