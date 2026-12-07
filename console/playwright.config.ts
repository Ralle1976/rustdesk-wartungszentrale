import { defineConfig } from '@playwright/test';

// Against the production build on a throwaway cluster: e2e/global-setup.ts starts both and hands their addresses on.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  use: { baseURL: 'http://localhost:3100', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  globalSetup: './e2e/global-setup.ts',
});
