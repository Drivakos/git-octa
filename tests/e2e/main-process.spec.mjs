// The main process on paths no click reaches in a test run: an error nothing
// handles, a link from the system, menu items that relaunch or install, the
// updater of a packaged build, a crashed or hung window, keys without the
// system keychain, and the reporting and Agents log hooks.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp } from './harness.mjs';

const h = useApp();
const ELECTRON = path.resolve(import.meta.dirname, '..', '..', 'electron');
const { run, waitFor } = h;
// Runs `body` in the main process with `req` (its require) and electron in scope.
const main = (body) =>
  h.mainEval(`(async () => {
    // The app's own modules, as electron/main.js requires them.
    const req = process.mainModule.require('module').createRequire(${JSON.stringify(ELECTRON)} + '/main.js');
    const electron = req('electron');
    ${body}
  })()`);
const check = (ok, message) => {
  if (!ok) throw new Error(message);
};

test('an error nothing handles is shown and reported; a cancelled one is not', async () => {
  const shown = await main(`
    const { dialog } = electron;
    const real = dialog.showErrorBox;
    let box = null;
    dialog.showErrorBox = (title, text) => (box = { title, text });
    const reporting = req('./reporting');
    const reports = [];
    const realReport = reporting.report;
    reporting.report = (input) => reports.push(input);
    try {
      process.emit('uncaughtException', new TypeError('boom'));
      process.emit('unhandledRejection', Object.assign(new Error('gone'), { cancelled: true }));
      process.emit('unhandledRejection', new RangeError('late'));
      process.emit('unhandledRejection', 'a plain value');
    } finally {
      dialog.showErrorBox = real;
      reporting.report = realReport;
    }
    return { box, reports: reports.map((r) => r.message) };
  `);
  check(shown.box?.title === 'A JavaScript error occurred in the main process', JSON.stringify(shown));
  check(/Uncaught Exception:\nTypeError: boom/.test(shown.box.text), shown.box.text);
  check(
    JSON.stringify(shown.reports) === JSON.stringify(['TypeError: boom', 'RangeError: late', 'Error: a plain value']),
    JSON.stringify(shown.reports),
  );
});

test('a git-octa:// link from the system opens its repository', async () => {
  const other = path.join(h.fixture, 'linked');
  fs.mkdirSync(other);
  h.gitc(other, 'init', '-q');
  await main(`
    let prevented = false;
    electron.app.emit('open-url', { preventDefault: () => (prevented = true) }, 'git-octa://open?path=' + encodeURIComponent(${JSON.stringify(other)}));
    if (!prevented) throw new Error('not prevented');
    electron.app.emit('open-url', { preventDefault() {} }, 'https://example.com/not-ours');
  `);
  await waitFor(`$t('.modal h3', 'Open a repository from a link')`, 'confirmation for an unknown folder');
  await run(`$click('.modal .dialog-actions button', 'Open')`);
  await waitFor(`$t('.tab', 'linked')`, 'linked repository opened in a tab');
});

test('API keys without the system keychain are kept as they are', async () => {
  const kept = await main(`
    const { safeStorage } = electron;
    const real = safeStorage.isEncryptionAvailable;
    safeStorage.isEncryptionAvailable = () => false;
    const settings = req('./settings');
    try {
      settings.setKey('ollama', 'plain-key');
      return { key: settings.getKey('ollama'), stored: req('fs').readFileSync(req('path').join(electron.app.getPath('userData'), 'secrets.json'), 'utf8') };
    } finally {
      safeStorage.isEncryptionAvailable = real;
      settings.setKey('ollama', '');
    }
  `);
  check(kept.key === 'plain-key', JSON.stringify(kept));
  check(JSON.parse(kept.stored).ollama.plain === 'plain-key', kept.stored);
});

