import '@testing-library/jest-dom/vitest';
import { clearMocks } from '@tauri-apps/api/mocks';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  // Node-environment tests (scripts/*.test.ts) have no DOM and no Tauri internals to reset.
  if (typeof window === 'undefined') return;
  cleanup();
  clearMocks();
});
