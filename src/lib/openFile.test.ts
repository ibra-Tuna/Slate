import { describe, expect, it } from 'vitest';
import { fileLinkPath } from './openFile';

describe('fileLinkPath', () => {
  it('accepts file: links and relative paths with an extension', () => {
    expect(fileLinkPath('file:src/a.ts')).toBe('src/a.ts');
    expect(fileLinkPath('./src/a.ts:12')).toBe('src/a.ts');
    expect(fileLinkPath('README.md')).toBe('README.md');
  });
  it('refuses external, absolute, traversing and anchor links', () => {
    for (const h of ['https://x.dev/a.ts', 'mailto:a@b.c', '#top', '//cdn/x.js', 'file:/etc/passwd', 'file:../a.ts', 'C:\\a.ts', 'docs', undefined]) {
      expect(fileLinkPath(h)).toBeNull();
    }
  });
});
