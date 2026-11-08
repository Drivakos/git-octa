// The UI end-to-end tests (tests/e2e/*.spec.mjs): `npm run test:ui` builds
// the interface first. Each spec file starts its own Git Octa with its own
// repositories (tests/e2e/harness.mjs). Files run in parallel, each worker on
// ports of its own (tests/e2e/fixture.mjs); the tests in a file run in order.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '*.spec.mjs',
  outputDir: 'tests/.out/playwright',
  workers: process.env.CI ? 2 : '50%',
  fullyParallel: false,
  timeout: 120_000,
  // On CI a failed file runs once more; Playwright reports it as flaky.
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { outputFolder: 'tests/.out/report', open: 'never' }]] : 'list',
});
