import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: 'html',
  use: {
    // The first run, kept when it fails. 'on-first-retry' records only the retry: for a flaky
    // test that is the run that passed, and the failure itself is not in it.
    trace: 'retain-on-first-failure',
  },
});
