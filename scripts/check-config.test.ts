// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const conf = JSON.parse(readFileSync(`${root}src-tauri/tauri.conf.json`, 'utf8')) as {
  app: { security: { csp: string | Record<string, string>; assetProtocol?: { enable?: boolean; scope?: string[] } } };
};
const cargo = readFileSync(`${root}src-tauri/Cargo.toml`, 'utf8');

function tauriFeatures(toml: string): string[] {
  const line = toml.split('\n').find((l) => /^tauri\s*=/.test(l));
  if (!line) throw new Error('tauri dependency not found in Cargo.toml');
  const m = /features\s*=\s*\[([^\]]*)\]/.exec(line);
  return m?.[1] ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]!) : [];
}

function cspString(): string {
  const csp = conf.app.security.csp;
  return typeof csp === 'string' ? csp : Object.entries(csp).map(([k, v]) => `${k} ${v}`).join('; ');
}

describe('tauri config invariants', () => {
  it('protocol-asset feature is present iff assetProtocol.enable is true', () => {
    const enabled = conf.app.security.assetProtocol?.enable === true;
    expect(tauriFeatures(cargo).includes('protocol-asset')).toBe(enabled);
  });

  it('asset scope is limited to attachments', () => {
    expect(conf.app.security.assetProtocol?.scope).toEqual(['$APPLOCALDATA/attachments/**']);
  });

  it('CSP connect-src keeps the IPC bridge and refuses remote providers', () => {
    const connect = cspString().split(';').map((d) => d.trim()).find((d) => d.startsWith('connect-src'));
    expect(connect).toBeDefined();
    expect(connect).toContain('ipc: http://ipc.localhost');
    // Cloud turns are proxied by Rust (Task 5.3); the window must never reach a provider.
    expect(connect).not.toContain('https:');
    expect(connect).not.toContain('unsafe-');
  });

  const directive = (name: string) => cspString().split(';').map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) ?? '';

  it('CSP connect-src never opens a websocket or raw file scheme', () => {
    expect(directive('connect-src')).not.toMatch(/\bwss?:/);
    expect(directive('connect-src')).not.toContain('file:');
  });

  it('CSP allows asset previews and the loopback range server only for media', () => {
    expect(directive('img-src')).toContain('asset: http://asset.localhost');
    expect(directive('media-src')).toContain('http://127.0.0.1:*');
    expect(directive('frame-src')).toContain('http://127.0.0.1:*');
    expect(directive('script-src')).toBe("script-src 'self'");
  });

  it('CSP never uses unsafe-eval or unsafe-inline outside style-src', () => {
    expect(cspString()).not.toContain('unsafe-eval');
    for (const d of cspString().split(';').map((x) => x.trim()).filter((x) => !x.startsWith('style-src'))) {
      expect(d).not.toContain('unsafe-');
    }
    expect(directive('object-src')).toBe("object-src 'none'");
  });
});
