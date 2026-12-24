// Builds the custom branded Windows bootstrapper: dist/SlateSetup.exe.
//
// 1. Builds the Slate desktop executable (Tauri, no installer bundle): src-tauri/target/release/slate.exe
// 2. Builds installer/ in release mode; build.rs embeds slate.exe as the payload and resources.
// 3. Copies installer/target/release/SlateSetup.exe to dist/SlateSetup.exe.
//
// Usage: npm run installer:build
// Env: SLATE_SKIP_APP_BUILD=1 to reuse an existing slate.exe, SLATE_INSTALLER_OUT to override output path.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';

if (process.env.SLATE_INSTALLER_STUB_PAYLOAD === '1') {
  console.error('[installer] refusing to build with SLATE_INSTALLER_STUB_PAYLOAD=1; release installers must embed a real payload.');
  process.exit(1);
}

function run(command, args, extraEnv = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
    shell: isWindows && command === 'npx',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

const cargoTargetDir = process.env.CARGO_TARGET_DIR
  ? resolve(root, process.env.CARGO_TARGET_DIR)
  : null;
const appExe = cargoTargetDir
  ? resolve(cargoTargetDir, 'release', 'slate.exe')
  : resolve(root, 'src-tauri', 'target', 'release', 'slate.exe');

if (process.env.SLATE_SKIP_APP_BUILD === '1') {
  if (!existsSync(appExe)) {
    console.error(`SLATE_SKIP_APP_BUILD=1 but ${appExe} does not exist.`);
    process.exit(1);
  }
  console.log(`[installer] reusing ${appExe}`);
} else {
  console.log('[installer] building Slate desktop executable (Tauri, no bundle)...');
  run('npx', ['tauri', 'build', '--no-bundle']);
}

if (!existsSync(appExe)) {
  console.error(`Build finished without producing ${appExe}.`);
  process.exit(1);
}

const directml = resolve(dirname(appExe), 'DirectML.dll');
if (!existsSync(directml)) {
  console.error(
    `[installer] DirectML.dll was not copied beside ${appExe}. Local ONNX voice requires it; ` +
    'rebuild the app with the DirectML `ort` feature enabled (cargo clean may be needed after changing features).',
  );
  process.exit(1);
}

console.log('[installer] building custom bootstrapper (release)...');
run(
  'cargo',
  ['build', '--release', '--locked', '--manifest-path', 'installer/Cargo.toml'],
  { SLATE_PAYLOAD_EXE: appExe, SLATE_PAYLOAD_DIRECTML: directml },
);

const installerTargetDir = cargoTargetDir ?? resolve(root, 'installer', 'target');
const built = resolve(installerTargetDir, 'release', 'SlateSetup.exe');
if (!existsSync(built)) {
  console.error(`Bootstrapper binary was not produced at ${built}.`);
  process.exit(1);
}
const builtSize = statSync(built).size;
if (builtSize < 1024 * 1024) {
  console.error(`Bootstrapper at ${built} is suspiciously small (${builtSize} bytes); refusing to copy.`);
  process.exit(1);
}

const out = process.env.SLATE_INSTALLER_OUT
  ? resolve(root, process.env.SLATE_INSTALLER_OUT)
  : resolve(root, 'dist', 'SlateSetup.exe');
mkdirSync(dirname(out), { recursive: true });
copyFileSync(built, out);
const sizeMb = (statSync(out).size / (1024 * 1024)).toFixed(1);
console.log(`[installer] ${out} (${sizeMb} MB)`);
