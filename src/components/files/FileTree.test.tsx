import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { FileNode } from '../../shared/bindings';
import { createAppStore } from '../../store/createAppStore';
import { emitToChannel, mockBackend } from '../../test/ipc';
import { renderWithStore } from '../../test/render';
import { FileTree } from './FileTree';

const file = (path: string): FileNode => ({ path, name: path.split('/').pop()!, isDir: false, children: null });
const dir = (path: string): FileNode => ({ path, name: path.split('/').pop()!, isDir: true, children: null });

function backend(initial: Record<string, FileNode[]>) {
  const listing = { ...initial };
  let channel: unknown = null;
  const calls = mockBackend({
    read_directory: a => listing[String(a.path)] ?? [],
    watch_workspace: a => { channel = a.channel; return null; },
    unwatch_workspace: () => null,
  });
  return { listing, calls, emit: (b: unknown[]) => emitToChannel(channel, [b]) };
}

describe('FileTree', () => {
  it('loads folders lazily and exposes the tree roles', async () => {
    const { calls } = backend({ '': [dir('src'), file('README.md')], src: [file('src/a.ts')] });
    render(<FileTree tabId="t1" />);
    const tree = await screen.findByRole('tree', { name: 'Files' });
    expect(tree).toBeTruthy();
    const src = screen.getByRole('treeitem', { name: /src/ });
    expect(src.getAttribute('aria-expanded')).toBe('false');
    expect(src.querySelector('svg.si-chevron-toggle')).toHaveAttribute('data-state', 'collapsed');
    expect(calls.filter(c => c.cmd === 'read_directory')).toHaveLength(1);
    fireEvent.click(src);
    expect(await screen.findByRole('treeitem', { name: /a\.ts/ })).toBeTruthy();
    expect(src.querySelector('svg.si-chevron-toggle')).toHaveAttribute('data-state', 'expanded');
    expect(screen.getByRole('treeitem', { name: /a\.ts/ }).getAttribute('aria-level')).toBe('2');
    expect(calls.filter(c => c.cmd === 'read_directory').map(c => c.args.path)).toEqual(['', 'src']);
  });

  it('supports keyboard navigation', async () => {
    backend({ '': [dir('src'), file('README.md')], src: [file('src/a.ts')] });
    render(<FileTree tabId="t1" />);
    const src = await screen.findByRole('treeitem', { name: /src/ });
    src.focus();
    fireEvent.keyDown(src, { key: 'ArrowRight' });
    const a = await screen.findByRole('treeitem', { name: /a\.ts/ });
    fireEvent.keyDown(src, { key: 'ArrowRight' });
    await waitFor(() => expect(document.activeElement).toBe(a));
    fireEvent.keyDown(a, { key: 'ArrowLeft' });
    await waitFor(() => expect(document.activeElement).toBe(src));
    fireEvent.keyDown(src, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement?.getAttribute('data-path')).toBe(src.nextElementSibling?.getAttribute('data-path')));
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    await waitFor(() => expect(document.activeElement).toBe(src));
    fireEvent.keyDown(src, { key: 'ArrowLeft' });
    expect(src.getAttribute('aria-expanded')).toBe('false');
  });

  it('FS-1: a change re-reads only the affected loaded folder', async () => {
    const { listing, calls, emit } = backend({ '': [dir('src'), dir('docs')], src: [file('src/a.ts')], docs: [file('docs/x.md')] });
    render(<FileTree tabId="t1" />);
    fireEvent.click(await screen.findByRole('treeitem', { name: /src/ }));
    await screen.findByRole('treeitem', { name: /a\.ts/ });
    listing.src = [file('src/a.ts'), file('src/x.ts')];
    const before = calls.filter(c => c.cmd === 'read_directory').length;
    act(() => emit([{ kind: 'created', path: 'src/x.ts' }]));
    expect(await screen.findByRole('treeitem', { name: /x\.ts/ })).toBeTruthy();
    const reads = calls.filter(c => c.cmd === 'read_directory').slice(before);
    expect(reads.map(c => c.args.path)).toEqual(['src']);
  });

  it('shows a retryable error when the folder cannot be read', async () => {
    mockBackend({ read_directory: () => Promise.reject({ kind: 'Io', message: 'permission denied' }), watch_workspace: () => null, unwatch_workspace: () => null });
    render(<FileTree tabId="t1" />);
    expect((await screen.findByRole('alert')).textContent).toContain('permission denied');
  });

  it('CODE-81: remembers expanded folders per tab across pane switches', async () => {
    const { calls } = backend({ '': [dir('src'), file('README.md')], src: [file('src/a.ts')] });
    const store = createAppStore();
    store.getState().addTab({ id: 't1', title: 'T', workspaceRoot: '/ws' });
    const first = renderWithStore(<FileTree tabId="t1" />, { store });
    fireEvent.click(await screen.findByRole('treeitem', { name: /src/ }));
    await screen.findByRole('treeitem', { name: /a\.ts/ });
    first.unmount();
    renderWithStore(<FileTree tabId="t1" />, { store });
    expect(await screen.findByRole('treeitem', { name: /src/ })).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('treeitem', { name: /a\.ts/ })).toBeTruthy();
    expect(calls.filter(c => c.cmd === 'read_directory').map(c => c.args.path)).toContain('src');
  });

  it('CODE-81: shows a retryable error row under a folder that cannot be read', async () => {
    let fail = true;
    mockBackend({
      read_directory: a => {
        const path = String(a.path);
        if (path === 'src' && fail) return Promise.reject({ kind: 'Io', message: 'permission denied' });
        return path === '' ? [dir('src')] : [file(`${path}/a.ts`)];
      },
      watch_workspace: () => null,
      unwatch_workspace: () => null,
    });
    render(<FileTree tabId="t1" />);
    fireEvent.click(await screen.findByRole('treeitem', { name: /src/ }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('permission denied');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('treeitem', { name: /a\.ts/ })).toBeTruthy();
  });

  it('windows a wide folder and keeps logical positions for the screen reader', async () => {
    const wide = Array.from({ length: 300 }, (_, i) => file(`f-${String(i).padStart(3, '0')}.ts`));
    backend({ '': wide });
    render(<FileTree tabId="t1" />);
    const tree = await screen.findByRole('tree', { name: 'Files' });
    const initial = screen.getAllByRole('treeitem');
    expect(initial.length).toBeLessThan(60);
    expect(tree).toHaveAttribute('aria-label', 'Files');

    const lastCached = initial.at(-1)!;
    expect(lastCached).toHaveAttribute('aria-setsize', '300');
    expect(lastCached).toHaveAttribute('aria-posinset', String(initial.length));

    const scroller = screen.getByTestId('file-tree');
    scroller.scrollTop = 26 * 200;
    fireEvent.scroll(scroller);
    const far = await screen.findByRole('treeitem', { name: 'f-200.ts' });
    expect(far).toHaveAttribute('aria-posinset', '201');
    expect(screen.getAllByRole('treeitem').length).toBeLessThan(60);
  });
});
