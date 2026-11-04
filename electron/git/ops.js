// Every operation the renderer can run, filled in by electron/git.js from
// the operation modules. Operations that call one another go through it.
/**
 * @typedef {typeof import('./history') & typeof import('./working') & typeof import('./commits')
 *   & typeof import('./branches') & typeof import('./conflicts') & typeof import('./remotes')
 *   & typeof import('./stash') & typeof import('./submodules') & typeof import('./worktrees')
 *   & typeof import('./lfs') & typeof import('./gitflow') & typeof import('./sparse')
 *   & typeof import('./signing') & typeof import('./recovery') & typeof import('./bisect')} Ops
 */
module.exports = /** @type {Ops} */ ({});
