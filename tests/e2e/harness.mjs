// Runs Git Octa for one spec file: a fresh fixture (fixture.mjs), the app
// launched through Playwright, and the helpers the tests drive it with.
//
//   const h = useApp();          // at the top of a spec file
//   test('…', async () => {
//     await h.run(`$click('.tool', 'Pull')`);
//     await h.waitFor(`$t('.toast', 'Pulled')`, 'pull toast');
//   });
//
// Each spec file gets its own app and repositories; the tests in one file run
// in order and share them. GITOCTA_APP_BIN runs a packaged build instead
// (it must allow --inspect, which Playwright needs).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { test, _electron as electron } from '@playwright/test';
import { createFixture, port } from './fixture.mjs';

export { port };

const APP = path.resolve(import.meta.dirname, '..', '..');
const OUT = path.join(APP, 'tests', '.out', 'e2e');
const COVERAGE = process.env.GITOCTA_COVERAGE;
// Where the app serves dist/ (electron/security.js).
const PAGE_ORIGIN = 'app://git-octa/';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const gitc = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();

// A w×h PNG of one colour.
export const png = (w, h, rgb) => {
  const chunk = (type, data) => {
    const td = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: w }, () => Buffer.from(rgb))]);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};

// Helpers the tests use inside the page.
const PAGE_HELPERS = `
  // A loading skeleton is built from the classes of what it stands in for;
  // a test waiting for content must not find the placeholder.
  const realAll = Document.prototype.querySelectorAll;
  const loaded = (e) => !e.closest('[aria-busy="true"]');
  document.querySelectorAll = (sel) => [...realAll.call(document, sel)].filter(loaded);
  document.querySelector = (sel) => document.querySelectorAll(sel)[0] ?? null;
  window.$all = (sel) => [...document.querySelectorAll(sel)];
  window.$t = (sel, text) => $all(sel).find((e) => e.textContent.includes(text));
  window.$click = (sel, text) => { const e = text ? $t(sel, text) : document.querySelector(sel); if (!e) throw new Error('not found: ' + sel + ' ' + (text ?? '')); e.click(); return true; };
  window.$tool = (label) => { const t = $all('.tool').find((e) => e.querySelector('.tool-label')?.textContent === label); if (!t) throw new Error('no tool ' + label); return t; };
  window.$type = (el, value) => { if (typeof el === 'string') el = document.querySelector(el); const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); };
  window.$prefs = (section) => { if (!document.querySelector('.prefs')) $all('.tab-icon-btn').find((b) => b.title === 'Preferences').click(); return true; };
  window.$select = (el, value) => { if (typeof el === 'string') el = document.querySelector(el); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, value); el.dispatchEvent(new Event('change', { bubbles: true })); };
  // Commit options start collapsed; expand them before reading them.
  window.$commitOptions = () => { if (!document.querySelector('.commit-options .check')) $click('.commit-options .group-toggle'); return true; };
  window.$enter = (el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  window.$ctx = (el) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 300, clientY: r.top + 10 })); };
  // The app re-reads the working copy every few seconds while its window
  // has focus; a test window in the background must count as focused too.
  document.hasFocus = () => true;
`;

// Renderer messages that are not the app's own errors: Electron's notices in
// development, and Chromium's line for each failed request (a missing avatar).
const NOT_OURS = /Electron Security Warning|DevTools|^Failed to load resource/;

/**
 * Starts the app for this spec file before its first test and closes it
 * after the last, failing the file if the page logged an error or warning
 * (tests that expect one remove it from `h.errors`). The tests in the file run
 * in order. With `open` (the default) the demo repository is open in a tab
 * when the first test starts; without it the app is on its dashboard.
 * `setup(fixture)` runs before the app starts; it may return `{ env, args }`
 * for the app's environment and Electron's arguments (before the app's own).
 */
