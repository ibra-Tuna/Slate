// @vitest-environment node
import { describe, expect, it } from 'vitest';
// @ts-expect-error untyped .mjs script module
import { isKeyFilePath, scanEntries } from './scan-secrets.mjs';

describe('secret scanner rules (CODE-100)', () => {
  it('scans .pem and .npmrc contents, not only a fixed extension list', () => {
    // Built at runtime so the repository never contains a real-looking key literal.
    const header = ['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' ');
    const token = ['ghp', 'AbCdEfGhIjKlMnOpQrStUvWx'].join('_');
    const findings = scanEntries([
      { file: 'certs/server.pem', line: 1, text: header },
      { file: '.npmrc', line: 2, text: `//registry.npmjs.org/:_authToken=${token}` },
      { file: 'docs/example.md', line: 3, text: 'a harmless line' },
    ]);
    expect(findings.map((f: { file: string; rule: string }) => `${f.file}:${f.rule}`)).toEqual([
      'certs/server.pem:private-key-block',
      '.npmrc:github-token',
    ]);
  });

  it('reports key and certificate files by extension', () => {
    expect(isKeyFilePath('certs/dev.pem')).toBe(true);
    expect(isKeyFilePath('.npmrc')).toBe(false);
    expect(isKeyFilePath('secrets/server.KEY')).toBe(true);
    expect(isKeyFilePath('signing.pfx')).toBe(true);
    expect(isKeyFilePath('signing.p12')).toBe(true);
    expect(isKeyFilePath('src/main.ts')).toBe(false);
  });
});
