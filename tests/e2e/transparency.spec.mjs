// Background transparency: a window created see-through, its amount changed
// live, the relaunch it takes to turn on or off, and Preferences hiding what
// it covers. Windows has no transparency, so there the setting isn't shown.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp } from './harness.mjs';

const h = useApp({
  setup: ({ userData }) => {
    fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ ui: { transparency: 30 } }));
  },
});
const { run, waitFor, openPrefs } = h;
const windows = process.platform === 'win32';

const state = () =>
  run(`return {
    on: document.documentElement.classList.contains('see-through'),
    alpha: document.documentElement.style.getPropertyValue('--surface-alpha'),
    body: getComputedStyle(document.body).backgroundColor,
    graph: getComputedStyle(document.querySelector('.center')).backgroundColor,
  }`);

test('Background transparency: see-through surfaces, amount applied live, relaunch to turn off, Preferences hides the repository', async () => {
  if (windows) {
    await openPrefs('UI Customization');
    await waitFor(`document.querySelector('[data-test=toast-position]')`, 'ui page');
    if (await run(`return !!document.querySelector('[data-test=transparency]')`))
      throw new Error('Background transparency shown on Windows');
    if ((await state()).on) throw new Error('window see-through on Windows');
    await run(`$click('.pref-exit')`);
    return;
  }
  // Created see-through: the surfaces mix with transparency, the page itself paints nothing.
  {
    const s = await state();
    if (!s.on || s.alpha !== '70%' || s.body !== 'rgba(0, 0, 0, 0)' || !/^color\(srgb .* \/ 0\.7\)$/.test(s.graph))
      throw new Error('see-through state ' + JSON.stringify(s));
    const resizable = await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isResizable());
    if (!resizable) throw new Error('a see-through window should still resize');
  }
  await openPrefs('UI Customization');
  await waitFor(`document.querySelector('[data-test=transparency]')`, 'transparency slider');
  {
    const shown = await run(`return {
      value: document.querySelector('[data-test=transparency-value]').textContent,
      relaunch: !!document.querySelector('[data-test=transparency-relaunch]'),
      main: getComputedStyle(document.querySelector('.main')).visibility,
    }`);
    if (shown.value !== '30%' || shown.relaunch || shown.main !== 'hidden')
      throw new Error('preferences ' + JSON.stringify(shown));
  }
  const slider = h.page.locator('[data-test=transparency]');
  // A new amount applies right away.
  await slider.fill('50');
  await waitFor(
    `document.documentElement.style.getPropertyValue('--surface-alpha') === '50%' && document.querySelector('[data-test=transparency-value]').textContent === '50%'`,
    'amount applied live',
  );
  // Turning it off takes a relaunch; until then the surfaces are solid.
  await slider.fill('0');
  await waitFor(
    `document.querySelector('[data-test=transparency-relaunch]') && document.documentElement.style.getPropertyValue('--surface-alpha') === '100%'`,
    'relaunch offered',
  );
  // Relaunch saves the setting, then restarts the app. Recorded instead of
  // done: a real relaunch would end the app under test.
  await h.app.evaluate(({ app }) => {
    const fs = process.getBuiltinModule('node:fs');
    const path = process.getBuiltinModule('node:path');
    const real = { relaunch: app.relaunch, exit: app.exit };
    globalThis.relaunchSteps = [];
    app.relaunch = () => {
      const saved = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8'));
      globalThis.relaunchSteps.push(`relaunch, transparency saved as ${saved.ui.transparency}`);
    };
    app.exit = (code) => {
      globalThis.relaunchSteps.push(`exit ${code}`);
      Object.assign(app, real);
    };
  });
  await run(`$click('[data-test=transparency-relaunch]')`);
  const steps = () => h.app.evaluate(() => globalThis.relaunchSteps);
  await h.until(async () => (await steps()).length === 2, 'relaunch and exit');
  {
    const s = await steps();
    if (s[0] !== 'relaunch, transparency saved as 0' || s[1] !== 'exit 0')
      throw new Error('relaunch ' + JSON.stringify(s));
  }
  await slider.fill('30');
  await waitFor(`!document.querySelector('[data-test=transparency-relaunch]')`, 'relaunch no longer needed');
  await run(`$click('.pref-exit')`);
  await waitFor(`getComputedStyle(document.querySelector('.main')).visibility === 'visible'`, 'repository shown again');
});
