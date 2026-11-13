// @ts-check
// The app itself: its version and updates, the menu's state, and the window
// (bringing it forward, reloading it, its theme and icon).
const { app, BrowserWindow, nativeTheme } = require('electron');
const path = require('node:path');
const menu = require('../menu');
const updates = require('../updates');
const window = require('../window');
const { handle, listen } = require('./channel');

function register() {
  handle('app:version', () => app.getVersion());
  handle('app:relaunch', () => {
    app.relaunch();
    app.exit(0);
  });
  handle('app:checkUpdates', () => updates.check());
  handle('app:updateState', () => updates.getState());
  handle('app:downloadUpdate', () => updates.download());
  handle('app:installUpdate', () => updates.install());
  handle('app:releaseNote', () => updates.takeReleaseNote());
  listen('menu:state', (_e, next) => menu.update(next));
  // A desktop notification was clicked: bring the window forward.
  listen('window:focus', () => window.show());
  // A panel couldn't show (the page's error boundary): load the page again.
  // The page can't reload itself, since will-navigate stops every navigation.
  listen('window:reload', (e) => e.sender.reload());
  // Preferences > UI: native window chrome follows the app theme.
  listen('window:theme', (_e, theme) => {
    if (['dark', 'light', 'system'].includes(theme)) nativeTheme.themeSource = theme;
  });
  // Preferences > UI: the window/taskbar icon follows the chosen logo.
  listen('window:icon', (e, variant) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w) w.setIcon(path.join(__dirname, '..', '..', 'assets', variant === 'light' ? 'icon-light.png' : 'icon.png'));
  });
}

module.exports = { register };
