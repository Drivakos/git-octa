// Updates: asks GitHub for the latest release of Git Octa. Releases are
// published to a public repository of their own (REPO), apart from the
// source, so the anonymous requests can read them. Where the installed
// format can replace itself (the macOS app, the Windows installer, the Linux
// AppImage, deb and rpm), electron-updater downloads the release and installs
// it on restart. The Windows zip, the Linux tar.gz and development builds only
// get a link to the release page. Every request is anonymous: no token.
//
// A packaged app checks shortly after launch and then every 4 hours (10
// minutes after a failed check), unless Preferences > General turns that off.
// Nothing downloads until the user clicks Update. A failed check shows in the
// status bar until one succeeds.
// GITOCTA_GITHUB_API points the release-page check, and GITOCTA_UPDATE_FEED
// the installer's (a folder of latest*.yml files and installers), at another
// server (tests).
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const activity = require('./activity');
const settings = require('./settings');
const API = (process.env.GITOCTA_GITHUB_API || 'https://api.github.com').replace(/\/$/, '');
// Must match build.publish in package.json, which installers read.
const REPO = 'Drivakos/git-octa-releases';
const RELEASES = `https://github.com/${REPO}/releases`;
// The website's changelog page gives every version an id of "v" + the
// version (its src/app/changelog/page.tsx), so a release links straight to
// its own entry.
const CHANGELOG = 'https://gitocta.com/changelog';
const FIRST_CHECK = 10_000;
const INTERVAL = 4 * 60 * 60_000;
const RETRY = 10 * 60_000;

