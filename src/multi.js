// Working with several selected commits (multi-select).

// The selected commits as one change, if they can be shown as one: a
// contiguous run of first parents (oldest^ to newest), or exactly two
// commits (one against the other). `commits` are newest first.
// Returns { from, to } (`from` null: before the first commit) or null.
export function combinedRange(commits) {
  if (commits.length === 2 && commits[0].parents[0] !== commits[1].sha) return { from: commits[1].sha, to: commits[0].sha };
  for (let i = 0; i < commits.length - 1; i++) {
    if (commits[i].parents.length > 1 || commits[i].parents[0] !== commits[i + 1].sha) return null;
  }
  const oldest = commits[commits.length - 1];
  if (oldest.parents.length > 1) return null;
  return { from: oldest.parents[0] ?? null, to: commits[0].sha };
}

// Interactive-rebase steps that squash or drop the `selected` commits.
// `branch` is what a rebase onto the oldest selected commit's parent
// replays (oldest first, from rebaseCommits). Throws a readable error when
// the selection can't be squashed or dropped that way.
export function planRebase(branch, selected, action) {
  const picked = branch.filter((c) => selected.has(c.sha));
  if (picked.length !== selected.size) throw new Error(`Only commits on the current branch can be ${action === 'drop' ? 'dropped' : 'squashed'}.`);
  if (branch.some((c) => c.merge)) throw new Error('There are merge commits between the selection and HEAD; an interactive rebase would flatten them.');
  if (action === 'squash') {
    const first = branch.indexOf(picked[0]);
    if (picked.some((c, i) => branch[first + i] !== c)) throw new Error('Select a contiguous range of commits to squash.');
    if (picked.length < 2) throw new Error('Select at least two commits to squash.');
  }
  return branch.map((c) => ({
    sha: c.sha,
    action: !selected.has(c.sha) ? 'pick' : action === 'drop' ? 'drop' : c === picked[0] ? 'pick' : 'squash',
  }));
}
