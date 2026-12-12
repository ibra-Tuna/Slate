import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { LayerStack } from './LayerStack';
import { LayerStackProvider } from './LayerStackProvider';
import { Menu } from './Menu';
import { Popover } from './Popover';
import { TooltipProvider } from './Tooltip';

function Harness() {
  const [dialog, setDialog] = useState(false);
  const [pop, setPop] = useState(false);
  return (
    <>
      <button onClick={() => setDialog(true)}>open dialog</button>
      <Menu
        label="Actions"
        trigger={<button>actions</button>}
        items={[{ id: 'd', label: 'Open dialog', onSelect: () => setDialog(true) }]}
      />
      <Dialog open={dialog} onClose={() => setDialog(false)} title="Dialog" footer={<Button onClick={() => setDialog(false)}>Done</Button>}>
        <input aria-label="first field" data-autofocus />
        <Popover open={pop} onOpenChange={setPop} label="More" trigger={<button>more</button>}>
          <p>popover body</p>
        </Popover>
      </Dialog>
    </>
  );
}
const renderHarness = () => {
  const user = userEvent.setup();
  render(<LayerStackProvider><TooltipProvider><Harness /></TooltipProvider></LayerStackProvider>);
  return user;
};

describe('LayerStack', () => {
  it('routes Esc to the topmost layer only and returns focus to each opener', () => {
    const stack = new LayerStack();
    const a = document.createElement('button');
    const b = document.createElement('button');
    document.body.append(a, b);
    const closeA = vi.fn(), closeB = vi.fn();
    a.focus();
    const popA = stack.push({ kind: 'dialog', onEscape: closeA });
    b.focus();
    const popB = stack.push({ kind: 'popover', onEscape: closeB });
    expect(stack.handleEscape()).toBe(true);
    expect(closeB).toHaveBeenCalledTimes(1);
    expect(closeA).not.toHaveBeenCalled();
    document.body.focus();
    popB();
    expect(document.activeElement).toBe(b);
    popA();
    expect(document.activeElement).toBe(a);
    expect(stack.handleEscape()).toBe(false);
    a.remove(); b.remove();
  });

  it('a non-top layer closing does not steal focus from the newer layer', () => {
    const stack = new LayerStack();
    const trigger = document.createElement('button');
    const input = document.createElement('input');
    document.body.append(trigger, input);
    trigger.focus();
    const popMenu = stack.push({ kind: 'menu', returnFocus: true, onEscape: () => {} });
    stack.push({ kind: 'dialog', onEscape: () => {} });
    input.focus();
    popMenu();
    expect(document.activeElement).toBe(input);
    trigger.remove(); input.remove();
  });

  it('Esc with a popover open inside a dialog closes the popover only', async () => {
    const user = renderHarness();
    await user.click(screen.getByText('open dialog'));
    await user.click(screen.getByText('more'));
    expect(screen.getByText('popover body')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByText('popover body')).toBeNull();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('A11Y-1: the dialog focuses its first field synchronously on open', () => {
    renderHarness();
    act(() => screen.getByText('open dialog').click());
    expect(screen.getByRole('textbox', { name: 'first field' })).toHaveFocus();
  });

  it('A11Y-3: closing returns focus to the opener', async () => {
    const user = renderHarness();
    const opener = screen.getByText('open dialog');
    await user.click(opener);
    await user.keyboard('{Escape}');
    expect(opener).toHaveFocus();
  });

  it('A11Y-3: a dialog launched from a menu returns focus to the menu trigger', async () => {
    const user = renderHarness();
    const trigger = screen.getByText('actions');
    trigger.focus();
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('menuitem', { name: 'Open dialog' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'first field' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('traps Tab inside the dialog', async () => {
    const user = renderHarness();
    await user.click(screen.getByText('open dialog'));
    const first = screen.getByRole('button', { name: 'Close' });
    const done = screen.getByRole('button', { name: 'Done' });
    done.focus();
    await user.tab();
    expect(first).toHaveFocus();
    await user.tab({ shift: true });
    expect(done).toHaveFocus();
  });
});
