import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// Tauri expects a fixed dev port and must not clear its own Rust output.
const host = process.env.TAURI_DEV_HOST;
const appVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version as string;

export default defineConfig(() => ({
  plugins: [react(), babel({ presets: [reactCompilerPreset()] })],
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    watch: { ignored: ['**/src-tauri/**'] },
    // Boot preloads every lazy panel/overlay chunk during the loading screen; warm the module
    // graph in dev too so parallel Playwright workers never race cold transforms.
    warmup: {
      clientFiles: [
        './src/components/layout/ChatStage.tsx',
        './src/components/layout/WorkspaceStrip.tsx',
        './src/components/layout/ProjectPickerDialog.tsx',
        './src/components/chat/composer/AttachmentPreviewDialog.tsx',
        './src/components/layout/LeftDrawer.tsx',
        './src/components/layout/RightDrawer.tsx',
        './src/components/layout/BottomTerminal.tsx',
        './src/components/settings/SettingsView.tsx',
        './src/components/models/ModelsView.tsx',
        './src/components/changes/SessionChanges.tsx',
        './src/components/preview/PreviewPane.tsx',
        './src/components/telemetry/SessionPane.tsx',
        './src/components/voice/VoicePanel.tsx',
        './src/overlays/CommandPalette.tsx',
        './src/overlays/ShortcutsSheet.tsx',
        './src/overlays/ConfirmDialog.tsx',
        './src/overlays/ImageViewer.tsx',
      ],
    },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: {
    // WebView2 (Chromium) on Windows, WebKitGTK >= 2.44 on Linux.
    target: ['chrome111', 'safari16.4'],
    sourcemap: false,
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      output: {
        // Vite 8 / Rolldown replaces manualChunks with codeSplitting groups.
        codeSplitting: {
          groups: [
            { name: 'vendor-react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 30 },
            // Keep the initial (entry) module graph in one shared chunk so gzip does not pay
            // per-module chunk overhead; lazy panels stay outside it.
            { name: 'app-core', tags: ['$initial'] as ['$initial'], priority: 25, includeDependenciesRecursively: false },
            { name: 'vendor-highlight', test: /[\\/]node_modules[\\/](@codemirror|@lezer|codemirror)[\\/]/, priority: 20 },
            {
              name: 'vendor-markdown',
              test: /[\\/]node_modules[\\/](react-markdown|remark-[^\\/]+|micromark[^\\/]*|mdast-[^\\/]+|hast-[^\\/]+|unified)[\\/]/,
              priority: 20,
            },
          ],
        },
      },
    },
  },
}));