test('menu: Install Command Line Tool that fails says why; Relaunch and Toggle Full Screen', async () => {
  const out = await main(`
    const { dialog, app, Menu } = electron;
    const items = Menu.getApplicationMenu().items.flatMap((m) => m.submenu?.items ?? []);
    const item = (re) => items.find((i) => re.test(i.label));
    const realBox = dialog.showMessageBox;
    let box = null;
    dialog.showMessageBox = async (...a) => ((box = a.at(-1)), { response: 0 });
    // A file where the command's folder would be.
    const blocker = req('path').join(app.getPath('userData'), 'not-a-folder');
    req('fs').writeFileSync(blocker, '');
    const target = process.env.GITOCTA_CLI_TARGET;
    process.env.GITOCTA_CLI_TARGET = req('path').join(blocker, 'git-octa');
    try {
      item(/Install Command/).click();
      for (let i = 0; i < 50 && !box; i++) await new Promise((r) => setTimeout(r, 50));
    } finally {
      process.env.GITOCTA_CLI_TARGET = target;
      dialog.showMessageBox = realBox;
    }
    const realRelaunch = app.relaunch, realExit = app.exit;
    let relaunched = false, exited = null;
    app.relaunch = () => (relaunched = true);
    app.exit = (code) => (exited = code);
    try {
      item(/Relaunch/).click();
    } finally {
      app.relaunch = realRelaunch;
      app.exit = realExit;
    }
    const win = req('./window').get();
    const realFull = win.setFullScreen;
    let full = null;
    win.setFullScreen = (v) => (full = v);
    try {
      item(/Full Screen/).click();
    } finally {
      win.setFullScreen = realFull;
    }
    return { box, relaunched, exited, full };
  `);
  check(out.box?.message === "Couldn't install the git-octa command", JSON.stringify(out.box));
  check(/EEXIST|ENOTDIR/.test(out.box.detail), out.box.detail);
  check(out.relaunched && out.exited === 0, 'relaunch');
  check(out.full === true, 'full screen');
});

test('a terminal and a folder in the editor, with nothing set in External Tools', async () => {
  const marker = path.join(h.fixture, 'terminal-ran');
  const stub = path.join(h.fixture, 'my-terminal');
  fs.writeFileSync(stub, `#!/bin/sh\npwd > '${marker}'\n`, { mode: 0o755 });
  const out = await main(`
    const tools = req('./external-tools');
    const settings = req('./settings');
    settings.update({ tools: { terminal: '', editorRepo: '' } });
    const saved = process.env.TERMINAL;
    process.env.TERMINAL = ${JSON.stringify(stub)};
    const { shell } = electron;
    const realOpen = shell.openPath;
    const opened = [];
    shell.openPath = async (p) => (opened.push(p), opened.length > 1 ? 'No application knows how to open it' : '');
    try {
      const terminal = await tools.openTerminal(${JSON.stringify(h.demo)});
      await tools.openFolderInEditor(${JSON.stringify(h.demo)});
      const failed = await tools.openFolderInEditor(${JSON.stringify(h.demo)}).then(() => null, (e) => e.message);
      return { terminal, opened, failed };
    } finally {
      process.env.TERMINAL = saved;
      shell.openPath = realOpen;
    }
  `);
  check(out.terminal === stub, JSON.stringify(out));
  check(out.opened.length === 2 && out.opened[0] === h.demo, JSON.stringify(out));
  check(out.failed === 'No application knows how to open it', JSON.stringify(out));
  await h.until(() => fs.existsSync(marker), 'terminal started');
  check(fs.realpathSync(fs.readFileSync(marker, 'utf8').trim()) === fs.realpathSync(h.demo), 'terminal folder');
});

test('a file opened in the editor from External Tools', async () => {
  const marker = path.join(h.fixture, 'editor-opened');
  const stub = path.join(h.fixture, 'my-editor');
  fs.writeFileSync(stub, `#!/bin/sh\nprintf '%s' "$1" > '${marker}'\n`, { mode: 0o755 });
  await main(`req('./settings').update({ tools: { editor: ${JSON.stringify(`${stub} %f`)} } });`);
  try {
    const r = await run(`return await window.octa.openFile(${JSON.stringify(h.demo)}, 'app.txt')`);
    check(r?.ok !== false, JSON.stringify(r));
    await h.until(() => fs.existsSync(marker), 'editor started');
    check(fs.readFileSync(marker, 'utf8') === path.join(h.demo, 'app.txt'), fs.readFileSync(marker, 'utf8'));
  } finally {
    await main(`req('./settings').update({ tools: { editor: '' } });`);
  }
});

