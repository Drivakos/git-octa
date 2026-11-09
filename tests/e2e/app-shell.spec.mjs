// The app around the repository: the application menu, Report a Problem, the
// error screen, updates and the What's new note, desktop notification clicks,
// the status bar's buttons and the panels' top resize handles.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, port } from './harness.mjs';

const h = useApp();
const { run, waitFor, mainEval } = h;
let demo, env;
// The app's own main-process modules, by path (the same instances the app uses).
const ELECTRON = path.resolve(import.meta.dirname, '..', '..', 'electron');
const mod = (name) => `process.mainModule.require(${JSON.stringify(path.join(ELECTRON, name))})`;
const toast = (text) => `$t('.toast, .sb-note', ${JSON.stringify(text)})`;
const ui = (expr) => `(await window.octa.uiPrefs()).data.${expr}`;
const copied = () => h.app.evaluate(() => globalThis.copied);
const opened = () => h.opened();
const clearToasts = () => run(`$all('.toast').forEach((t) => t.click())`);

// Clicks the application menu item found by its labels, outermost first
// (the & of Windows access keys left out).
const menuClick = (...labels) =>
  h.app.evaluate(({ Menu }, labels) => {
    const find = (items, label) => items.find((i) => i.label.replace(/&/g, '') === label);
    let items = Menu.getApplicationMenu().items;
    let item;
    for (const l of labels) {
      item = find(items, l);
      if (!item) throw new Error('no menu item ' + labels.join(' > '));
      items = item.submenu?.items ?? [];
    }
    item.click();
  }, labels);
// The first item with this label anywhere in the menu (About and Install
// Command Line Tool are under the app's own menu on macOS, File or Help elsewhere).
const menuClickAnywhere = (label) =>
  h.app.evaluate(({ Menu }, label) => {
    const walk = (items) => {
      for (const i of items) {
        if (i.label.replace(/&/g, '') === label) return i;
        const inner = i.submenu && walk(i.submenu.items);
        if (inner) return inner;
      }
      return null;
    };
    const item = walk(Menu.getApplicationMenu().items);
    if (!item) throw new Error('no menu item ' + label);
    item.click();
  }, label);

// Native message boxes are answered with `globalThis.answer` and their messages kept.
const asked = () => mainEval('globalThis.asked');

// Replaces the main process's answer on an IPC channel (a page request) with `body`,
// a function's source taking the request's arguments.
const answer = (channel, body) =>
  mainEval(`(() => {
    const { ipcMain } = process.mainModule.require('electron');
    ipcMain.removeHandler(${JSON.stringify(channel)});
    const fn = ${body};
    ipcMain.handle(${JSON.stringify(channel)}, async (_e, ...args) => {
      try { return { ok: true, data: await fn(...args) }; } catch (e) { return { ok: false, error: e.message }; }
    });
  })()`);
const emitUpdate = (state) => mainEval(`${mod('window.js')}.emit('updates:state', ${JSON.stringify(state)})`);

test.beforeAll(async () => {
  ({ demo, env } = h);
  await h.app.evaluate(({ clipboard, dialog }) => {
    globalThis.copied = [];
    clipboard.writeText = (t) => void globalThis.copied.push(t);
    globalThis.asked = [];
    globalThis.answer = 0;
    dialog.showMessageBox = async (...a) => {
      const o = a.length > 1 ? a[1] : a[0];
      globalThis.asked.push(o.message);
      return { response: globalThis.answer, checkboxChecked: false };
    };
  });
});

test('Help menu: Contact Support and Request a Feature draft an email with the version; Release Notes and User Guide open; About shows the version', async () => {
  const version = await h.app.evaluate(({ app }) => app.getVersion());
  await menuClick('Help', 'Contact Support (help@gitocta.com)…');
  await menuClick('Help', 'Request a Feature…');
  await menuClick('Help', 'View Release Notes');
  await menuClick('Help', 'User Guide');
  await h.until(async () => (await opened()).length >= 4, 'four links opened');
  const links = await opened();
  const mails = links.filter((l) => l.startsWith('mailto:help@gitocta.com?'));
  const subjects = mails.map((m) => new URL(m).searchParams.get('subject'));
  if (JSON.stringify(subjects) !== JSON.stringify(['Git Octa: help', 'Git Octa: feature request']))
    throw new Error('email subjects ' + JSON.stringify(subjects));
  for (const m of mails)
    if (!new URL(m).searchParams.get('body').includes(`Git Octa ${version} (${process.arch}), ${process.platform}`))
      throw new Error('email body ' + m);
  for (const url of ['https://github.com/Drivakos/git-octa-releases/releases', 'https://gitocta.com/docs'])
    if (!links.includes(url)) throw new Error('not opened: ' + url);
  const name = await h.app.evaluate(({ app }) => app.name);
  await menuClickAnywhere(`About ${name}`);
  await h.until(async () => (await asked()).includes(`${name} ${version}`), 'About box');
});

