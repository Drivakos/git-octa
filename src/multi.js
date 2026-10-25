// Working with several selected commits (multi-select).

// The selected commits as one change, if they can be shown as one: a
// contiguous run of first parents (oldest^ to newest), or exactly two
// commits (one against the other). `commits` are newest first.
// Returns { from, to } (`from` null: before the first commit) or null.
export function combinedRange(commits) {
  if (commits.length === 2 && commits[0].parents[0] !== commits[1].sha)
    return { from: commits[1].sha, to: commits[0].sha };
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
  if (picked.length !== selected.size)
    throw new Error(`Only commits on the current branch can be ${action === 'drop' ? 'dropped' : 'squashed'}.`);
  if (branch.some((c) => c.merge))
    throw new Error(
      'There are merge commits between the selection and HEAD; an interactive rebase would flatten them.',
    );
  if (action === 'squash') {
    const first = branch.indexOf(picked[0]);
    if (picked.some((c, i) => branch[first + i] !== c))
      throw new Error('Select a contiguous range of commits to squash.');
    if (picked.length < 2) throw new Error('Select at least two commits to squash.');
  }
  return branch.map((c) => ({
    sha: c.sha,
    action: !selected.has(c.sha) ? 'pick' : action === 'drop' ? 'drop' : c === picked[0] ? 'pick' : 'squash',
  }));
}

// Move several commits up / down: swap the selected (contiguous) commits with
// the commit just after (up, newer) or before (down, older) them. `branch` is
// what a rebase replays, oldest first, and must include that neighbour.
export function planMove(branch, selected, direction) {
  const idx = branch.map((c, i) => (selected.has(c.sha) ? i : -1)).filter((i) => i >= 0);
  if (idx.length !== selected.size) throw new Error('Only commits on the current branch can be moved.');
  if (branch.some((c) => c.merge))
    throw new Error(
      'There are merge commits between the selection and HEAD; an interactive rebase would flatten them.',
    );
  if (idx.some((v, i) => i > 0 && v !== idx[i - 1] + 1))
    throw new Error('Select a contiguous range of commits to move.');
  const [first, last] = [idx[0], idx[idx.length - 1]];
  const order = [...branch];
  if (direction === 'up') {
    if (last === branch.length - 1) throw new Error('The selection is already the newest on the branch.');
    order.splice(first, 0, ...order.splice(last + 1, 1));
  } else {
    if (first === 0) throw new Error('There is no older commit on the branch to move the selection below.');
    order.splice(last, 0, ...order.splice(first - 1, 1));
  }
  return order.map((c) => ({ sha: c.sha, action: 'pick' }));
}
