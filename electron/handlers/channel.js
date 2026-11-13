// @ts-check
// How the main process answers the page. Every handler returns { ok, data } /
// { ok, error } so error messages survive the IPC boundary intact. Messages
// from anywhere but the app's own page in its window are refused. Channels
// and their arguments are listed in ../ipc.d.ts; each file in this folder
// registers one area's channels.
const { ipcMain } = require('electron');
const reporting = require('../reporting');
const security = require('../security');
const window = require('../window');

/**
 * @template {keyof import('../ipc').Invoke} K
 * @param {K} channel
 * @param {(...args: import('../ipc').Invoke[K]) => unknown} fn
 */
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!security.trustedSender(event, window.get()))
      return { ok: false, error: 'Refused: not sent by the Git Octa window.' };
    try {
      return { ok: true, data: await fn(.../** @type {import('../ipc').Invoke[K]} */ (args)) };
    } catch (e) {
      // An error the user may report (reporting.js): its ID goes with the message.
      let report = null;
      try {
        report = reporting.fromRequest(channel === 'git' ? String(args[0]) : channel, e);
      } catch {
        // reporting never stands in the way of the error itself
      }
      return { ok: false, error: (e instanceof Error && e.message) || String(e), ...(report ? { report } : {}) };
    }
  });
}

/**
 * Renderer messages that need no reply.
 * @template {keyof import('../ipc').Send} K
 * @param {K} channel
 * @param {(event: Electron.IpcMainEvent, ...args: import('../ipc').Send[K]) => void} fn
 */
function listen(channel, fn) {
  ipcMain.on(channel, (event, ...args) => {
    if (security.trustedSender(event, window.get())) fn(event, .../** @type {import('../ipc').Send[K]} */ (args));
  });
}

module.exports = { handle, listen };
