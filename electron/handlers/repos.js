// @ts-check
// Opening, creating, cloning and closing repositories, the recent list, and
// per-repository settings.
const { dialog } = require('electron');
const path = require('node:path');
const git = require('../git');
const hosting = require('../hosting');
const openRepos = require('../open-repos');
const openRequests = require('../open-requests');
const { existing } = require('../paths');
const recent = require('../recent');
const settings = require('../settings');
const window = require('../window');
const { handle } = require('./channel');

function register() {
  handle('repo:pickDir', async (title) => {
    const r = await dialog.showOpenDialog(window.dialogParent(), {
      title,
      properties: ['openDirectory', 'createDirectory'],
    });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('repo:open', (dir) => openRepos.add(dir));
  // Folders opened before (or open now) are known; the page asks before
  // opening any other folder a link names.
  handle('app:takeOpens', () =>
    openRequests.take(new Set([...openRepos.list(), ...recent.paths(), ...settings.get().favorites])),
  );
  // The Init form. With `hosted`, the repository is created on that host
  // (GitHub, Bitbucket Cloud or Data Center) first, then (with `hosted.clone`)
  // cloned here, given its first commit and pushed.
  handle('repo:create', async (opts = {}) => {
    const name = String(opts.name ?? '').trim();
    if (!name || /[\\/\0]/.test(name) || name === '.' || name === '..')
      throw new Error('Enter a name for the repository');
    if (typeof opts.parent !== 'string' || !path.isAbsolute(opts.parent))
      throw new Error('Choose where to create the repository');
    const dir = path.join(opts.parent, name);
    const branch = String(opts.branch ?? '').trim() || undefined;
    const texts =
      opts.gitignore || opts.license
        ? await hosting.templateTexts({ gitignore: opts.gitignore, license: opts.license })
        : {};
    const hosted = opts.hosted;
    if (hosted) {
      const created = await hosting.createRepo(hosted.provider, {
        owner: hosted.owner,
        project: hosted.project,
        name,
        description: hosted.description,
        private: hosted.private,
      });
      if (!hosted.clone) return { created };
      if (!created.cloneUrl)
        return { created, warning: `Created ${created.slug}, but the server gave no HTTPS address to clone it from.` };
      await git.clone(created.cloneUrl, dir);
      let { warning } = await git.createRepo(dir, { branch, ...texts });
      if (!warning)
        await git.ops.push(dir).catch((e) => {
          warning = `Created ${created.slug}, but pushing the first commit failed: ${e.message}`;
        });
      return { ...(await openRepos.add(dir)), created, warning };
    }
    const { warning } = await git.createRepo(dir, { branch, ...texts });
    return { ...(await openRepos.add(dir)), warning };
  });
  handle('init:templates', () => hosting.initTemplates());
  handle('init:accounts', (provider) => hosting.accounts(provider));
  handle('init:projects', (provider, owner) => hosting.projects(provider, owner));
  handle('repo:clone', async (url, dest, opts) => {
    await git.clone(url, dest, {
      depth: opts?.depth,
      since: opts?.since,
      branch: opts?.branch,
      flags: opts?.flags,
      submodules: !!opts?.submodules,
      sparse: Array.isArray(opts?.sparse) ? opts.sparse : undefined,
      sparseCone: opts?.sparseCone !== false,
      blobless: !!opts?.blobless,
    });
    return openRepos.add(dest);
  });
  handle('repo:close', (repo) => openRepos.remove(repo));
  handle('recent:list', () => existing(recent.paths()));
  handle('recent:remove', (p) => recent.remove(p));
  handle('settings:repo', (repo) => settings.get().repos[repo] ?? {});
  handle('settings:setRepo', (repo, value) => {
    openRepos.requireOpen(repo);
    settings.update({ repos: { [repo]: value } });
    return settings.get().repos[repo];
  });
}

module.exports = { register };