test("an error report can't be prepared: the request still fails with its own message", async () => {
  const r = await main(`
    const reporting = req('./reporting');
    const real = reporting.fromRequest;
    reporting.fromRequest = () => { throw new Error('reporting broke'); };
    globalThis.__restoreReporting = () => (reporting.fromRequest = real);
  `).then(() => run(`return await window.octa.git('noSuchOperation', ${JSON.stringify(h.demo)})`));
  await main(`globalThis.__restoreReporting()`);
  check(r.ok === false && !r.report && /noSuchOperation|Unknown/.test(r.error), JSON.stringify(r));
});

test('an error to ask about tells the window; the Agents log tells it about new steps', async () => {
  await main(`
    const settings = req('./settings');
    settings.update({ reporting: { enabled: true, choose: true } });
    process.env.GITOCTA_REPORT_DSN ||= 'http://key@127.0.0.1:9/1';
    req('./reporting').report({ kind: 'main', message: 'TypeError: shown to the user' });
  `);
  await waitFor(`$t('body', 'TypeError: shown to the user') || $t('body', 'Report')`, 'report offered');
  await main(`req('./settings').update({ reporting: { enabled: false } });`);
  // The Agents log: the page reads it once, then hears about each new step.
  await run(`window.__agentLog = 0; window.octa.onAgentLog(() => window.__agentLog++); await window.octa.agentLog();`);
  await main(`
    req('./agent-log').record(electron.app.getPath('userData'), {
      time: Date.now(), agent: 'claude', tool: 'status', title: 'Status', repo: ${JSON.stringify(h.demo)},
      read: true, ms: 1, error: null, commands: [],
    });
  `);
  await waitFor(`window.__agentLog > 0`, 'agents log change sent to the window');
});

