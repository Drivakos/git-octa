// What the loaded history allows: which commits can be reworded, rebased or regrouped, and the WIP row's counts. Pure functions of the repository data.
export default function historyRules({ data, status, selection, commitOf, wipFiles }) {
  // Commits whose message can be edited in place: HEAD and its first-parent
  // ancestors back to the first merge (rewording past a merge would flatten
  // it), and not the root unless it is HEAD. Matches ops.rewordCommit.
  const rewordChain = (() => {
    const chain = [];
    const bySha = new Map((data?.log ?? []).map((c) => [c.sha, c]));
    for (let c = bySha.get(status?.oid); c && c.parents.length === 1; c = bySha.get(c.parents[0])) chain.push(c.sha);
    if (status?.oid && bySha.get(status.oid)?.parents.length === 0) chain.push(status.oid);
    return chain;
  })();

  const rewordable = new Set(rewordChain);

  // "Interactive rebase: the N commits after this one": X is on that chain or
  // the commit just below it (the first merge), and N commits sit above it.
  // Past a merge there is no interactive rebase at all.
  const rebaseChildren = (sha) => {
    if (status?.operation) return 0;
    const i = rewordChain.indexOf(sha);
    if (i > 0) return i;
    const last = rewordChain[rewordChain.length - 1];
    return last && commitOf(last).parents[0] === sha ? rewordChain.length : 0;
  };

  // Rebase onto, from a graph selection: several commits
  // selected that are exactly the newest ones on HEAD's chain (before the
  // first merge), including the dragged branch's tip. They move onto the
  // target; `oldParent` is the commit below the oldest of them.
  const rebaseSelection = (fromSha, toSha) => {
    if (selection.type !== 'commits' || selection.shas.length < 2 || status?.operation) return null;
    const chain = rewordChain.filter((sha) => commitOf(sha).parents.length === 1);
    const moved = chain.slice(0, selection.shas.length);
    if (
      !selection.shas.includes(fromSha) ||
      moved.length !== selection.shas.length ||
      !moved.every((sha) => selection.shas.includes(sha))
    )
      return null;
    const oldParent = commitOf(moved[moved.length - 1]).parents[0];
    if (!oldParent || moved.includes(toSha) || toSha === oldParent) return null;
    return { oldParent, moved };
  };

  // Whether rebasing `from` onto `onto` replays at least one commit and no
  // merge commits, as needed before offering an interactive
  // rebase. Judged from the loaded graph; past it, the editor checks.
  const rebasable = (from, onto) => {
    if (status?.operation || !from || !onto) return false;
    const bySha = new Map((data?.log ?? []).map((c) => [c.sha, c]));
    const below = new Set();
    for (const stack = [onto]; stack.length;) {
      const sha = stack.pop();
      if (below.has(sha)) continue;
      below.add(sha);
      stack.push(...(bySha.get(sha)?.parents ?? []));
    }
    let count = 0;
    const seen = new Set();
    for (const stack = [from]; stack.length;) {
      const sha = stack.pop();
      if (below.has(sha) || seen.has(sha)) continue;
      seen.add(sha);
      const c = bySha.get(sha);
      if (!c) return count > 0;
      if (c.parents.length > 1) return false;
      count++;
      stack.push(...c.parents);
    }
    return count > 0;
  };

  // Whether a commit is already part of HEAD (HEAD or an ancestor in the
  // loaded graph): cherry-picking or rebasing onto it does nothing.
  let headSet;
  const onHead = (sha) => {
    if (!headSet) {
      headSet = new Set();
      const bySha = new Map((data?.log ?? []).map((c) => [c.sha, c]));
      for (const stack = status?.oid ? [status.oid] : []; stack.length;) {
        const s = stack.pop();
        if (headSet.has(s)) continue;
        headSet.add(s);
        stack.push(...(bySha.get(s)?.parents ?? []));
      }
    }
    return headSet.has(sha);
  };

  // Commits (newest first) that can be regrouped with AI: one after another
  // on that chain, and not the root. Matches ops.regroupPlan.
  const regroupable = (list) => {
    if (!list.length) return false;
    const at = list.map((c) => rewordChain.indexOf(c.sha));
    return (
      at.every((x, i) => x !== -1 && (i === 0 || x === at[i - 1] + 1)) && list[list.length - 1].parents.length === 1
    );
  };

  const wipCounts = (() => {
    if (!status || (!wipFiles.length && !status.operation)) return null;
    const seen = new Map();
    for (const f of wipFiles) if (!seen.has(f.path) || f.status === 'U') seen.set(f.path, f.status);
    const c = { modified: 0, added: 0, deleted: 0, conflicted: 0, conflict: null };
    if (status.operation && status.conflicted.length) {
      const verb = {
        merge: ['merge', 'into'],
        rebase: ['rebase', 'onto'],
        'cherry-pick': ['cherry-pick', 'onto'],
        revert: ['revert', 'on'],
      }[status.operation];
      c.conflict = `A file conflict was found when attempting to ${verb[0]} ${status.operationFrom} ${verb[1]} ${status.operationInto}`;
    }
    for (const s of seen.values()) {
      if (s === 'U') c.conflicted++;
      else if (s === 'A' || s === '?') c.added++;
      else if (s === 'D') c.deleted++;
      else c.modified++;
    }
    return c;
  })();

  return { rewordable, rebaseChildren, rebaseSelection, rebasable, regroupable, onHead, wipCounts };
}
