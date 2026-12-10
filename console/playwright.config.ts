import { defineConfig } from '@playwright/test';

// Against the production build on a throwaway cluster: e2e/global-setup.ts starts both and hands their addresses on.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  // Headless, without a window and without a sound card: nothing of the run goes to a speaker.
  use: { baseURL: 'http://localhost:3100', trace: 'retain-on-failure', launchOptions: { args: ['--mute-audio'] } },
  projects: [{ name: 'chromium', use: { browserName: 'chromium', headless: true } }],
  globalSetup: './e2e/global-setup.ts',
});
