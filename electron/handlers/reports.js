// @ts-check
// Error reports (Preferences > Privacy, Help > Report a Problem), errors in
// the page, and the Activity Log.
const { app, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const activity = require('../activity');
const git = require('../git');
const openRepos = require('../open-repos');
const recent = require('../recent');
const reporting = require('../reporting');
const settings = require('../settings');
const window = require('../window');
const { handle, listen } = require('./channel');

/** @type {Map<string, string | null>} */
const gitVersions = new Map();

// What a report says about git and the settings that change how it runs.
async function details() {
  const s = settings.get();
  const chosen = s.git.executable;
  const b = git.bundledGit();
  const which = chosen === git.BUNDLED ? (b ? 'bundled' : 'system') : chosen ? 'custom' : 'system';
  if (!gitVersions.has(chosen))
    gitVersions.set(
      chosen,
      await (
        which === 'bundled' && b
          ? git.gitVersion(b.bin, b.env)
          : git.gitVersion(chosen === git.BUNDLED || !chosen ? 'git' : chosen)
      ).catch(() => null),
    );
  const version = gitVersions.get(chosen);
  // Only a helper's name: a helper can be a shell snippet with secrets in it.
  const helpers = (await git.credentialHelpers().catch(() => [])).map((/** @type {string} */ h) =>
    h.startsWith('!') ? 'shell command' : path.basename(h.split(/\s+/)[0]).replace(/^git-credential-/, ''),
  );
  return {
    git: `${which === 'bundled' ? 'The git bundled with Git Octa' : which === 'custom' ? 'A git you chose' : 'The git on your PATH'}${version ? `, version ${version}` : ''}`,
    gitContext: { executable: which, version },
    settings: {
      autoPrune: s.general.autoPrune,
      updateSubmodules: s.general.updateSubmodules,
      sshAgent: s.ssh.useAgent,
      sshKeyChosen: !!s.ssh.privateKey,
      credentialHelpers: helpers,
    },
  };
}

function register() {
  reporting.configure({
    version: app.getVersion(),
    osVersion: process.getSystemVersion(),
    home: os.homedir(),
    appPath: app.getAppPath(),
    logDir: app.getPath('logs'),
    settings: () => settings.get().reporting,
    repos: () => [...openRepos.list(), ...recent.paths(), ...settings.get().favorites],
    notify: () => window.emit('report:pending'),
    details,
  });
  handle('report:preview', (id) => reporting.preview(typeof id === 'string' ? id : reporting.startManual()));
  /** @param {unknown} keys */
  const reportKeys = (keys) => (Array.isArray(keys) ? keys.filter((k) => typeof k === 'string') : undefined);
  /** @param {any} extra */
  const reportExtra = (extra) => ({ comment: String(extra?.comment ?? ''), email: String(extra?.email ?? '') });
  handle('report:event', (id, keys, extra) => reporting.event(String(id), reportKeys(keys), reportExtra(extra)));
  handle('report:send', (id, keys, extra) => reporting.send(String(id), reportKeys(keys), reportExtra(extra)));
  handle('report:pending', () => reporting.takePending());
  handle('report:openLogs', async () => {
    const dir = app.getPath('logs');
    await fs.promises.mkdir(dir, { recursive: true });
    const failed = await shell.openPath(dir);
    if (failed) throw new Error(failed);
  });
  // Errors in the page: its own bugs (main.jsx and ErrorBoundary send them).
  listen('report:capture', (_e, error) => {
    if (!error || typeof error !== 'object') return;
    reporting.report({
      kind: 'window',
      message: String(error.message ?? '').slice(0, 4000),
      stack: String(error.stack ?? '').slice(0, 8000),
    });
  });
  // Status bar > Activity Log. Changes come in bursts (a refresh runs several
  // commands), so the open log hears about them at most every 300 ms.
  handle('activity:list', () => activity.list());
  /** @type {NodeJS.Timeout | null} */
  let activityTimer = null;
  activity.onChange(() => {
    activityTimer ??= setTimeout(() => {
      activityTimer = null;
      window.emit('activity:changed');
    }, 300);
  });
}

module.exports = { register };
