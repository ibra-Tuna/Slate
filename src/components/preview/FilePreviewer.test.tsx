import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mockBackend } from '../../test/ipc';
import { renderWithStore } from '../../test/render';
import FilePreviewer from './FilePreviewer';
import { attachmentId, previewKind } from './previewKind';

const file = (over: object) => ({ path: 'a.ts', content: 'const x = 1;\nlet y;', startLine: 1, totalLines: 2, truncated: false, binary: false, ...over });

describe('FilePreviewer', () => {
  it('renders read-only code with line numbers', async () => {
    mockBackend({ read_file: () => file({}) });
    renderWithStore(<FilePreviewer tabId="t" path="a.ts" markdownMode="source" />);
    expect(await screen.findByRole('region', { name: 'File contents' })).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    expect(document.querySelector('[class*="tok-"]')).toBeTruthy();
  });
  it('shows truncated and binary notices', async () => {
    mockBackend({ read_file: a => (a.path === 'b.bin' ? file({ binary: true, content: '' }) : file({ truncated: true, totalLines: 900 })) });
    const { unmount } = renderWithStore(<FilePreviewer tabId="t" path="a.ts" markdownMode="source" />);
    expect((await screen.findByText(/first 2 MB/)).textContent).toContain('truncated');
    unmount();
    renderWithStore(<FilePreviewer tabId="t" path="b.bin" markdownMode="source" />);
    expect(await screen.findByText('Binary file, not shown.')).toBeTruthy();
  });
  it('renders attachment images through attachment_url, opens the viewer and refuses other images', async () => {
    mockBackend({ attachment_url: () => 'data:image/png;base64,AA==' });
    const { unmount, store } = renderWithStore(<FilePreviewer tabId="t" path="attachments/p.png" markdownMode="source" />);
    expect(((await screen.findByRole('img')) as HTMLImageElement).src).toContain('data:image/png');
    fireEvent.click(screen.getByRole('button', { name: 'Open p.png full screen' }));
    expect(store.getState().imageViewer).toEqual({ src: 'data:image/png;base64,AA==', alt: 'p.png' });
    unmount();
    renderWithStore(<FilePreviewer tabId="t" path="docs/p.png" markdownMode="source" />);
    expect(await screen.findByText(/Slate cannot show this kind of file/) ).toBeTruthy();
  });
  it('strips the stored file extension when deriving an attachment id', () => {
    expect(attachmentId('attachments/p.png')).toBe('p');
    expect(attachmentId('attachments/abc123.webp')).toBe('abc123');
    expect(attachmentId('docs/p.png')).toBeNull();
  });
  it('classifies kinds', () => {
    expect(previewKind('a/README.md')).toBe('markdown');
    expect(previewKind('x.svg')).toBe('image');
    expect(previewKind('x.pdf')).toBe('pdf');
    expect(previewKind('Makefile')).toBe('text');
  });
  it('shows an error for unreadable files', async () => {
    mockBackend({ read_file: () => Promise.reject({ kind: 'NotFound', message: 'gone' }) });
    renderWithStore(<FilePreviewer tabId="t" path="a.ts" markdownMode="source" />);
    expect(await screen.findByText('gone')).toBeTruthy();
    fireEvent.click(document.body);
  });
});
