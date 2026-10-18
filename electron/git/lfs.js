// Git LFS.
const fs = require('node:fs/promises');
const path = require('node:path');
const ops = require('./ops');
const { git } = require('./run');
const { name, rulesFile } = require('./validate');

module.exports = {
  // --- Git LFS ---
  // Tracking is a `.gitattributes` line (what `git lfs track` writes), so it
  // works without git-lfs; downloading files needs the git-lfs binary.
  async lfsInfo(repo) {
    const version = (await git(repo, ['lfs', 'version']).catch(() => '')).trim();
    const attrs = await rulesFile(repo, '.gitattributes')
      .then((file) => fs.readFile(file, 'utf8'))
      .catch(() => '');
    const patterns = attrs
      .split(/\r?\n/)
      .filter((l) => /(^|\s)filter=lfs(\s|$)/.test(l))
      .map((l) => l.trim().split(/\s+/)[0]);
    // Initialized here: `git lfs install` put its hooks in this repository.
    const hooks = path.resolve(
      repo,
      (await git(repo, ['rev-parse', '--git-path', 'hooks']).catch(() => '')).trim() || '.git/hooks',
    );
    const prePush = await fs.readFile(path.join(hooks, 'pre-push'), 'utf8').catch(() => '');
    return { installed: Boolean(version), version, patterns, initialized: /git[ -]lfs/.test(prePush) };
  },

  // Preferences > LFS > Initialize LFS on This Repo.
  async lfsInit(repo) {
    if (!(await ops.lfsInfo(repo)).installed)
      throw new Error('git-lfs is not installed. Install it from https://git-lfs.com first.');
    return git(repo, ['lfs', 'install', '--local']);
  },

  async lfsTrack(repo, pattern) {
    if (typeof pattern !== 'string' || !pattern.trim() || /[\s\0]/.test(pattern))
      throw new Error(`Invalid LFS pattern: ${pattern}`);
    const file = await rulesFile(repo, '.gitattributes');
    const current = await fs.readFile(file, 'utf8').catch(() => '');
    if ((await ops.lfsInfo(repo)).patterns.includes(pattern)) return;
    const line = `${pattern} filter=lfs diff=lfs merge=lfs -text`;
    await fs.writeFile(file, `${current}${current && !current.endsWith('\n') ? '\n' : ''}${line}\n`);
  },

  async lfsUntrack(repo, pattern) {
    const file = await rulesFile(repo, '.gitattributes');
    const current = await fs.readFile(file, 'utf8').catch(() => '');
    const kept = current
      .split('\n')
      .filter((l) => !(l.trim().split(/\s+/)[0] === pattern && /(^|\s)filter=lfs(\s|$)/.test(l)));
    await fs.writeFile(file, kept.join('\n'));
  },

  // Download the LFS files for the current checkout.
  async lfsPull(repo) {
    if (!(await ops.lfsInfo(repo)).installed) {
      throw new Error(
        'git-lfs is not installed, so LFS files stay as small pointer files. Install git-lfs (https://git-lfs.com), run "git lfs install" once, then pull again.',
      );
    }
    return git(repo, ['lfs', 'pull']);
  },

  // The LFS section's commands: 'fetch' (download, no checkout),
  // 'checkout' (fill in downloaded files), 'push' (every LFS file to the
  // default remote) and 'prune' (delete old local copies).
  async lfsCommand(repo, command) {
    if (!['fetch', 'checkout', 'push', 'prune'].includes(command)) throw new Error(`Unknown LFS command: ${command}`);
    if (!(await ops.lfsInfo(repo)).installed)
      throw new Error('git-lfs is not installed. Install it from https://git-lfs.com first.');
    if (command !== 'push') return git(repo, ['lfs', command]);
    const remotes = (await ops.remotes(repo)).map((r) => r.name);
    const remote = remotes.includes('origin') ? 'origin' : remotes[0];
    if (!remote) throw new Error('This repository has no remotes. Add one from the sidebar first.');
    return git(repo, ['lfs', 'push', '--all', name(remote)]);
  },
};
