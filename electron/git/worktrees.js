// Worktrees.
const path = require('node:path');
const ops = require('./ops');
const { git } = require('./run');
const { name, sha } = require('./validate');

module.exports = {
  // Worktrees: the main one first. { path, sha, branch, detached, locked, main }
  async worktrees(repo) {
    const out = await git(repo, ['worktree', 'list', '--porcelain']);
    return out
      .split('\n\n')
      .filter((b) => b.trim())
      .map((block, i) => {
        const w = { main: i === 0, branch: null, detached: false, locked: false };
        for (const line of block.split('\n')) {
          const [key, ...rest] = line.split(' ');
          const val = rest.join(' ');
          if (key === 'worktree') w.path = val;
          else if (key === 'HEAD') w.sha = val;
          else if (key === 'branch') w.branch = val.replace(/^refs\/heads\//, '');
          else if (key === 'detached') w.detached = true;
          else if (key === 'locked') {
            w.locked = true;
            if (val) w.lockReason = val;
          } else if (key === 'prunable') w.prunable = true;
          else if (key === 'bare') w.bare = true;
        }
        return w;
      });
  },

  // A new worktree at `dir` with `branch` checked out; `create` makes the
  // branch first, starting at `start`.
  async addWorktree(repo, dir, branch, create, start) {
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('Choose a folder for the worktree');
    name(branch);
    return create
      ? git(repo, ['worktree', 'add', '-b', branch, '--', dir, ...(start ? [sha(start)] : [])])
      : git(repo, ['worktree', 'add', '--', dir, branch]);
  },

  async removeWorktree(repo, dir, force) {
    const known = (await ops.worktrees(repo)).find((w) => w.path === dir && !w.main);
    if (!known) throw new Error(`Not a linked worktree of this repository: ${dir}`);
    // A locked worktree takes --force twice.
    return git(repo, [
      'worktree',
      'remove',
      ...(force ? ['--force'] : []),
      ...(force && known.locked ? ['--force'] : []),
      '--',
      dir,
    ]);
  },

  // "Lock this worktree" (so prune leaves it alone, say on a removable
  // drive), with an optional reason; and "Unlock this worktree".
  async lockWorktree(repo, dir, reason) {
    const known = (await ops.worktrees(repo)).find((w) => w.path === dir && !w.main);
    if (!known) throw new Error(`Not a linked worktree of this repository: ${dir}`);
    const why = typeof reason === 'string' ? reason.replace(/[\0\r\n]+/g, ' ').trim() : '';
    return git(repo, ['worktree', 'lock', ...(why ? ['--reason', why] : []), '--', dir]);
  },

  async unlockWorktree(repo, dir) {
    const known = (await ops.worktrees(repo)).find((w) => w.path === dir && !w.main);
    if (!known) throw new Error(`Not a linked worktree of this repository: ${dir}`);
    return git(repo, ['worktree', 'unlock', '--', dir]);
  },

  // "Prune worktrees": forget worktrees whose folders are gone.
  pruneWorktrees(repo) {
    return git(repo, ['worktree', 'prune']);
  },
};
