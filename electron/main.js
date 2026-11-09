// @ts-check
// The main process: starts the app, sets up git, the credential helper and
// the page's channels (handlers/), then opens the window (window.js).
const { app, dialog, session, protocol, net } = require('electron');
const path = require('node:path');
const git = require('./git');
const askpass = require('./askpass-server');
const settings = require('./settings');
const store = require('./store');
const hosting = require('./hosting');
const menu = require('./menu');
const launch = require('./launch');
const security = require('./security');
const engine = require('./engine');
const reporting = require('./reporting');
const updates = require('./updates');
const profiles = require('./profiles');
const window = require('./window');
const openRequests = require('./open-requests');
const handlers = require('./handlers');
const agentHandlers = require('./handlers/agents');

security.registerScheme(protocol);

// Lets tests (or a second profile) keep app data apart from the default.
if (process.env.GITOCTA_USER_DATA) app.setPath('userData', process.env.GITOCTA_USER_DATA);

// Apps started from the Dock or Finder get launchd's short PATH; add the
// Homebrew and MacPorts folders so git, gh and editors installed there run.
if (process.platform === 'darwin') {
  const dirs = (process.env.PATH ?? '').split(':').filter(Boolean);
  process.env.PATH = [...new Set([...dirs, '/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin'])].join(':');
}

// One Git Octa per profile: starting it again (`git-octa <path>`, a
// git-octa:// link on Windows and Linux) hands the command line to the
// running one and quits.
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
if (primary && app.isPackaged) app.setAsDefaultProtocolClient(launch.PROTOCOL);

// A bug in the main process: logged and maybe reported, then shown like
// Electron shows one when nothing handles it.
process.on('uncaughtException', (e) => {
  reporting.report({ kind: 'main', message: `${e?.name ?? 'Error'}: ${e?.message ?? e}`, stack: e?.stack });
  dialog.showErrorBox('A JavaScript error occurred in the main process', `Uncaught Exception:\n${e?.stack ?? e}`);
});
process.on('unhandledRejection', (e) => {
  const err = /** @type {any} */ (e);
  if (err?.cancelled) return;
  reporting.report({ kind: 'main', message: `${err?.name ?? 'Error'}: ${err?.message ?? err}`, stack: err?.stack });
});

// Repositories asked for on the command line or by a link (open-requests.js).
// Words before the arguments: the executable, plus the app's folder when
// started as `electron <folder>`.
const argvSkip = process.defaultApp ? 2 : 1;
openRequests.queue(launch.fromArgv(process.argv, process.cwd(), argvSkip));
if (launch.outdatedLauncher(process.argv)) app.whenReady().then(() => menu.outdatedCommand());
app.on('second-instance', (_e, argv, cwd) => {
  window.show();
  openRequests.queue(launch.fromArgv(argv, cwd, argvSkip));
  if (launch.outdatedLauncher(argv)) menu.outdatedCommand();
});
// macOS delivers links as an event, possibly before the app is ready.
app.on('open-url', (e, url) => {
  e.preventDefault();
  const t = launch.fromUrl(url);
  if (t) openRequests.queue([t]);
});

// Settings saved by older versions, in today's places.
function migrateSettings() {
  // Up to 0.4 a picked binary was saved as git.path ('' meant PATH, which
  // was the default): keep that pick, everyone else gets the bundled git.
  const legacyGit = settings.get().git.path;
  if (legacyGit) settings.update({ git: { executable: legacyGit, path: '' } });
  // Up to 0.4 the regroup instructions were saved as instructions.recompose.
  const legacyRegroup = settings.get().ai.instructions.recompose;
  if (legacyRegroup) settings.update({ ai: { instructions: { regroup: legacyRegroup, recompose: '' } } });
}

app.whenReady().then(async () => {
  if (!primary) return;
  security.guardPermissions(session.defaultSession);
  security.serveApp(session.defaultSession.protocol, net);
  const helper = await askpass.start(() => window.get(), hosting.credential);
  git.setEnv(helper.env);
  git.setAskpass(helper.grant);
  app.on('will-quit', helper.stop);
  agentHandlers.startApproval();
  git.setConnectedOrigins(hosting.connectedOrigins);
  engine.applyGeneral(settings.get());
  migrateSettings();
  await engine.applyGit(settings.get(), app.getPath('userData'));
  await profiles.apply(false).catch(() => {});

  handlers.register();

  const win = window.create();
  updates.start({
    onState: (s) => window.emit('updates:state', s),
    /* c8 ignore next: packaged builds only */
    enabled: () => settings.get().general.checkUpdates !== false,
  });
  // Settings, keys or recent repositories that couldn't be read were moved
  // aside (electron/store.js) and the app started without them.
  if (store.corrupted.length)
    dialog.showMessageBox(win, {
      type: 'warning',
      message: "Some of Git Octa's saved settings couldn't be read",
      detail: `They were moved aside and Git Octa started without them:\n\n${store.corrupted
        .map((c) => `${path.basename(c.file)} → ${c.backup}`)
        .join('\n')}`,
    });
});

app.on('window-all-closed', () => app.quit());
// Network commands run in their own process group, so they don't end with the app.
app.on('will-quit', () => git.cancelAll());
