import { defineConfig, devices } from '@playwright/test';

// Optional override when the bundled browser build is unavailable (e.g. an offline container
// with a different Playwright browser revision preinstalled).
const chromiumPath = process.env.SLATE_PW_CHROMIUM;

// E2E runs against the mock backend (`vite --mode mock`), never a real Tauri window.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://localhost:1420',
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    // The frame-rate gate measures the renderer, so it must not share the CPU with six other
    // workers; it runs alone first and `chromium` waits for it (still included by
    // `--project=chromium`). Thresholds stay at 50 fps + <=2 long frames.
    { name: 'perf', testMatch: /(chat|tree)-perf\.spec\.ts/, workers: 1, use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        ...(chromiumPath ? { launchOptions: { executablePath: chromiumPath } } : {}),
      },
    },
    { name: 'chromium', testIgnore: /(chat|tree)-perf\.spec\.ts/, dependencies: ['perf'], use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        ...(chromiumPath ? { launchOptions: { executablePath: chromiumPath } } : {}),
      },
    },
    // WebKit stands in for WebKitGTK (Linux) until tauri-driver smoke tests land (Task 5.1).
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: 'npm run dev:mock',
    url: 'http://localhost:1420',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
