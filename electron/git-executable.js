// @ts-check
// Preferences > Experimental > Git Executable: which git the app runs (the
// bundled one, the one on PATH or one the user picked) and its version.
const path = require('node:path');
const git = require('./git');
const settings = require('./settings');

async function get() {
  const chosen = settings.get().git.executable;
  const b = git.bundledGit();
  const bundled = b && { version: await git.gitVersion(b.bin, b.env) };
  // The bundled choice in a build without one runs the git on PATH.
  const version =
    chosen === git.BUNDLED && bundled
      ? bundled.version
      : await git.gitVersion(chosen === git.BUNDLED ? 'git' : chosen || 'git');
  return {
    path: chosen,
    version,
    minimum: git.GIT_MINIMUM,
    outdated: !!version && !git.versionAtLeast(version, git.GIT_MINIMUM),
    bundled,
    found: await git.findGits(chosen && chosen !== git.BUNDLED ? chosen : undefined),
    ssh: await git.sshVersion(),
  };
}

/** @param {unknown} p */
async function set(p) {
  const value = typeof p === 'string' ? p.trim() : '';
  if (value && value !== git.BUNDLED) {
    if (!path.isAbsolute(value) || value.includes('\0')) throw new Error('Choose the full path to a git executable');
    if (!(await git.gitVersion(value))) throw new Error(`${value} is not a git executable (git --version failed)`);
  }
  settings.update({ git: { executable: value } });
  git.setGitPath(value);
  return get();
}

module.exports = { get, set };
