#!/usr/bin/env node
// Bindings check (Task 0.1 skeleton; Task 0.2 adds the contract assertions).
// Run after `cargo test --test bindings`, which regenerates src/shared/bindings.ts.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const FILE = 'src/shared/bindings.ts';
if (!existsSync(FILE)) {
  console.error(`check-bindings: ${FILE} missing; run \`cargo test --manifest-path src-tauri/Cargo.toml --test bindings\``);
  process.exit(1);
}
try {
  execFileSync('git', ['diff', '--exit-code', '--', FILE], { stdio: 'inherit' });
} catch {
  console.error(`check-bindings: ${FILE} drifted from the Rust contract; commit the regenerated file`);
  process.exit(1);
}
console.log('check-bindings: ok');
