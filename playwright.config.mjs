// The tests that drive the app, in two projects: `e2e` (tests/e2e/*.spec.mjs,
// `npm run test:e2e`) and `regression` (tests/regression/ui/*.spec.mjs,
// `npm run test:regression:ui`); both scripts build the interface first. Each
// spec file starts its own Git Octa with its own repositories
// (tests/e2e/harness.mjs). Files run in parallel, each worker on ports of its
// own (tests/e2e/fixture.mjs); the tests in a file run in order.
import v8 from 'node:v8';
import { defineConfig } from '@playwright/test';

// Coverage runs (`npm run test:coverage`, c8 sets NODE_V8_COVERAGE): only
// the app's own processes report coverage (tests/e2e/fixture.mjs). The test
// runner's would count the app files the specs import, through its own
// transform, at the wrong lines. (Node then says it "Failed to get 'result'
// from coverage profile" as the runner exits: expected.)
if (process.env.NODE_V8_COVERAGE) {
  process.env.GITOCTA_COVERAGE = process.env.NODE_V8_COVERAGE;
  delete process.env.NODE_V8_COVERAGE;
  v8.stopCoverage();
}

export default defineConfig({
  testMatch: '*.spec.mjs',
  projects: [
    { name: 'e2e', testDir: 'tests/e2e' },
    { name: 'regression', testDir: 'tests/regression/ui' },
  ],
  outputDir: 'tests/.out/playwright',
  workers: process.env.CI ? 2 : '50%',
  fullyParallel: false,
  timeout: 120_000,
  // On CI a failed file runs once more; Playwright reports it as flaky.
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { outputFolder: 'tests/.out/report', open: 'never' }]] : 'list',
});
