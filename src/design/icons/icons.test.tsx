import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AnimatedIcon } from './AnimatedIcon';
import { Icon } from './Icon';
import { ANIMATED_ICON_NAMES, HOVER_ICON_NAMES } from './names';
import { ROADMAP_ICON_SET } from './roadmap';
import { iconStroke } from './size';

describe('<Icon>', () => {
  it('renders a sprite <use> with size and optical stroke compensation', () => {
    const { container } = render(<Icon name="search" size={12} />);
    const svg = container.querySelector('svg')!;
    expect(svg.querySelector('use')!.getAttribute('href')).toBe('#i-search');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.style.width).toBe('12px');
    expect(svg.style.getPropertyValue('--icon-stroke')).toBe(String(iconStroke(12)));
    expect(iconStroke(12)).toBeGreaterThan(iconStroke(16));
  });

  it('uses the inline hover drop-in when asked and one exists', () => {
    const { container } = render(<><Icon name="settings" animate /><Icon name="plus" animate /></>);
    const [a, b] = [...container.querySelectorAll('svg')] as [SVGSVGElement, SVGSVGElement];
    expect(a.classList.contains('si-settings')).toBe(true);
    expect(a.querySelector('use')).toBeNull();
    expect(HOVER_ICON_NAMES.has('plus')).toBe(false);
    expect(b.querySelector('use')!.getAttribute('href')).toBe('#i-plus');
  });

  it('carries a label as role=img', () => {
    const { getByRole } = render(<Icon name="alert" label="Warning" />);
    expect(getByRole('img', { name: 'Warning' })).toBeTruthy();
  });
});

describe('<AnimatedIcon>', () => {
  it('renders every animated icon and pixel glyph', () => {
    for (const name of ANIMATED_ICON_NAMES) {
      const { container, unmount } = render(<AnimatedIcon name={name} />);
      const svg = container.querySelector('svg')!;
      expect(svg.classList.contains(`si-${name}`), name).toBe(true);
      expect(svg.children.length, name).toBeGreaterThan(0);
      unmount();
    }
  });

  it('sets data-state (default = first state) and updates it', () => {
    const { container, rerender } = render(<AnimatedIcon name="send-stop" />);
    const svg = () => container.querySelector('svg')!;
    expect(svg().dataset.state).toBe('send');
    rerender(<AnimatedIcon name="send-stop" state="stop" />);
    expect(svg().dataset.state).toBe('stop');
    rerender(<AnimatedIcon name="copy-check" state="copied" />);
    expect(svg().dataset.state).toBe('copied');
  });

  it('does not set data-state on non-state icons', () => {
    const { container } = render(<AnimatedIcon name="spinner" />);
    expect(container.querySelector('svg')!.hasAttribute('data-state')).toBe(false);
  });

  it('play restarts si-play on every new value', () => {
    const { container, rerender } = render(<AnimatedIcon name="check-draw" />);
    const svg = container.querySelector('svg')!;
    expect(svg.classList.contains('si-play')).toBe(false);
    const remove = vi.spyOn(svg.classList, 'remove');
    rerender(<AnimatedIcon name="check-draw" play={1} />);
    expect(svg.classList.contains('si-play')).toBe(true);
    rerender(<AnimatedIcon name="check-draw" play={2} />);
    expect(remove).toHaveBeenCalledWith('si-play');
    expect(remove).toHaveBeenCalledTimes(2);
    expect(svg.classList.contains('si-play')).toBe(true);
  });

  it('pauses loops and forces hover', () => {
    const { container } = render(<><AnimatedIcon name="spinner" paused /><AnimatedIcon name="trash" hover /></>);
    const [a, b] = [...container.querySelectorAll('svg')] as [SVGSVGElement, SVGSVGElement];
    expect(a.classList.contains('si-paused')).toBe(true);
    expect(b.classList.contains('si-hover')).toBe(true);
  });

  it('gives every instance its own mask ids, referenced by its own parts', () => {
    const { container } = render(<><AnimatedIcon name="theme-toggle" /><AnimatedIcon name="theme-toggle" /><AnimatedIcon name="mic-toggle" /></>);
    const ids = [...container.querySelectorAll('[id]')].map(e => e.id);
    expect(ids.length).toBeGreaterThanOrEqual(4);
    expect(new Set(ids).size).toBe(ids.length);
    for (const svg of container.querySelectorAll('svg')) {
      const own = new Set([...svg.querySelectorAll('[id]')].map(e => e.id));
      for (const el of svg.querySelectorAll('[mask], [clip-path]')) {
        const ref = /url\(#([^)]+)\)/.exec(el.getAttribute('mask') ?? el.getAttribute('clip-path') ?? '')?.[1] ?? '';
        expect(own.has(ref)).toBe(true);
      }
    }
  });

  it('pixel glyphs default to 48px with the pixel class', () => {
    const { container } = render(<AnimatedIcon name="empty-chat" />);
    const svg = container.querySelector('svg')!;
    expect(svg.classList.contains('si-pixel')).toBe(true);
    expect(svg.style.width).toBe('48px');
  });

  // ICON-1: the markup is the static rest pose; motion lives only in animated.css, which
  // reduced motion switches off (checked above and in e2e/icons.spec.ts).
  it('ICON-1 rest pose snapshot of the §5.10 set', () => {
    const markup: Record<string, string> = {};
    for (const { name } of Object.values(ROADMAP_ICON_SET)) {
      const { container, unmount } = render(<AnimatedIcon name={name} />);
      markup[name] = container.innerHTML.replace(/\bsi\w*?-(?=si-)/g, 'UID-');
      unmount();
    }
    expect(markup).toMatchSnapshot();
  });
});