test('Install Command Line Tool writes the git-octa command and says where; an out-of-date command offers to update it', async () => {
  const target = env.GITOCTA_CLI_TARGET;
  fs.rmSync(target, { force: true });
  await menuClickAnywhere('Install Command Line Tool…');
  await h.until(async () => (await asked()).includes('The git-octa command is installed'), 'installed message');
  if (!fs.readFileSync(target, 'utf8').includes('mcp')) throw new Error('launcher not written');
  // `git-octa --json` from an older launcher: Update the Command installs it again.
  fs.writeFileSync(target, '#!/bin/sh\n# old\n');
  const before = (await asked()).length;
  h.launch('--json');
  await h.until(async () => (await asked()).includes('The git-octa command is out of date'), 'out of date message');
  await h.until(
    async () => (await asked()).slice(before).filter((m) => m === 'The git-octa command is installed').length === 1,
    'updated',
  );
  if (fs.readFileSync(target, 'utf8').includes('# old')) throw new Error('launcher not updated');
});

test('menu commands reach the window: Activity Log, Open in File Manager, Show Left Panel, Toggle Developer Tools', async () => {
  await menuClick('Help', 'Activity Log');
  await waitFor(`$t('.modal h3', 'Activity Log')`, 'activity log');
  await h.closeMenu();
  await waitFor(`!$t('.modal h3', 'Activity Log')`, 'activity log closed');
  await menuClick('File', 'Open in File Manager');
  await h.until(async () => (await opened()).includes(demo), 'repository in the file manager');
  const collapsed = await run(`return ${ui('sidebarCollapsed')}`);
  await menuClick('View', 'Show Left Panel');
  await waitFor(`${ui('sidebarCollapsed')} === ${!collapsed}`, 'left panel toggled');
  await menuClick('View', 'Show Left Panel');
  await waitFor(`${ui('sidebarCollapsed')} === ${collapsed}`, 'left panel back');
  await menuClick('View', 'Developer', 'Toggle Developer Tools');
  await h.until(
    () => h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.isDevToolsOpened()),
    'devtools open',
  );
  await menuClick('View', 'Developer', 'Toggle Developer Tools');
  await h.until(
    async () =>
      !(await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.isDevToolsOpened())),
    'devtools closed',
  );
});