test('the updater of a packaged build: check, download with progress, install, and checks on a timer', async () => {
  const out = await main(`
    const { app } = electron;
    const EventEmitter = req('events');
    const fake = new EventEmitter();
    fake.calls = [];
    fake.setFeedURL = (o) => fake.calls.push(['feed', o.url]);
    fake.checkForUpdates = async () => (
      fake.calls.push(['check']), { isUpdateAvailable: true, updateInfo: { version: '99.0.0' } }
    );
    fake.downloadUpdate = async () => {
      fake.calls.push(['download']);
      fake.emit('download-progress', { percent: 42.7 });
      fake.emit('update-downloaded', { version: '99.0.0' });
    };
    fake.quitAndInstall = () => {
      fake.calls.push(['install']);
      fake.emit('error', new Error('The installer needs a password'));
    };
    const id = req.resolve('electron-updater');
    const before = req.cache[id];
    req.cache[id] = { id, filename: id, loaded: true, exports: { autoUpdater: fake } };
    const packaged = Object.getOwnPropertyDescriptor(app, 'isPackaged') ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(app), 'isPackaged');
    Object.defineProperty(app, 'isPackaged', { get: () => true, configurable: true });
    process.env.GITOCTA_UPDATE_FEED = 'http://127.0.0.1:9/feed';
    // On Linux only an AppImage (or a deb or rpm) installs its own updates.
    const appImage = process.env.APPIMAGE;
    if (process.platform === 'linux') process.env.APPIMAGE = '/opt/Git Octa.AppImage';
    // Fresh copies of the module, so each starts with no update in sight.
    const fresh = () => {
      delete req.cache[req.resolve('./updates')];
      return req('./updates');
    };
    let updates = fresh();
    const states = [];
    const realTimeout = global.setTimeout;
    try {
      // start() checks after a delay, then on a timer: run its first check now.
      let tick = null;
      global.setTimeout = (fn) => ((tick = fn), { unref() {} });
      updates.start({ onState: (s) => states.push(s.status + (s.percent != null ? ':' + s.percent : '')), enabled: () => true });
      global.setTimeout = realTimeout;
      await tick();
      const checked = await updates.check();
      const again = await updates.check();
      await updates.download();
      await updates.download();
      const whileReady = await updates.check();
      const installed = await updates.install().then(() => null, (e) => e.message);
      // A check that fails, then a download that fails and goes back to available.
      updates = fresh();
      const realCheck = fake.checkForUpdates;
      fake.checkForUpdates = async () => { throw new Error('offline'); };
      const offline = await updates.check().then(() => null, (e) => e.message);
      fake.checkForUpdates = realCheck;
      await updates.check();
      fake.downloadUpdate = async () => { throw new Error('disk full'); };
      const full = await updates.download().then(() => null, (e) => e.message);
      const notReady = await updates.install().then(() => null, (e) => e.message);
      return { checked, again: again.latest, whileReady: whileReady.installable, installed, offline, full, notReady, states, calls: fake.calls };
    } finally {
      global.setTimeout = realTimeout;
      delete process.env.GITOCTA_UPDATE_FEED;
      if (appImage === undefined) delete process.env.APPIMAGE;
      else process.env.APPIMAGE = appImage;
      if (before) req.cache[id] = before;
      else delete req.cache[id];
      if (packaged) Object.defineProperty(app, 'isPackaged', packaged);
      else delete app.isPackaged;
    }
  `);
  check(out.checked.available && out.checked.installable && out.checked.latest === '99.0.0', JSON.stringify(out));
  check(out.whileReady === true, JSON.stringify(out));
  check(out.installed === 'The installer needs a password', JSON.stringify(out));
  check(out.offline === 'offline', JSON.stringify(out));
  check(out.full === 'disk full', JSON.stringify(out));
  check(out.notReady === 'The update has not been downloaded yet', JSON.stringify(out));
  check(
    out.states.includes('downloading:42') && out.states.some((x) => x.startsWith('ready')),
    JSON.stringify(out.states),
  );
  check(
    JSON.stringify(out.calls[0]) === JSON.stringify(['feed', 'http://127.0.0.1:9/feed']),
    JSON.stringify(out.calls),
  );
});

test('the updater of a packaged build reads the feed of whichever repository has the newest release', async () => {
  const out = await main(`
    const { app } = electron;
    const EventEmitter = req('events');
    const fake = new EventEmitter();
    fake.calls = [];
    fake.setFeedURL = (o) => fake.calls.push(o.owner + '/' + o.repo);
    fake.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: { version: '99.0.0' } });
    const id = req.resolve('electron-updater');
    const before = req.cache[id];
    req.cache[id] = { id, filename: id, loaded: true, exports: { autoUpdater: fake } };
    const packaged = Object.getOwnPropertyDescriptor(app, 'isPackaged') ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(app), 'isPackaged');
    Object.defineProperty(app, 'isPackaged', { get: () => true, configurable: true });
    const appImage = process.env.APPIMAGE;
    if (process.platform === 'linux') process.env.APPIMAGE = '/opt/Git Octa.AppImage';
    const api = process.env.GITOCTA_GITHUB_API;
    const feedEnv = process.env.GITOCTA_UPDATE_FEED;
    delete process.env.GITOCTA_UPDATE_FEED;
    let tags = {};
    const server = req('http').createServer((r, res) => {
      const repo = r.url.split('/').slice(2, 4).join('/');
      if (!tags[repo]) return res.writeHead(404).end('{}');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ tag_name: tags[repo], html_url: 'https://github.com/' + repo + '/releases/tag/' + tags[repo] }));
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    process.env.GITOCTA_GITHUB_API = 'http://127.0.0.1:' + server.address().port;
    const fresh = () => {
      delete req.cache[req.resolve('./updates')];
      return req('./updates');
    };
    try {
      let updates = fresh();
      // Only the releases-only repository has one, as before 0.12.2.
      tags = { 'Drivakos/git-octa-releases': 'v99.0.0' };
      const first = await updates.check();
      // Releases then go to the source repository, as from 0.12.2.
      tags = { 'Drivakos/git-octa': 'v99.1.0', 'Drivakos/git-octa-releases': 'v99.0.0' };
      const second = await updates.check();
      const third = await updates.check();
      return { first: first.url, second: second.url, third: third.url, calls: fake.calls };
    } finally {
      server.close();
      process.env.GITOCTA_GITHUB_API = api;
      if (feedEnv !== undefined) process.env.GITOCTA_UPDATE_FEED = feedEnv;
      if (appImage === undefined) delete process.env.APPIMAGE;
      else process.env.APPIMAGE = appImage;
      if (before) req.cache[id] = before;
      else delete req.cache[id];
      if (packaged) Object.defineProperty(app, 'isPackaged', packaged);
      else delete app.isPackaged;
    }
  `);
  check(out.first === 'https://github.com/Drivakos/git-octa-releases/releases/tag/v99.0.0', JSON.stringify(out));
  check(out.second === 'https://github.com/Drivakos/git-octa/releases/tag/v99.0.0', JSON.stringify(out));
  // The feed is set when the repository changes, not on every check.
  check(
    JSON.stringify(out.calls) === JSON.stringify(['Drivakos/git-octa-releases', 'Drivakos/git-octa']),
    JSON.stringify(out.calls),
  );
});

