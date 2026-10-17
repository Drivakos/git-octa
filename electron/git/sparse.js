// Sparse checkout and hooks.
const fs = require('node:fs/promises');
const path = require('node:path');
const { coneFlag, sparsePaths } = require('./repo');
const { git } = require('./run');

module.exports = {
  // { enabled, cone, paths }: the folders (cone mode) or patterns a sparse
  // checkout includes.
  async sparseInfo(repo) {
    const bool = async (key) => (await git(repo, ['config', '--type=bool', '--get', key], { okCodes: [0, 1] })).trim();
    const enabled = (await bool('core.sparseCheckout')) === 'true';
    if (!enabled) return { enabled, cone: true, paths: [] };
    const cone = (await bool('core.sparseCheckoutCone')) !== 'false';
    const out = await git(repo, ['sparse-checkout', 'list'], { okCodes: [0, 128] }).catch(() => '');
    return { enabled, cone, paths: out.split('\n').filter(Boolean) };
  },

  // Enable or update a sparse checkout. In cone mode no folders leaves only
  // the root files; with `cone` false the entries are patterns.
  sparseSet(repo, list, cone = true) {
    return git(repo, ['sparse-checkout', 'set', coneFlag(cone), '--', ...sparsePaths(list, cone)]);
  },

  sparseReapply(repo) {
    return git(repo, ['sparse-checkout', 'reapply']);
  },

  // Turn sparse checkout off and bring back every file.
  sparseDisable(repo) {
    return git(repo, ['sparse-checkout', 'disable']);
  },

  // Preferences > Git Hooks: core.hooksPath for this repository, the folder
  // git actually uses, and the hooks in it that will run.
  async hooksInfo(repo) {
    const configured = (await git(repo, ['config', '--local', '--get', 'core.hooksPath'], { okCodes: [0, 1] })).trim();
    const dir = path.resolve(repo, (await git(repo, ['rev-parse', '--git-path', 'hooks'])).trim());
    const names = await fs.readdir(dir).catch(() => []);
    const hooks = [];
    for (const n of names.sort()) {
      if (n.endsWith('.sample') || n.startsWith('.')) continue;
      const st = await fs.stat(path.join(dir, n)).catch(() => null);
      if (st?.isFile() && (process.platform === 'win32' || st.mode & 0o111)) hooks.push(n);
    }
    return { configured, dir, hooks };
  },

  setHooksPath(repo, dir) {
    const v = String(dir ?? '').trim();
    if (/[\0\n\r]/.test(v)) throw new Error('Invalid folder');
    if (!v) return git(repo, ['config', '--local', '--unset', 'core.hooksPath'], { okCodes: [0, 5] });
    return git(repo, ['config', '--local', 'core.hooksPath', v]);
  },
};