test('Report a Problem: Send needs a description; the details, email and exact data follow the choices; Copy, Cancel, then Send and Copy ID', async () => {
  const reports = [];
  const sentry = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      reports.push(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise((r) => sentry.listen(port(9476), '127.0.0.1', r));
  const open = async () => {
    await menuClick('Help', 'Report a Problem…');
    await waitFor(`$t('.report h3', 'Report a Problem')`, 'report dialog');
  };
  const data = `(document.querySelector('[data-test=report-data]')?.textContent ?? '')`;
  await open();
  await waitFor(`document.querySelector('[data-test=report-send]').disabled`, 'Send waits for a description');
  await run(`$type('[data-test=report-comment]', 'The graph went blank')`);
  await run(`$type('.report-email', 'someone@example.com')`);
  await waitFor(`!document.querySelector('[data-test=report-send]').disabled`, 'Send enabled');
  await run(`document.querySelector('[data-test=report-data-toggle]').click()`);
  await waitFor(
    `${data}.includes('The graph went blank') && ${data}.includes('someone@example.com')`,
    'comment and email in the data',
  );
  // An optional detail ticked on, then off again, changes the data.
  const optional = await run(
    `return $all('.report-field input').filter((i) => !i.disabled).map((i) => i.closest('[data-test]').dataset.test)`,
  );
  if (!optional.length) throw new Error('no optional details');
  const field = `document.querySelector('[data-test=${optional[0]}] input')`;
  const shown = await run(`return ${data}`);
  await run(`${field}.click()`);
  await waitFor(`${data} !== ${JSON.stringify(shown)}`, 'data follows the tick');
  await run(`document.querySelector('[data-test=report-data-toggle]').click()`);
  await waitFor(`!document.querySelector('[data-test=report-data]')`, 'data hidden');
  await run(`$click('.report .dialog-actions button', 'Copy')`);
  await waitFor(toast('Report copied. Paste it into an email to help@gitocta.com.'), 'copied');
  if (!(await copied()).some((t) => t.includes('The graph went blank'))) throw new Error('report not copied');
  await open();
  await run(`$click('.report .dialog-actions button', 'Cancel')`);
  await waitFor(`!document.querySelector('.report')`, 'cancelled');
  await open();
  await run(`$type('[data-test=report-comment]', 'Sent this time')`);
  await run(`document.querySelector('[data-test=report-send]').click()`);
  await waitFor(`$t('.toast', 'Report sent')`, 'report sent');
  if (!reports.some((b) => b.includes('Sent this time'))) throw new Error('report not received');
  const id = await run(`return /mention report (\\S+)\\./.exec($t('.toast', 'Report sent').textContent)[1]`);
  await run(`$click('.toast .toast-action', 'Copy ID')`);
  await h.until(async () => (await copied()).includes(id), 'report ID copied');
  sentry.close();
  await clearToasts();
});

test('error screen: a panel that fails to render says so; Try Again, Close and Reload Window', async () => {
  // External Tools fails to render while its tool list comes back empty.
  await mainEval('globalThis.brokenTools = true');
  await answer('tools:detect', `() => globalThis.brokenTools ? {} : ${mod('external-tools.js')}.detect()`);
  const failed = `$t('.error-panel', "Git Octa couldn't show Preferences")`;
  await h.openPrefs('External Tools');
  await waitFor(failed, 'error screen');
  await mainEval('globalThis.brokenTools = false');
  await run(`$click('.error-panel button', 'Try Again')`);
  await waitFor(`!${failed} && document.querySelector('[data-test=merge-tool]')`, 'Try Again shows the page', 60000);
  await run(`$click('.pref-exit')`);
  await mainEval('globalThis.brokenTools = true');
  await h.openPrefs('External Tools');
  await waitFor(failed, 'error screen again');
  await run(`$click('.error-panel button', 'Close')`);
  await waitFor(`!${failed} && !document.querySelector('.prefs') && $all('.graph-scroll .graph-row').length`, 'closed');
  await mainEval('globalThis.brokenTools = false');
  // Reload Window loads the page again; the next start's What's new note comes with it.
  await answer('app:releaseNote', `() => ({ version: '9.9.9', url: 'https://gitocta.com/changelog#9.9.9' })`);
  await h.openPrefs('External Tools');
  await waitFor(`document.querySelector('[data-test=merge-tool]')`, 'tools page', 60000);
  await mainEval('globalThis.brokenTools = true');
  await run(`$click('.pref-exit')`);
  await h.openPrefs('External Tools');
  await waitFor(failed, 'error screen for the reload');
  await h.clickToReload(`$click('.error-panel button', 'Reload Window')`);
  await h.until(async () => !(await run(`return !!window.$all`).catch(() => false)), 'page reloaded');
  await h.page.waitForLoadState('domcontentloaded');
  await h.installHelpers();
  await mainEval('globalThis.brokenTools = false');
  await waitFor(`$all('.graph-scroll .graph-row').length >= 9`, 'repository open again');
  await waitFor(`$t('.toast', 'Git Octa updated to 9.9.9')`, "What's new note");
  await run(`$click('.toast .toast-action', "What's new")`);
  await h.until(async () => (await opened()).includes('https://gitocta.com/changelog#9.9.9'), 'changelog opened');
  // React and the boundary log the render error; it was expected.
  h.errors.splice(
    0,
    h.errors.length,
    ...h.errors.filter(
      (e) =>
        !/couldn't show Preferences|Cannot read properties of undefined|The above error occurred|external-tools|error-panel/i.test(
          e,
        ),
    ),
  );
});

