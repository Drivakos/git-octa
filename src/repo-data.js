// @ts-check
import { at } from './api.js';

// A refresh usually finds most of the repository as it was. Unchanged parts
// keep their previous objects, so what is built from them (the graph's layout
// above all) isn't worked out again. A commit never changes under its sha, so
// the same shas in the same order are the same log.
export const sameCommits = (a, b) =>
  a?.length === b.length && a.every((c, i) => c.sha === b[i].sha && !!c.stashIndex === !!b[i].stashIndex);
export function keepUnchanged(prev, next) {
  if (!prev) return next;
  const out = { ...next };
  for (const k of Object.keys(next))
    if (k !== 'log' && k !== 'graphLog' && JSON.stringify(prev[k]) === JSON.stringify(next[k])) out[k] = prev[k];
  return out;
}

// Everything a refresh reads of the repository at `path`: its refs, the log
// (`limit` commits, 0 for all, showing the branches `refView` hides or
// focuses), status, stashes, coding agents' recovery points and the rest.
// Every call goes to `path`, even when the user switches tabs halfway, so
// another repository's answers never come back as this one's.
/** @param {string} path @param {number} limit @param {{ hide: string[], focus: string[] }} refView */
export async function loadRepoData(path, limit, refView) {
  const { git } = at(path);
  const refs = await git('refs');
  // Forget hidden / focused branches that no longer exist.
  const names = new Set([
    ...refs.local.map((b) => `refs/heads/${b.name}`),
    ...refs.remote.map((b) => `refs/remotes/${b.name}`),
  ]);
  const view = { hide: refView.hide.filter((r) => names.has(r)), focus: refView.focus.filter((r) => names.has(r)) };
  const [log, status, stashes, submodules, worktrees, lfs, signing, gitflow, sparse, recovery] = await Promise.all([
    git('log', limit, view),
    git('status'),
    git('stashes'),
    git('submodules').catch(() => []),
    git('worktrees').catch(() => []),
    git('lfsInfo').catch(() => null),
    git('signingConfig').catch(() => null),
    git('gitflowConfig').catch(() => null),
    git('sparseInfo').catch(() => null),
    git('recoveryPoints').catch(() => []),
  ]);
  // A branch checked out in another worktree carries that worktree's path.
  for (const b of refs.local) {
    const w = !b.current && worktrees.find((x) => x.branch === b.name);
    if (w) b.worktree = w.path;
  }
  return { refs, log, status, stashes, submodules, worktrees, lfs, signing, gitflow, sparse, recovery };
}
