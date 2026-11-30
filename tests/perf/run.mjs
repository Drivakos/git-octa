// Usage: node tests/perf/run.mjs [script.mjs] (default commit.mjs). Builds
// the UI tests' fixture (e2e/fixture.mjs), runs the app on it with DevTools
// on port 9339, then runs the script, which drives the app and prints timings.
// GITOCTA_APP_BIN runs a packaged build instead (e.g. release/linux-unpacked/git-octa).
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { createFixture } from '../e2e/fixture.mjs';

const T = path.dirname(import.meta.dirname);
const APP = path.dirname(T);
const script = process.argv[2] ?? 'commit.mjs';
const fx = createFixture(path.join(T, '.out', 'perf'));

const electron = createRequire(path.join(APP, 'package.json'))('electron');
const launch = process.env.GITOCTA_APP_BIN ? [process.env.GITOCTA_APP_BIN] : [electron, APP];
const out = fs.openSync(path.join(fx.root, 'electron.log'), 'w');
// Keep the window rendering while other windows cover it.
const app = spawn(
  launch[0],
  [
    ...launch.slice(1),
    '--remote-debugging-port=9339',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
  ],
  { env: fx.env, cwd: fx.fixture, stdio: ['ignore', out, out] },
);

const r = spawnSync(
  process.execPath,
  ['--no-warnings', path.resolve(import.meta.dirname, script), '9339', fx.fixture],
  {
    env: fx.env,
    stdio: 'inherit',
  },
);
app.kill();
await fx.stop();
process.exit(r.status ?? 1);
