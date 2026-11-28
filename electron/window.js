// @ts-check
// The app's window: creating it, recovering when its page crashes or hangs,
// bringing it forward, and messages to its page.
const { app, BrowserWindow, dialog, shell } = require('electron');
const path = require('node:path');
const menu = require('./menu');
const reporting = require('./reporting');
const security = require('./security');
const settings = require('./settings');

/** @type {BrowserWindow | null} */
let win = null;

// The UI tests run the app out of the way (GITOCTA_TEST_BACKGROUND): its
// window is shown, so the page keeps rendering, but never takes the focus,
// can't be seen or clicked, and on macOS the app has no Dock icon.
const background = !!process.env.GITOCTA_TEST_BACKGROUND;

// Preferences ▸ UI Customization ▸ Background transparency (a percentage)
// lets the desktop show through the page's backgrounds. It can only be set
// when the window is created, so a change takes a relaunch. Electron makes a
// window see-through on Windows only without the system title bar, so the
// window stays opaque there. The page learns it is see-through from this
// argument (preload.js).
const TRANSPARENT_ARG = '--octa-transparent';
const seeThrough = () => process.platform !== 'win32' && Number(settings.get().ui.transparency) > 0;
// A see-through window on macOS loses its title bar and its close, minimize
// and full screen buttons, and the clear frame can't be dragged. So it hides
// the title bar instead: macOS draws the buttons over the tab bar, which
// makes room for them and becomes the place to drag the window from
// (shell.css). The page learns this from its own argument.
const TRAFFIC_LIGHTS_ARG = '--octa-traffic-lights';
// Centred on the tab bar's 34px.
const TRAFFIC_LIGHTS = { x: 12, y: 10 };

const get = () => win;
// The parent for a dialog. Electron's dialogs take a missing window too,
// though its types don't say so.
const dialogParent = () => /** @type {BrowserWindow} */ (win);

function create() {
  const transparent = seeThrough();
  const trafficLights = transparent && process.platform === 'darwin';
  /** @type {string[]} */
  const args = [];
  if (transparent) args.push(TRANSPARENT_ARG);
  if (trafficLights) args.push(TRAFFIC_LIGHTS_ARG);
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 600,
    title: 'Git Octa',
    show: !background,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    backgroundColor: transparent ? '#00000000' : '#13181a',
    transparent,
    ...(trafficLights && { titleBarStyle: 'hidden', trafficLightPosition: TRAFFIC_LIGHTS }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: args,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const w = win;
  if (background) {
    if (process.platform === 'darwin') app.setActivationPolicy('accessory');
    w.setOpacity(0);
    w.setIgnoreMouseEvents(true);
    w.showInactive();
  }
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:\/\/|mailto:)/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  if (process.env.GITOCTA_DEBUG) {
    w.webContents.on('console-message', (e) => console.log(`[renderer:${e.level}] ${e.message}`));
  }
  // The page crashed or stopped answering: say so and offer a reload, rather
  // than leave an empty or frozen window. Open tabs come back with the page.
  let restarting = false;
  w.webContents.on('render-process-gone', async (_e, { reason }) => {
    if (restarting || reason === 'clean-exit' || w.isDestroyed()) return;
    reporting.report({ kind: 'crash', message: `The window stopped working (${reason})` });
    const { response } = await dialog.showMessageBox(w, {
      type: 'error',
      message: "Git Octa's window stopped working",
      detail: `Reload it to carry on where you were (${reason}).`,
      buttons: ['Reload', 'Quit'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0 && !w.isDestroyed()) w.reload();
    else app.quit();
  });
  // Closed by itself when the page starts answering again.
  /** @type {AbortController | null} */
  let hang = null;
  w.on('unresponsive', async () => {
    if (hang || w.isDestroyed()) return;
    hang = new AbortController();
    const { response } = await dialog.showMessageBox(w, {
      type: 'warning',
      message: 'Git Octa is not responding',
      detail: 'It may be busy with a large repository or diff. Wait for it, or reload the window.',
      buttons: ['Wait', 'Reload'],
      defaultId: 0,
      cancelId: 0,
      signal: hang.signal,
    });
    hang = null;
    if (response !== 1 || w.isDestroyed()) return;
    // A hung page can't reload itself: end its process first.
    restarting = true;
    w.webContents.forcefullyCrashRenderer();
    w.reload();
    w.webContents.once('did-finish-load', () => (restarting = false));
  });
  w.on('responsive', () => hang?.abort());
  menu.init(w);
  w.loadURL(security.PAGE_URL);
  w.on('closed', () => {
    win = null;
  });
  return w;
}

function show() {
  if (!win || win.isDestroyed()) return;
  if (background) return win.showInactive();
  /* c8 ignore next 3: the tests keep the window in the background */
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** @param {string} title */
function setTitle(title) {
  win?.setTitle(title);
}

/**
 * Messages to the renderer, typed by ipc.d.ts.
 * @template {keyof import('./ipc').Events} K
 * @param {K} channel
 * @param {import('./ipc').Events[K]} args
 */
function emit(channel, ...args) {
  win?.webContents.send(channel, ...args);
}

module.exports = { create, get, dialogParent, show, setTitle, emit };
