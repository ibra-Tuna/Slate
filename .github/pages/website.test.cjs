const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const shared = { exports: {} };
vm.runInNewContext(fs.readFileSync('website/releases.js', 'utf8'), { module: shared });
const { select, urls } = shared.exports;

function release(tag, when, assets, extra = {}) {
  return { tag_name: tag, published_at: when, assets, ...extra };
}
const installer = { name: 'SlateSetup.exe', state: 'uploaded', size: 1024 };

test('release selection skips drafts, missing installers, malformed assets and invalid tags', () => {
  const chosen = select([
    release('v2.0.0', '2026-12-31', [installer], { draft: true }),
    release('v1.9.0', '2026-12-30', [null]),
    release('../invalid', '2026-12-29', [installer]),
    release('v1.2.0-beta', '2026-12-28', [null, installer], { prerelease: true }),
    release('v1.0.0', '2026-12-01', [installer]),
  ]);
  assert.equal(chosen.tag, 'v1.2.0-beta');
  assert.equal(chosen.pre, true);
  assert.equal(chosen.checksum, false);
  assert.equal(urls(chosen).installer,
    'https://github.com/ibra-Tuna/Slate/releases/download/v1.2.0-beta/SlateSetup.exe');
  assert.equal(select([release('v1.0.0', 'invalid', [installer])]), null);
});

test('site scripts parse and local HTML references exist', () => {
  const entries = fs.readdirSync('website');
  for (const file of entries.filter(name => name.endsWith('.js'))) {
    execFileSync(process.execPath, ['--check', path.join('website', file)]);
  }
  for (const file of entries.filter(name => name.endsWith('.html'))) {
    const html = fs.readFileSync(path.join('website', file), 'utf8');
    assert.match(html, /data-installer href="https:\/\/github\.com\/ibra-Tuna\/Slate\/releases\/download\//);
    for (const [, ref] of html.matchAll(/\b(?:src|href)="([^"]+)"/g)) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(ref)) continue;
      const local = ref.split(/[?#]/, 1)[0];
      assert.ok(fs.existsSync(path.join('website', local)), file + ': missing ' + ref);
    }
  }
});
