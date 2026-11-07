// @ts-check
// Tools that only read: status, history, diffs, blame, branches and the like.
const git = require('../../git');
const { commitOf, day, branchRefs, diffs, COMMIT, FILE, LIMIT, tool } = require('../tool');

/** @type {import('../tool').Tool[]} */
module.exports = [
  tool(
    'status',
    'Status',
    'The current branch, its upstream and ahead / behind counts, staged, unstaged, untracked and conflicted files, and any merge, rebase, cherry-pick or revert in progress.',
    {},
    [],
    (repo) => git.ops.status(repo),
  ),
  tool(
    'log',
    'Commit log',
    'Commits, newest first: sha, parents, author, email, time (unix seconds), subject and the first line of the body.',
    {
      limit: LIMIT(50, 1000),
      branches: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Branches whose history to list, local (main) or remote (origin/main). Default: the current branch, or every branch while HEAD is detached.',
      },
      all: { type: 'boolean', description: 'Every branch, tag and stash, as in the commit graph.' },
    },
    [],
    async (repo, a) => git.ops.log(repo, a.limit ?? 50, { focus: a.all ? [] : await branchRefs(repo, a.branches) }),
  ),
  tool(
    'show_commit',
    'Show a commit',
    "A commit's author, committer, full message, signature and the files it changed (against its first parent).",
    { commit: COMMIT },
    ['commit'],
    async (repo, a) => {
      const sha = await commitOf(repo, a.commit);
      const [info, files] = await Promise.all([git.ops.commitInfo(repo, sha), git.ops.commitFiles(repo, sha)]);
      return { ...info, files };
    },
  ),
  tool(
    'commit_diff',
    'Diff of a commit',
    "A commit's changes against its first parent as a unified diff, every file or one.",
    { commit: COMMIT, file: FILE },
    ['commit'],
    async (repo, a) => {
      const sha = await commitOf(repo, a.commit);
      const list = (await git.ops.commitFiles(repo, sha)).filter((f) => !a.file || f.path === a.file);
      return diffs(list, (f) => git.ops.commitFileDiff(repo, sha, f.path, f.orig));
    },
  ),
  tool(
    'diff',
    'Uncommitted changes',
    'The working copy as a unified diff: unstaged changes and new files, or with staged: true what is staged. Every file or one.',
    { file: FILE, staged: { type: 'boolean', description: 'What is staged for the next commit.' } },
    [],
    async (repo, a) => {
      const s = await git.ops.status(repo);
      const list = a.staged
        ? s.staged.map((f) => ({ path: f.path, mode: 'staged' }))
        : [
            ...s.unstaged.map((f) => ({ path: f.path, mode: '' })),
            ...s.untracked.map((f) => ({ path: f.path, mode: 'untracked' })),
          ];
      return diffs(
        list.filter((f) => !a.file || f.path === a.file),
        (f) => git.ops.fileDiff(repo, f.path, /** @type {{ mode: string }} */ (f).mode),
      );
    },
  ),
  tool(
    'compare',
    'Compare two commits',
    'The changes from one commit to another as a unified diff, every file or one. With merge_base: true, from the point where `to` left `from`: what a branch adds, as a pull request shows it.',
    {
      from: COMMIT,
      to: COMMIT,
      file: FILE,
      merge_base: { type: 'boolean', description: 'Start from the merge base of from and to.' },
    },
    ['from', 'to'],
    async (repo, a) => {
      const to = await commitOf(repo, a.to);
      let from = await commitOf(repo, a.from);
      if (a.merge_base) {
        const base = await git.ops.mergeBase(repo, from, to);
        if (!base) throw new Error(`${a.from} and ${a.to} have no common history`);
        from = base;
      }
      const list = (await git.ops.rangeFiles(repo, from, to)).filter((f) => !a.file || f.path === a.file);
      return diffs(list, (f) => git.ops.rangeFileDiff(repo, from, to, f.path, f.orig));
    },
  ),
  tool(
    'blame',
    'Blame',
    'Who last changed each line of a file: short sha, date, author, line number and text. Uncommitted lines have an all-zero sha.',
    {
      file: FILE,
      commit: { ...COMMIT, description: `${COMMIT.description} Default: the working copy.` },
      start: { type: 'integer', minimum: 1, description: 'First line. Default 1.' },
      end: { type: 'integer', minimum: 1, description: 'Last line. Default: the end of the file.' },
    },
    ['file'],
    async (repo, a) => {
      const rev = a.commit ? await commitOf(repo, a.commit) : undefined;
      const { lines, commits } = await git.ops.blame(repo, a.file, rev);
      const first = (a.start ?? 1) - 1;
      if (a.end !== undefined && a.end <= first) throw new Error(`end ${a.end} is before start ${first + 1}`);
      if (a.start !== undefined && first >= lines.length)
        throw new Error(`${a.file} has ${lines.length} lines; start ${a.start} is past the end`);
      return lines
        .slice(first, a.end ?? lines.length)
        .map((l, i) => {
          const c = commits[l.sha];
          return `${l.sha.slice(0, 8)} ${c.time ? day(c.time) : '----------'} ${c.author ?? ''} ${first + i + 1}: ${l.text}`;
        })
        .join('\n');
    },
  ),
  tool(
    'file_history',
    'File history',
    'The commits that changed a file, newest first, following renames: sha, author, time, subject, change status and the path at that commit.',
    { file: FILE, limit: LIMIT(50, 500) },
    ['file'],
    async (repo, a) => (await git.ops.fileHistory(repo, a.file)).slice(0, a.limit ?? 50),
  ),
  tool(
    'line_history',
    'Line history',
    'The commits that changed some lines of a file, newest first, following them through moves and renames: sha, author, time, subject, the path at that commit and the patch of just those lines.',
    {
      file: FILE,
      start: { type: 'integer', minimum: 1, description: 'First line.' },
      end: { type: 'integer', minimum: 1, description: 'Last line. Default: start.' },
      commit: {
        ...COMMIT,
        description: `${COMMIT.description} The lines are numbered as in this commit. Default: the working copy.`,
      },
      limit: LIMIT(20, 200),
    },
    ['file', 'start'],
    async (repo, a) => {
      const end = a.end ?? a.start;
      if (end < a.start) throw new Error(`end ${end} is before start ${a.start}`);
      const rev = a.commit ? await commitOf(repo, a.commit) : undefined;
      return (await git.ops.lineHistory(repo, a.file, a.start, end, rev)).slice(0, a.limit ?? 20);
    },
  ),
  tool(
    'search_commits',
    'Search commits',
    "Commits on any branch, newest first, that match the text (case-insensitive). By message (the default): the message or author contains it, or the sha starts with it. By change: an added or removed line contains it. By path: a changed file's path contains it.",
    {
      query: { type: 'string', description: 'The text to look for.' },
      by: { type: 'string', enum: ['message', 'change', 'path'], description: 'What to search. Default: message.' },
      limit: LIMIT(20, 200),
    },
    ['query'],
    async (repo, a) => {
      const hits = (await git.ops.searchCommits(repo, a.query, {}, a.by ?? 'message')).slice(0, a.limit ?? 20);
      if (!hits.length) return [];
      // Matches carry their row in the graph's order; the log in that order has their details.
      const rows = await git.ops.log(repo, hits[hits.length - 1].index + 1);
      return hits.map((h) => (rows[h.index]?.sha === h.sha ? rows[h.index] : { sha: h.sha }));
    },
  ),
  tool(
    'merge_base',
    'Merge base',
    'The best common ancestor of two commits, or null when they share no history.',
    { a: COMMIT, b: COMMIT },
    ['a', 'b'],
    async (repo, a) => git.ops.mergeBase(repo, await commitOf(repo, a.a), await commitOf(repo, a.b)),
  ),
  tool(
    'branches',
    'Branches and tags',
    'Local branches (with upstream and ahead / behind), remote branches, tags and remotes.',
    {},
    [],
    (repo) => git.ops.refs(repo),
  ),
  tool(
    'worktrees',
    'Worktrees',
    "The repository's worktrees, the main one first: path, sha, branch, and whether it is detached, locked or prunable.",
    {},
    [],
    (repo) => git.ops.worktrees(repo),
  ),
  tool(
    'stashes',
    'Stashes',
    'Saved stashes, newest first: ref (stash@{0}), sha, time, message and the commit each was made on.',
    {},
    [],
    (repo) => git.ops.stashes(repo),
  ),
  tool(
    'conflict',
    'Conflicted file',
    'A file with merge conflicts, merged with diff3 markers: <<<<<<< current, ||||||| base, ======= and >>>>>>> incoming around each conflict.',
    { file: FILE },
    ['file'],
    async (repo, a) => {
      const parts = await git.ops.conflictParts(repo, a.file);
      if (parts.merged != null) return parts.merged;
      return parts.binary ? `${a.file} is a binary file.` : `${a.file} has no conflict.`;
    },
  ),
  tool(
    'recovery_points',
    'Recovery points',
    'What Git Octa saved before a tool discarded or rewrote something, newest first: ref, sha, time, what was about to happen (label), the branch it was on, HEAD then (head) and the commits it removed (removed). Each is a commit whose files are the working copy at that moment, untracked files included, whose first parent is HEAD then, and whose other parents are what was removed: a deleted branch, tag or stash, or the remote commits a force push replaced. Bring files back with git restore --source=<ref> -- <files>. The user can also restore files, or put the branch back, from Recovery Points in the left panel of Git Octa. Points stay until the user deletes them.',
    {},
    [],
    (repo) => git.ops.recoveryPoints(repo),
  ),
];
