// Starting with saved settings that can't be read: they are moved aside, the
// app starts without them and says which files and where they went.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp } from './harness.mjs';

const h = useApp({
  open: false,
  setup: ({ userData, root }) => {
    fs.writeFileSync(path.join(userData, 'settings.json'), '{ "general": ');
    // The question at startup comes before a test can answer it: a stand-in
    // records it, put in place when the app first loads electron.
    const stub = path.join(root, 'record-startup-dialog.cjs');
    fs.writeFileSync(
      stub,
      `const Module = require('module');
const load = Module._load;
Module._load = function (request, ...rest) {
  const m = load.call(this, request, ...rest);
  if (request === 'electron' && m?.dialog && !m.dialog.__recorded) {
    m.dialog.__recorded = true;
    m.dialog.showMessageBox = async (...a) => ((globalThis.__startupQuestion = a.at(-1)), { response: 0 });
  }
  return m;
};
`,
    );
    return { args: ['-r', stub] };
  },
});

test('saved settings that cannot be read are moved aside, and the app says so', async () => {
  await h.until(() => h.mainEval('globalThis.__startupQuestion'), 'startup question');
  const q = await h.mainEval('globalThis.__startupQuestion');
  if (q.message !== "Some of Git Octa's saved settings couldn't be read") throw new Error(JSON.stringify(q));
  if (!/settings\.json → .*settings\.json/.test(q.detail)) throw new Error(q.detail);
  const aside = fs.readdirSync(h.userData).filter((f) => f.startsWith('settings.json') && f !== 'settings.json');
  if (aside.length !== 1) throw new Error(`moved aside: ${aside}`);
  if (fs.readFileSync(path.join(h.userData, aside[0]), 'utf8') !== '{ "general": ') throw new Error('backup content');
});
