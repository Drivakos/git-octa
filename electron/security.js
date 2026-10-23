// @ts-check
// Who may talk to the main process, and which web permissions the page gets
// (Electron's security checklist: #17 IPC senders, #5 permission requests).
const path = require('node:path');
const { fileURLToPath } = require('node:url');

// The renderer's page, inside app.asar in packaged builds.
const PAGE = path.join(__dirname, '..', 'dist', 'index.html');

// Web permissions the page uses: desktop notifications (Preferences >
// Notifications). Electron grants every permission unless told otherwise.
const PERMISSIONS = new Set(['notifications']);

/**
 * True when `url` is the app's own page, whatever its hash or query.
 * @param {string | undefined} url
 * @param {string} [page]
 */
function isAppPage(url, page = PAGE) {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== 'file:') return false;
    u.hash = '';
    u.search = '';
    const a = path.resolve(fileURLToPath(u));
    const b = path.resolve(page);
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return false;
  }
}

/**
 * True when an IPC message came from the main frame of the app's window,
 * showing the app's own page.
 * @param {Pick<Electron.IpcMainEvent, 'sender' | 'senderFrame'>} event
 * @param {Electron.BrowserWindow | null} win
 * @param {string} [page]
 */
function trustedSender(event, win, page = PAGE) {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return false;
  const frame = event.senderFrame;
  return !!frame && !frame.parent && isAppPage(frame.url, page);
}

/**
 * Whether the page at `url` may use a web permission.
 * @param {string} permission
 * @param {string | undefined} url
 * @param {string} [page]
 */
function allowPermission(permission, url, page = PAGE) {
  return PERMISSIONS.has(permission) && isAppPage(url, page);
}

/**
 * Deny every permission request and check except those in PERMISSIONS from
 * the app's page.
 * @param {Electron.Session} ses
 */
function guardPermissions(ses) {
  ses.setPermissionRequestHandler((_wc, permission, callback, details) =>
    callback(allowPermission(permission, details.requestingUrl)),
  );
  ses.setPermissionCheckHandler((_wc, permission, _origin, details) =>
    allowPermission(permission, details.requestingUrl),
  );
}

module.exports = { PAGE, isAppPage, trustedSender, allowPermission, guardPermissions };
