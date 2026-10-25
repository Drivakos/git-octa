// @ts-check
// Where the page comes from, who may talk to the main process, and which web
// permissions the page gets (Electron's security checklist: #18 a custom
// protocol instead of file://, #17 IPC senders, #5 permission requests).
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// The built interface (inside app.asar in packaged builds), served as
// app://git-octa/… so the page never runs from file://.
const DIST = path.join(__dirname, '..', 'dist');
const SCHEME = 'app';
const HOST = 'git-octa';
const PAGE_URL = `${SCHEME}://${HOST}/index.html`;

// Web permissions the page uses: desktop notifications (Preferences >
// Notifications). Electron grants every permission unless told otherwise.
const PERMISSIONS = new Set(['notifications']);

/**
 * True when `url` is the app's own page, whatever its hash or query.
 * @param {string | undefined} url
 */
function isAppPage(url) {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === `${SCHEME}:` && u.host === HOST && u.pathname === '/index.html';
  } catch {
    return false;
  }
}

/**
 * The file in dist/ an app:// URL names, or null for another host or a path
 * outside dist/.
 * @param {string} url
 * @param {string} [dist]
 */
function distFile(url, dist = DIST) {
  try {
    const u = new URL(url);
    if (u.protocol !== `${SCHEME}:` || u.host !== HOST) return null;
    const file = path.resolve(dist, '.' + decodeURIComponent(u.pathname));
    const rel = path.relative(dist, file);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? file : null;
  } catch {
    return null;
  }
}

// app:// behaves like https: (a standard, secure origin) for the page's
// relative URLs, its CSP 'self' and fetch. Must run before the app is ready.
/** @param {Electron.Protocol} protocol */
function registerScheme(protocol) {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/**
 * Serve dist/ on app://git-octa/.
 * @param {Electron.Protocol} protocol
 * @param {Electron.Net} net
 */
function serveApp(protocol, net) {
  protocol.handle(SCHEME, (req) => {
    const file = distFile(req.url);
    return file ? net.fetch(pathToFileURL(file).href) : new Response('Not found', { status: 404 });
  });
}

/**
 * True when an IPC message came from the main frame of the app's window,
 * showing the app's own page.
 * @param {Pick<Electron.IpcMainEvent, 'sender' | 'senderFrame'>} event
 * @param {Electron.BrowserWindow | null} win
 */
function trustedSender(event, win) {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return false;
  const frame = event.senderFrame;
  return !!frame && !frame.parent && isAppPage(frame.url);
}

/**
 * Whether the page at `url` may use a web permission.
 * @param {string} permission
 * @param {string | undefined} url
 */
function allowPermission(permission, url) {
  return PERMISSIONS.has(permission) && isAppPage(url);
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

module.exports = {
  PAGE_URL,
  isAppPage,
  distFile,
  registerScheme,
  serveApp,
  trustedSender,
  allowPermission,
  guardPermissions,
};