export function useApp({ open = true, setup } = {}) {
  test.describe.configure({ mode: 'serial' });
  /** Filled in before the first test. */
  const h = { errors: [], sleep, gitc, png };
  // Removes the renderer messages a test expects (those matching `re`).
  h.expectErrors = (re) => h.errors.splice(0, h.errors.length, ...h.errors.filter((e) => !re.test(e)));
  let savedEnv = null;

  // Playwright requires the {} even with no fixtures.
  // eslint-disable-next-line no-empty-pattern
  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(120_000);
    // A folder per spec file (and per repeat, with --repeat-each).
    const name =
      path.basename(testInfo.file).replace(/\.spec\.mjs$/, '') +
      (testInfo.repeatEachIndex ? `-${testInfo.repeatEachIndex}` : '');
    h.spec = name;
    const fx = createFixture(path.join(OUT, name));
    const extra = (await setup?.(fx)) ?? {};
    Object.assign(fx.env, extra.env);
    Object.assign(h, fx);
    // The tests' own git commands use the fixture's identity and global config too.
    savedEnv = { ...process.env };
    Object.assign(process.env, fx.env);
    h.main = gitc(fx.demo, 'symbolic-ref', '--short', 'HEAD');

    const electronBin = createRequire(path.join(APP, 'package.json'))('electron');
    const launchCmd = process.env.GITOCTA_APP_BIN ? [process.env.GITOCTA_APP_BIN] : [electronBin, APP];
    h.app = await electron.launch({
      executablePath: launchCmd[0],
      args: [
        ...(extra.args ?? []),
        ...launchCmd.slice(1),
        // Keep the window rendering while other windows cover it: Chromium
        // otherwise pauses animation frames there.
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--disable-background-timer-throttling',
      ],
      env: fx.env,
      cwd: fx.fixture,
      timeout: 60_000,
    });
    const log = fs.createWriteStream(path.join(fx.root, 'electron.log'));
    h.app.process().stdout?.pipe(log);
    h.app.process().stderr?.pipe(log);
    h.page = await h.app.firstWindow();
    h.page.on('console', (m) => {
      if (['error', 'warning'].includes(m.type()) && !NOT_OURS.test(m.text())) h.errors.push(m.text());
    });
    h.page.on('pageerror', (e) => h.errors.push(e.stack ?? String(e)));
    await h.page.waitForLoadState('domcontentloaded');
    // Coverage runs (playwright.config.mjs): the interface's own coverage
    // too, from a reload so it counts start-up as well.
    if (COVERAGE) {
      h.coverage = await h.page.context().newCDPSession(h.page);
      await h.coverage.send('Profiler.enable');
      await h.coverage.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
      await h.page.reload();
      await h.page.waitForLoadState('domcontentloaded');
    }
    // The real mouse pointer must not hover the test window (a hovered toast
    // stays up); the tests' own events reach the page all the same.
    await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setIgnoreMouseEvents(true));
    // Links, files and folders the app would open in the browser, Finder or
    // another app are only recorded (h.opened()).
    await h.app.evaluate(({ shell }) => {
      globalThis.openedLinks = [];
      shell.openExternal = async (url) => void globalThis.openedLinks.push(url);
      shell.openPath = async (p) => (globalThis.openedLinks.push(p), '');
      shell.showItemInFolder = (p) => void globalThis.openedLinks.push(p);
    });
    h.opened = () => h.app.evaluate(() => globalThis.openedLinks);
    await h.installHelpers();
    if (open) {
      await h.waitFor(`$t('.recent-open', 'demo')`, 'dashboard');
      await h.run(`$click('.recent-open', 'demo')`);
      await h.waitFor(`$all('.graph-scroll .graph-row').length >= 9`, 'graph rows');
      await h.waitFor(`!document.querySelector('[aria-label="Checking for conflicts"]')`, 'conflict check answered');
    }

    // A second Git Octa started from the command line (`git-octa <args>`):
    // it hands its arguments to this one and quits.
    h.launch = (...args) =>
      execFileSync(launchCmd[0], [...launchCmd.slice(1), ...args], {
        cwd: fx.fixture,
        env: fx.env,
        timeout: 20000,
        stdio: 'ignore',
      });
  });

  test.afterAll(async () => {
    try {
      await h.saveCoverage();
    } finally {
      // Always, or the servers outlive the run and answer the next one's ports.
      await h.app?.close().catch(() => {});
      if (savedEnv) {
        for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
        Object.assign(process.env, savedEnv);
      }
      await h.stop?.();
    }
    const real = h.errors.filter((e) => !NOT_OURS.test(e));
    if (real.length) throw new Error('renderer errors or warnings:\n' + real.join('\n'));
  });

  // Coverage runs: what the page ran so far, written for c8 (taking it resets
  // the counts). A reload discards the page's scripts with their counts, so
  // tests call this right before one.
  let saved = 0;
  h.saveCoverage = async () => {
    if (!h.coverage) return;
    // In the format Node writes, so c8 reports it with the main process's.
    const { result } = await h.coverage.send('Profiler.takePreciseCoverage');
    fs.writeFileSync(
      path.join(COVERAGE, `coverage-renderer-${h.spec}-${process.pid}-${Date.now()}-${saved++}.json`),
      JSON.stringify({
        result: result
          .filter((s) => s.url.startsWith(PAGE_ORIGIN))
          .map((s) => ({ ...s, url: pathToFileURL(path.join(APP, 'dist', s.url.slice(PAGE_ORIGIN.length))).href })),
      }),
    );
  };
  // Runs `click` (page code that makes the window reload), keeping what the
  // page ran up to and including the click: the reload waits for it.
  h.clickToReload = async (click) => {
    await h.mainEval(`(() => {
      const wc = ${MAIN_REQUIRE}('./window').get().webContents;
      globalThis.__reloadAsked = false;
      wc.reload = () => (globalThis.__reloadAsked = true);
    })()`);
    await h.run(click);
    await h.until(() => h.mainEval('globalThis.__reloadAsked'), 'reload asked for');
    await h.saveCoverage();
    await h.mainEval(`(() => {
      const wc = ${MAIN_REQUIRE}('./window').get().webContents;
      delete wc.reload;
      wc.reload();
    })()`);
  };
  // Runs `body` (statements, `return` for a value) in the page.
  h.run = async (body) => h.page.evaluate(`(async () => { ${body} })()`);
  // The helpers again, after the page reloaded.
  h.installHelpers = () => h.run(PAGE_HELPERS);
  h.shot = async (name) => {
    await h.page.screenshot({ path: path.join(h.shotsDir, `${name}.png`) }).catch(() => {});
  };
  // Waits until the page expression `cond` is true.
  h.waitFor = async (cond, what, timeout = 15000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await h.run(`return !!(${cond})`).catch(() => false)) return;
      await sleep(150);
    }
    await h.shot('FAILED-' + what.replace(/\W+/g, '-'));
    const shown = await h.run('return document.visibilityState').catch(() => 'unknown');
    throw new Error(`Timed out waiting for: ${what} (page ${shown})`);
  };
  // Clicks (`click`, page statements) until the page expression `cond` is
  // true: for a click a panel that is still re-rendering may drop. Waits a
  // few seconds after each click, so a slow answer isn't clicked twice.
  h.clickUntil = async (click, cond, what, tries = 4) => {
    for (let i = 0; i < tries; i++) {
      await h.run(click);
      try {
        return await h.waitFor(cond, what, 3000);
      } catch (e) {
        if (i === tries - 1) throw e;
      }
    }
  };
  // Undoes `label` with the toolbar's Undo, or Ctrl+Z with `key`. The app
  // adds an action to the history just after its success message, so this
  // waits until Undo names it.
  h.undo = async (label, { key = false } = {}) => {
    const btn = `$tool('Undo').querySelector('button')`;
    await h.waitFor(`!${btn}.disabled && ${btn}.title.startsWith(${JSON.stringify(`Undo ${label}`)})`, `Undo ${label}`);
    await (key ? h.key('z', { ctrl: true }) : h.run(`${btn}.click()`));
  };
  // Checks that `cond` stays false for `ms`: for what must not happen (a toast
  // that shouldn't appear), which no event marks. `cond` is a page expression,
  // or a function run here (it may be async).
  h.never = async (cond, what, ms = 500) => {
    const check = typeof cond === 'function' ? cond : () => h.run(`return !!(${cond})`).catch(() => false);
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await check()) {
        await h.shot('FAILED-' + what.replace(/\W+/g, '-'));
        throw new Error(`Should not have happened: ${what}`);
      }
      await sleep(50);
    }
  };
  // Waits until `pred()` (run here, not in the page; it may be async) is true:
  // for what the app does outside the page, such as git state or a file.
  h.until = async (pred, what, timeout = 15000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await pred()) return;
      await sleep(100);
    }
    await h.shot('FAILED-' + what.replace(/\W+/g, '-'));
    throw new Error(`Timed out waiting for: ${what}`);
  };
  h.key = (k, mods = {}) =>
    h.run(
      `window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, ctrlKey: ${!!mods.ctrl}, shiftKey: ${!!mods.shift}, bubbles: true }))`,
    );
  h.keyX = (k, { ctrl, shift, alt, code } = {}) =>
    h.run(
      `window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, code: ${JSON.stringify(code ?? '')}, ctrlKey: ${!!ctrl}, shiftKey: ${!!shift}, altKey: ${!!alt}, bubbles: true }))`,
    );
  // An expression evaluated in the main process (process.mainModule.require
  // reaches its modules): answers native dialogs, which the page can't reach.
  h.mainEval = (expression) => h.app.evaluate(async (_electron, expr) => (0, eval)(expr), expression);
  // The app's own main-process modules, as electron/main.js requires them.
  const MAIN_REQUIRE = `process.mainModule.require('module').createRequire(${JSON.stringify(path.join(APP, 'electron', 'main.js'))})`;
  // The next `times` calls of git operation `op` fail with `message`, as if
  // git had refused: the page's handling of that failure runs for real.
  // The same for any main-process function: `name` is a path in the module,
  // e.g. failMain('./hosting/github', 'actions.comment', 'Not allowed').
  h.failMain = (module, name, message, times = 1) =>
    h.mainEval(`(() => {
      const keys = ${JSON.stringify(name.split('.'))};
      const owner = keys.slice(0, -1).reduce((o, k) => o[k], ${MAIN_REQUIRE}(${JSON.stringify(module)}));
      const key = keys.at(-1);
      const real = owner[key];
      let left = ${times};
      owner[key] = async (...a) => {
        if (left-- <= 0) return real.apply(owner, a);
        if (left === 0) owner[key] = real;
        throw new Error(${JSON.stringify(message)});
      };
    })()`);
  // The next `times` calls of a main-process function answer `value` instead.
  h.stubMain = (module, name, value, times = 1) =>
    h.mainEval(`(() => {
      const keys = ${JSON.stringify(name.split('.'))};
      const owner = keys.slice(0, -1).reduce((o, k) => o[k], ${MAIN_REQUIRE}(${JSON.stringify(module)}));
      const key = keys.at(-1);
      const real = owner[key];
      let left = ${times};
      owner[key] = async (...a) => {
        if (left-- <= 0) return real.apply(owner, a);
        if (left === 0) owner[key] = real;
        return ${JSON.stringify(value)};
      };
    })()`);
  h.failGit = (op, message, times = 1) =>
    h.mainEval(`(() => {
      const { ops } = ${MAIN_REQUIRE}('./git');
      const real = ops[${JSON.stringify(op)}];
      let left = ${times};
      ops[${JSON.stringify(op)}] = async (...a) => {
        if (left-- <= 0) return real(...a);
        if (left === 0) ops[${JSON.stringify(op)}] = real;
        throw new Error(${JSON.stringify(message)});
      };
    })()`);
  // The next question box (showMessageBox) gets button `response`; its
  // options are kept for questionAsked().
  h.answerNextQuestion = (response) =>
    h.mainEval(`(() => {
      const { dialog } = process.mainModule.require('electron');
      const real = dialog.showMessageBox;
      globalThis.__asked = null;
      dialog.showMessageBox = async (...a) => {
        dialog.showMessageBox = real;
        const { signal, ...options } = a.length > 1 ? a[1] : a[0];
        globalThis.__asked = options;
        return { response: ${response}, checkboxChecked: false };
      };
    })()`);
  h.questionAsked = () => h.mainEval('globalThis.__asked');
  // The next Open dialog picks `file`.
  h.pickNextFile = (file) =>
    h.mainEval(`(() => {
      const { dialog } = process.mainModule.require('electron');
      const real = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => {
        dialog.showOpenDialog = real;
        return { canceled: false, filePaths: [${JSON.stringify(file)}] };
      };
    })()`);
  h.openPrefs = async (section) => {
    await h.run(`$prefs()`);
    const nav = `$all('.pref-nav').find((b) => b.textContent.trim() === ${JSON.stringify(section)})`;
    await h.waitFor(nav, `preferences: ${section}`);
    await h.run(`${nav}.click()`);
  };
  // Context menus, prompts and the graph's rows.
  h.menuItem = (text) =>
    `$all('.context-menu button').find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}))`;
  h.clickMenu = async (text) => {
    await h.waitFor(h.menuItem(text), `menu item ${text}`);
    await h.run(`${h.menuItem(text)}.click()`);
  };
  h.closeMenu = () =>
    h.run(
      `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
    );
  // Fills the open prompt's fields in order (null leaves one) and submits it.
  h.prompt = async (values) => {
    await h.waitFor(`document.querySelector('.modal form')`, 'prompt');
    await h.run(
      `const f = $all('.modal form input:not([type=checkbox]), .modal form textarea'); ${values.map((v, i) => (v == null ? '' : `$type(f[${i}], ${JSON.stringify(v)});`)).join(' ')}`,
    );
    await h.run(`$click('.modal button[type=submit]')`);
  };
  // Reads the repository again now, as when the window gets the focus.
  h.refreshNow = () => h.run(`window.dispatchEvent(new Event('focus'))`);
  h.refresh = h.refreshNow;
  h.rowOf = (subject) =>
    `$all('.graph-row').find((r) => r.querySelector('.msg-text')?.textContent.startsWith(${JSON.stringify(subject)}))`;
  // The command palette (Ctrl+Shift+P) is open: pick the first match for `text`.
  h.palette = async (text) => {
    await h.waitFor(`document.querySelector('.palette-input input')`, 'palette open');
    await h.run(`$type('.palette-input input', ${JSON.stringify(text)})`);
    await h.waitFor(`document.querySelector('.palette-item.on')`, `palette match for ${text}`);
    await h.run(`$enter(document.querySelector('.palette-input input'))`);
  };
  // The Clone dialog's list of the connected account's repositories on `host`.
  h.cloneFromHost = async (host, count) => {
    await h.run(`$all('.tb-picker')[0].click()`);
    await h.run(`$click('.context-menu button', 'Clone repository')`);
    await h.waitFor(`$t('.modal h3', 'Clone a repository')`, 'clone dialog');
    await h.run(`$click('[data-test=clone-from-${host}]')`);
    await h.waitFor(`$all('[data-test=clone-repos] .hosted-repo').length === ${count}`, `${host} repositories listed`);
  };
  h.cloneField = (label) => `$t('.modal .field', '${label}').querySelector('input').value`;
  // The Init dialog, creating the repository on `host`.
  h.openInit = async (host) => {
    await h.run(`$all('.tb-picker')[0].click()`);
    await h.run(`$click('.context-menu button', 'Init repository')`);
    await h.waitFor(`$t('.modal h3', 'Initialize a repository')`, 'init dialog');
    await h.run(`$click('[data-test=init-${host}]')`);
  };
  // Preferences > SSH > Add public key to `host`.
  h.keyAdded = async (host, name) => {
    await h.openPrefs('SSH');
    await h.waitFor(`document.querySelector('[data-test=ssh-add-${host}]')`, 'Add public key to');
    await h.run(`$click('[data-test=ssh-add-${host}]')`);
    await h.waitFor(`$t('.toast, .sb-note', 'Public key added to your ${name} account')`, `key added to ${name}`);
    await h.run(`$click('.pref-exit')`);
  };
  // A Chrome DevTools Protocol command to the page (real key presses, window size).
  h.send = async (method, params = {}) => {
    h.cdp ??= await h.page.context().newCDPSession(h.page);
    return h.cdp.send(method, params);
  };
  // Preferences > Integrations > one host's page.
  h.openIntegration = async (id) => {
    await h.openPrefs('Integrations');
    await h.waitFor(`document.querySelector('[data-integration=${id}]')`, `integrations: ${id}`);
    await h.run(`$click('[data-integration=${id}]')`);
    await h.waitFor(`document.querySelector('[data-integration=${id}].on')`, `integration page: ${id}`);
  };
  return h;
}