// "v1.10.0" > "1.9.2"; a pre-release ("1.0.0-beta.1") counts as its release.
function newer(latest, current) {
  const parts = (v) =>
    String(v)
      .replace(/^v/, '')
      .split(/[-+]/)[0]
      .split('.')
      .map((n) => Number(n) || 0);
  const [a, b] = [parts(latest), parts(current)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

/** Where a version's entry sits on the website's changelog. @param {string} version */
const changelogUrl = (version) => `${CHANGELOG}#v${version}`;

/**
 * What to announce once after an update: the version now running and its
 * entry on the changelog. `last` is the version that ran before, so a first
 * install (nothing before) and a downgrade announce nothing.
 * @param {string} last @param {string} current
 */
function releaseNote(last, current) {
  if (!last || !current || !newer(current, last)) return null;
  return { version: current, url: changelogUrl(current) };
}

// Asked for once when the window opens: the note for this version, if the
// app has just replaced an older one. Remembering the version here is what
// keeps it to once per release, so the note is gone after the first ask.
function takeReleaseNote() {
  const current = app.getVersion();
  const last = String(settings.get().general.lastVersion ?? '');
  if (last !== current) settings.update({ general: { lastVersion: current } });
  return releaseNote(last, current);
}

// The last answer and its ETag. Asking again with If-None-Match gets a 304
// while nothing changed, which GitHub doesn't count against the 60 anonymous
// requests an hour.
let cached = null;

// Resolves { current, latest, url, available }. Drafts and pre-releases are
// not "latest" on GitHub, so they're never offered. A 404 means the releases
// repository is missing, private or empty, which is an error, not "up to date".
async function checkForUpdates(current) {
  const res = await activity.request(
    `${API}/repos/${REPO}/releases/latest`,
    {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Git-Octa',
        ...(cached ? { 'If-None-Match': cached.etag } : {}),
      },
      signal: AbortSignal.timeout(15000),
    },
    { read: true },
  );
  let release;
  if (res.status === 304 && cached) release = cached.release;
  else {
    if (res.status === 404) throw new Error(`No published release found at ${RELEASES}`);
    if (!res.ok) throw new Error(`GitHub answered ${res.status} ${res.statusText}`);
    release = await res.json();
    const etag = res.headers.get('etag');
    cached = etag ? { etag, release } : null;
  }
  const latest = String(release.tag_name ?? '').replace(/^v/, '');
  const url = /^https:\/\//.test(release.html_url) ? release.html_url : RELEASES;
  return { current, latest, url, available: !!latest && newer(latest, current) };
}

/**
 * Whether this installation can update itself. electron-builder writes the
 * NSIS uninstaller next to the exe and `package-type` into the deb and rpm
 * resources; the AppImage runtime sets APPIMAGE.
 * @param {{ packaged: boolean, platform: string, exeDir: string, resources: string, appImage?: string }} at
 */
function installable(at) {
  if (!at.packaged) return false;
  if (at.platform === 'darwin') return true;
  if (at.platform === 'win32') return fs.existsSync(path.join(at.exeDir, 'Uninstall Git Octa.exe'));
  if (at.platform === 'linux') return !!at.appImage || fs.existsSync(path.join(at.resources, 'package-type'));
  return false;
}

const here = () =>
  installable({
    packaged: app.isPackaged,
    platform: process.platform,
    exeDir: path.dirname(process.execPath),
    resources: process.resourcesPath,
    appImage: process.env.APPIMAGE,
  });

// What the status bar shows: 'idle', 'available' (with the release page for
// formats that can't install), 'downloading' (percent), 'ready' to restart or
// 'error' when the last check failed.
/** @type {{ status: 'idle' | 'available' | 'downloading' | 'ready' | 'error', version?: string, percent?: number, installable?: boolean, url?: string, error?: string }} */
let state = { status: 'idle' };
/** @type {(s: typeof state) => void} */
let onState = () => {};
function setState(next) {
  state = next;
  onState(state);
}

let updater = null;
// The download's Activity Log entry. On macOS downloadUpdate() resolves after
// update-downloaded, so whichever comes first ends it.
let downloadLog = null;
// The last 'error' event. electron-updater reports a failed install (a deb or
// rpm when the user can't use sudo) only as an event, and an 'error' event with
// no listener would throw in the main process.
let lastError = null;
function getUpdater() {
  if (updater) return updater;
  updater = require('electron-updater').autoUpdater;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = true;
  updater.logger = null;
  if (process.env.GITOCTA_UPDATE_FEED)
    updater.setFeedURL({ provider: 'generic', url: process.env.GITOCTA_UPDATE_FEED });
  updater.on('error', (e) => (lastError = e));
  updater.on('download-progress', (p) => setState({ ...state, status: 'downloading', percent: Math.floor(p.percent) }));
  updater.on('update-downloaded', (info) => {
    downloadLog?.done();
    setState({ ...state, status: 'ready', version: info.version });
  });
  return updater;
}

// The first line of an error, short enough for the status bar's tooltip.
// electron-updater's messages carry the response and a stack after it.
const firstLine = (e) => {
  const line = String(e?.message ?? e)
    .split('\n')[0]
    .trim();
  return line.length > 200 ? `${line.slice(0, 200)}…` : line;
};

// Help > Check for Updates and the periodic check. Resolves { current, latest,
// url, available, installable }. A failure also puts 'error' in the status bar.
async function check() {
  const current = app.getVersion();
  if (state.status === 'downloading' || state.status === 'ready') {
    return { current, latest: state.version, url: state.url, available: true, installable: true };
  }
  try {
    return await checkNow(current);
  } catch (e) {
    setState({ status: 'error', error: firstLine(e) });
    throw e;
  }
}

async function checkNow(current) {
  if (!here()) {
    const r = await checkForUpdates(current);
    setState(
      r.available ? { status: 'available', version: r.latest, installable: false, url: r.url } : { status: 'idle' },
    );
    return { ...r, installable: false };
  }
  const log = activity.add({ kind: 'request', text: `GET ${RELEASES} (update check)`, read: true });
  try {
    const r = await getUpdater().checkForUpdates();
    log.done();
    const latest = r?.updateInfo.version ?? null;
    const url = latest ? `${RELEASES}/tag/v${latest}` : RELEASES;
    const available = !!r?.isUpdateAvailable;
    setState(available ? { status: 'available', version: latest, installable: true, url } : { status: 'idle' });
    return { current, latest, url, available, installable: true };
  } catch (e) {
    log.done(e);
    throw e;
  }
}

// Resolves when the update is downloaded; the status bar follows the progress.
async function download() {
  if (state.status === 'ready' || state.status === 'downloading') return;
  if (state.status !== 'available' || !state.installable) throw new Error('There is no update to download');
  const before = state;
  setState({ ...state, status: 'downloading', percent: 0 });
  const log = (downloadLog = activity.add({ kind: 'request', text: `Download Git Octa ${state.version}` }));
  try {
    await getUpdater().downloadUpdate();
    log.done();
  } catch (e) {
    log.done(e);
    setState(before);
    throw e;
  }
}

// Quits, installs and starts the new version; rejects if the install fails
// and the app keeps running. On Windows the installer runs silently in the
// folder the app was installed to; the deb and rpm ask for an administrator
// password.
async function install() {
  if (state.status !== 'ready') throw new Error('The update has not been downloaded yet');
  lastError = null;
  getUpdater().quitAndInstall(true, true);
  if (lastError) throw lastError;
}

/**
 * Starts the periodic check in a packaged app.
 * @param {{ onState: (s: typeof state) => void, enabled: () => boolean }} opts
 */
function start({ onState: fn, enabled }) {
  onState = fn;
  if (!app.isPackaged) return;
  const tick = async () => {
    // check() has already put a failure in the status bar.
    if (enabled() && ['idle', 'available', 'error'].includes(state.status)) await check().catch(() => {});
    setTimeout(tick, state.status === 'error' ? RETRY : INTERVAL).unref?.();
  };
  setTimeout(tick, FIRST_CHECK);
}

module.exports = {
  checkForUpdates,
  newer,
  installable,
  check,
  download,
  install,
  start,
  releaseNote,
  takeReleaseNote,
  getState: () => state,
};