test('updates: Update in the notification downloads (progress in the status bar), Restart installs; a failed download says so; a release that cannot install opens its page', async () => {
  await mainEval('globalThis.installs = 0');
  await answer('app:updateState', `() => globalThis.updateState ?? { status: 'idle' }`);
  await answer(
    'app:downloadUpdate',
    `async () => {
      if (globalThis.failDownload) throw new Error('disk full');
      const w = ${mod('window.js')};
      const s = globalThis.updateState;
      w.emit('updates:state', { ...s, status: 'downloading', percent: 40 });
      await new Promise((r) => setTimeout(r, 1500));
      w.emit('updates:state', { ...s, status: 'ready' });
    }`,
  );
  await answer('app:installUpdate', `() => void globalThis.installs++`);
  const offer = async (s) => {
    await mainEval(`globalThis.updateState = ${JSON.stringify(s)}`);
    await emitUpdate(s);
  };
  const bar = `document.querySelector('[data-test=update]')`;
  await offer({ status: 'available', version: '99.0.0', installable: true });
  await waitFor(
    `$t('.toast', 'Git Octa 99.0.0 is available') && ${bar}?.textContent.includes('Update to 99.0.0')`,
    'offered',
  );
  await run(`$click('.toast .toast-action', 'Update')`);
  await waitFor(
    `${bar}?.textContent.includes('Downloading 99.0.0… 40%') && ${bar}.disabled && ${bar}.querySelector('[aria-label="Download progress"]')`,
    'downloading',
  );
  await waitFor(`${bar}?.textContent.includes('Restart to update to 99.0.0') && !${bar}.disabled`, 'ready');
  await run(`${bar}.click()`);
  await h.until(async () => (await mainEval('globalThis.installs')) === 1, 'install started');
  await clearToasts();
  // A failed download.
  await mainEval('globalThis.failDownload = true');
  await offer({ status: 'available', version: '99.1.0', installable: true });
  await waitFor(`${bar}?.textContent.includes('Update to 99.1.0')`, 'offered again');
  await run(`${bar}.click()`);
  await waitFor(toast("Couldn't download the update: disk full"), 'download failed');
  await clearToasts();
  // A format that can't install itself: the release page.
  const url = 'https://github.com/Drivakos/git-octa-releases/releases/tag/v99.2.0';
  await offer({ status: 'available', version: '99.2.0', installable: false, url });
  await waitFor(`${bar}?.textContent.includes('Git Octa 99.2.0 is available')`, 'release page offered');
  await run(`${bar}.click()`);
  await h.until(async () => (await opened()).includes(url), 'release page opened');
  await run(`$click('.toast .toast-action', 'Download')`);
  await h.until(async () => (await opened()).filter((u) => u === url).length === 2, 'Download opens it too');
  await clearToasts();
  await offer({ status: 'idle' });
  await waitFor(`!${bar}`, 'nothing to update');
});

test('desktop notifications: clicking one for an update or a result brings the window forward', async () => {
  await h.openPrefs('Notifications');
  await waitFor(`document.querySelector('[data-test=desktop-notifications]')`, 'notifications page');
  await run(`document.querySelector('[data-test=desktop-notifications]').click()`);
  await waitFor(`${ui('desktopNotifications')} === true`, 'notifications on');
  await run(`$click('.pref-exit')`);
  await mainEval(
    `(() => { const w = ${mod('window.js')}; globalThis.realShow = w.show; globalThis.shown = 0; w.show = () => void globalThis.shown++; })()`,
  );
  await run(
    `window.__notes = []; window.Notification = class { constructor(title, o) { this.title = title; this.body = o.body; window.__notes.push(this); } static permission = 'granted'; }; document.hasFocus = () => false`,
  );
  await emitUpdate({ status: 'available', version: '99.3.0', installable: true });
  await waitFor(`window.__notes.some((n) => n.title === 'Git Octa 99.3.0 is available')`, 'update notification');
  await run(`window.__notes.find((n) => n.title === 'Git Octa 99.3.0 is available').onclick()`);
  await h.until(async () => (await mainEval('globalThis.shown')) === 1, 'window shown for the update');
  await h.key('l', { ctrl: true });
  await waitFor(`window.__notes.some((n) => /Fetched/.test(n.body))`, 'result notification');
  await run(`window.__notes.find((n) => /Fetched/.test(n.body)).onclick()`);
  await h.until(async () => (await mainEval('globalThis.shown')) === 2, 'window shown for the result');
  // Back to the defaults.
  await run(`document.hasFocus = () => true`);
  await mainEval(`${mod('window.js')}.show = globalThis.realShow`);
  await emitUpdate({ status: 'idle' });
  await clearToasts();
  await h.openPrefs('Notifications');
  await run(`document.querySelector('[data-test=desktop-notifications]').click()`);
  await waitFor(`${ui('desktopNotifications')} === false`, 'notifications off');
  await run(`$click('.pref-exit')`);
});