// Last: these reload the page.
test('a hung window offers to wait or reload; a crashed one to reload or quit', async () => {
  await h.saveCoverage();
  const out = await main(`
    const { dialog, app } = electron;
    const win = req('./window').get();
    const realBox = dialog.showMessageBox, realQuit = app.quit;
    const asked = [];
    let answer = 0;
    dialog.showMessageBox = async (_w, o) => (asked.push(o.message), { response: answer });
    let quit = 0;
    app.quit = () => quit++;
    const reporting = req('./reporting');
    const realReport = reporting.report;
    const reports = [];
    reporting.report = (r) => reports.push(r.message);
    const loaded = () => new Promise((r) => win.webContents.once('did-finish-load', r));
    // The page isn't really hung: reloading it is enough here.
    const realCrash = win.webContents.forcefullyCrashRenderer;
    win.webContents.forcefullyCrashRenderer = () => asked.push('crash renderer');
    try {
      // Hung: Wait, then (hung again) Reload, which ends the page's process first.
      win.emit('unresponsive');
      await new Promise((r) => setTimeout(r, 50));
      win.emit('unresponsive');
      // While a question is open, another hang asks nothing more.
      win.emit('unresponsive');
      win.emit('responsive');
      await new Promise((r) => setTimeout(r, 50));
      answer = 1;
      const reloaded = loaded();
      win.emit('unresponsive');
      await reloaded;
      // Crashed: Quit, then Reload.
      win.webContents.emit('render-process-gone', {}, { reason: 'clean-exit' });
      win.webContents.emit('render-process-gone', {}, { reason: 'oom' });
      await new Promise((r) => setTimeout(r, 50));
      answer = 0;
      const again = loaded();
      win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
      await again;
      return { asked, quit, reports };
    } finally {
      dialog.showMessageBox = realBox;
      app.quit = realQuit;
      reporting.report = realReport;
      win.webContents.forcefullyCrashRenderer = realCrash;
    }
  `);
  check(
    JSON.stringify(out.asked) ===
      JSON.stringify([
        'Git Octa is not responding',
        'Git Octa is not responding',
        'Git Octa is not responding',
        'crash renderer',
        "Git Octa's window stopped working",
        "Git Octa's window stopped working",
      ]),
    JSON.stringify(out),
  );
  check(out.quit === 1, JSON.stringify(out));
  check(
    out.reports.join() === 'The window stopped working (oom),The window stopped working (crashed)',
    JSON.stringify(out),
  );
  // The page reloaded: its helpers again, once it has settled.
  await h.until(async () => {
    try {
      await h.page.waitForLoadState('domcontentloaded');
      await h.installHelpers();
      return true;
    } catch {
      return false;
    }
  }, 'page back after the reload');
  await waitFor(`document.querySelector('.tab')`, 'the app is back after the reload');
});