test('status bar: zoom out, reset and in; a folder of the path opens, its menu copies it; the copy button copies the whole path', async () => {
  const zoom = `document.querySelector('.statusbar button[title^="Reset zoom"]').textContent`;
  await run(`document.querySelector('.statusbar button[title^="Zoom in"]').click()`);
  await waitFor(`${zoom} === '110%' && ${ui('zoom')} === 1.1`, 'zoomed in');
  await run(`document.querySelector('.statusbar button[title^="Reset zoom"]').click()`);
  await waitFor(`${zoom} === '100%'`, 'reset');
  await run(`document.querySelector('.statusbar button[title^="Zoom out"]').click()`);
  await waitFor(`${zoom} === '90%' && ${ui('zoom')} === 0.9`, 'zoomed out');
  await run(`document.querySelector('.statusbar button[title^="Reset zoom"]').click()`);
  await waitFor(`${ui('zoom')} === 1`, 'zoom back');
  const parent = path.dirname(demo);
  // A success note stands in the path's place for a few seconds.
  const crumbs = `$all('[data-test=sb-path] .sb-crumb').length > 1`;
  await waitFor(crumbs, 'the path in the status bar');
  await run(`$all('[data-test=sb-path] .sb-crumb').at(-2).click()`);
  await h.until(async () => (await opened()).includes(parent), 'parent folder opened');
  await run(`$ctx($all('[data-test=sb-path] .sb-crumb').at(-2))`);
  await h.clickMenu('Copy path');
  await h.until(async () => (await copied()).includes(parent), 'parent path copied');
  await waitFor(crumbs, 'the path again');
  await run(
    `$all('[data-test=sb-path] .sb-crumb').at(-1).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))`,
  );
  await h.clickMenu('Open folder');
  await h.until(async () => (await opened()).filter((p) => p === demo).length >= 1, 'repository folder opened');
  await waitFor(`document.querySelector('[data-test=sb-path] [aria-label="Copy path"]')`, 'copy button');
  const before = (await copied()).length;
  await run(`document.querySelector('[data-test=sb-path] [aria-label="Copy path"]').click()`);
  await h.until(async () => (await copied()).slice(before).includes(demo), 'whole path copied');
});

test('a panel section top edge: dragging it down shrinks the section (saved), double-click gives back its natural size', async () => {
  // The tallest open section of the left panel: dragging its top edge down always has room.
  const section = `$all('.side-section.open').filter((s) => s.querySelector('.resize-top')).sort((a, b) => b.getBoundingClientRect().height - a.getBoundingClientRect().height)[0]`;
  await waitFor(`${section}?.getBoundingClientRect().height > 110`, 'an open left panel section');
  const h0 = await run(`return Math.round(${section}.getBoundingClientRect().height)`);
  const sized = `$all('.side-section.sized')[0]`;
  // A refresh that redraws the panel mid-drag drops it: drag again until it takes.
  await h.clickUntil(
    `
    const s = ${section}.querySelector('.resize-top'), r = s.getBoundingClientRect(), x = r.left + 20, y = r.top + 1;
    s.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y }));
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y + 40 }));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y + 40 }));
  `,
    `$all('.side-section.sized').length === 1 && Math.round(${sized}.getBoundingClientRect().height) < ${h0}`,
    'section shrunk',
  );
  await waitFor(
    `JSON.stringify(Object.values(${ui('sideSizes')} ?? {}).map((v) => v < ${h0})) === '[true]'`,
    'height saved',
  );
  await run(`${sized}.querySelector('.resize-top').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await waitFor(`!document.querySelector('.side-section.sized')`, 'natural size again');
  await waitFor(`Object.keys(${ui('sideSizes')} ?? {}).length === 0`, 'saved height removed');
});
