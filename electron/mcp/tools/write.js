// @ts-check
// Tools that change the repository without losing anything (agentsWrite):
// staging, committing, branches, stashes, worktrees and recovery points.
const path = require('node:path');
const git = require('../../git');
const { parseDiff, linesPatch } = require('../../git/patch');
const { worktreeFolder } = require('../access');
const { commitOf, headCommit, COMMIT, FILE, FILES, ALL, LINES, filesOf, writeTool } = require('../tool');

/**
 * Stages (or, with `unstage`, unstages) some changed lines of a file. Lines
 * go by number, as in the hunks of the file's diff: added lines by their
 * number on the new side, removed lines by their number on the old side.
 * Every line asked for must be a changed line, so a miscount fails instead of
 * staging the wrong lines.
 * @param {string} repo @param {string} name @param {number[]} added @param {number[]} removed @param {boolean} unstage
 */
async function stageLines(repo, name, added, removed, unstage) {
  if (!added.length && !removed.length) throw new Error('Name the lines with added and / or removed');
  const side = unstage ? 'staged' : 'unstaged';
  const [file] = parseDiff(await git.ops.fileDiff(repo, name, unstage ? 'staged' : ''));
  if (!file?.hunks.length) {
    const untracked = !unstage && (await git.ops.status(repo)).untracked.some((f) => f.path === name);
    throw new Error(untracked ? `${name} is a new file: stage it whole with stage` : `${name} has no ${side} changes`);
  }
  if (file.binary) throw new Error(`${name} is a binary file`);
  const want = new Set([...added.map((n) => `+${n}`), ...removed.map((n) => `-${n}`)]);
  const found = new Set();
  const head = `${file.header.join('\n')}\n`;
  let body = '';
  for (const hunk of file.hunks) {
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;
    const picked = new Set();
    hunk.lines.forEach((/** @type {string} */ line, /** @type {number} */ i) => {
      const key = line[0] === '+' ? `+${newLine}` : line[0] === '-' ? `-${oldLine}` : null;
      if (key && want.has(key)) {
        picked.add(i);
        found.add(key);
      }
      if (line[0] !== '+' && line[0] !== '\\') oldLine++;
      if (line[0] !== '-' && line[0] !== '\\') newLine++;
    });
    if (picked.size) body += linesPatch(file, hunk, picked, unstage).slice(head.length);
  }
  const missing = [...want].filter((k) => !found.has(k));
  if (missing.length)
    throw new Error(
      `Not changed lines in the ${side} diff of ${name}: ${missing.join(', ')} (+ added, - removed). Nothing was ${unstage ? 'unstaged' : 'staged'}.`,
    );
  await git.ops.applyPatch(repo, head + body, { cached: true, reverse: unstage });
}

/** @type {import('../tool').Tool[]} */
module.exports = [
  writeTool(
    'stage',
    'Stage files',
    'Stages whole files for the next commit, new and deleted ones too, or everything with all: true. Returns the status after.',
    { files: FILES, all: ALL('changed') },
    [],
    async (repo, a) => {
      if (a.all) await git.ops.stageAll(repo);
      else await git.ops.stage(repo, filesOf(a));
      return git.ops.status(repo);
    },
  ),
  writeTool(
    'unstage',
    'Unstage files',
    'Takes whole files out of what is staged, keeping their changes in the working copy, or everything with all: true. Returns the status after.',
    { files: FILES, all: ALL('staged') },
    [],
    async (repo, a) => {
      if (a.all) await git.ops.unstageAll(repo);
      else await git.ops.unstage(repo, filesOf(a));
      return git.ops.status(repo);
    },
  ),
  writeTool(
    'stage_lines',
    'Stage lines',
    'Stages only some changed lines of a file, as git add -p would. Name the lines as the hunks of the `diff` tool number them: `added` for + lines (their number in the working copy), `removed` for - lines (their number in the staged version). With unstage: true it takes lines back out of what is staged, numbered as in `diff` with staged: true (`added` in the staged version, `removed` in the last commit). Every line named must be a changed line, or nothing is staged. Returns the file’s staged diff after.',
    {
      file: FILE,
      added: LINES('Line numbers of added (+) lines.'),
      removed: LINES('Line numbers of removed (-) lines.'),
      unstage: { type: 'boolean', description: 'Take the lines out of what is staged instead.' },
    },
    ['file'],
    async (repo, a) => {
      await stageLines(repo, a.file, a.added ?? [], a.removed ?? [], !!a.unstage);
      return (await git.ops.fileDiff(repo, a.file, 'staged')) || `Nothing of ${a.file} is staged.`;
    },
  ),
  writeTool(
    'commit',
    'Commit',
    'Commits what is staged with this message (the first line is the summary). Git hooks run unless the user set this repository to skip them, and signing follows the git config. Returns the new commit.',
    { message: { type: 'string', description: 'The commit message.' } },
    ['message'],
    async (repo, a, prefs) => {
      await git.ops.commit(repo, a.message, false, !!prefs.skipHooks);
      return headCommit(repo);
    },
  ),
  writeTool(
    'create_branch',
    'Create a branch',
    'Creates a branch at a commit (default: HEAD), and with checkout: true switches to it, carrying local changes over.',
    {
      name: { type: 'string', description: 'The new branch name.' },
      start: { ...COMMIT, description: `Where it starts. ${COMMIT.description} Default: HEAD.` },
      checkout: { type: 'boolean', description: 'Switch to the new branch.' },
    },
    ['name'],
    async (repo, a) => {
      const start = a.start ? await commitOf(repo, a.start) : undefined;
      await git.ops.createBranch(repo, a.name, start, !!a.checkout);
      return { branch: a.name, sha: await commitOf(repo, a.name), checkedOut: !!a.checkout };
    },
  ),
  writeTool(
    'checkout',
    'Switch branch',
    'Switches to a local branch, or to a remote one by its name without the remote (a local branch tracking it is made). Local changes are carried over; git refuses when they would be overwritten. Returns the status after.',
    { branch: { type: 'string', description: 'The branch name.' } },
    ['branch'],
    async (repo, a) => {
      await git.ops.checkout(repo, a.branch);
      return git.ops.status(repo);
    },
  ),
  writeTool(
    'stash',
    'Stash changes',
    'Saves uncommitted changes, untracked files included, as a stash and clears them from the working copy: every file, or only files. Returns the new stash.',
    { message: { type: 'string', description: 'What the stash holds.' }, files: FILES },
    [],
    async (repo, a) => {
      const before = (await git.ops.stashes(repo))[0]?.sha;
      if (a.files) await git.ops.stashFiles(repo, filesOf(a), a.message);
      else await git.ops.stashPush(repo, a.message);
      const newest = (await git.ops.stashes(repo))[0];
      return newest && newest.sha !== before ? newest : 'Nothing to stash.';
    },
  ),
  writeTool(
    'stash_apply',
    'Apply a stash',
    'Brings a stash back into the working copy and keeps it in the list, or with pop: true removes it from the list once it applies cleanly. Returns the status after.',
    {
      stash: { type: 'string', description: 'The stash, as stash@{n}. Default: stash@{0}, the newest.' },
      pop: { type: 'boolean', description: 'Remove the stash from the list once applied.' },
    },
    [],
    async (repo, a) => {
      const ref = a.stash ?? 'stash@{0}';
      await (a.pop ? git.ops.stashPop(repo, ref) : git.ops.stashApply(repo, ref));
      return git.ops.status(repo);
    },
  ),
  writeTool(
    'add_worktree',
    'Add a worktree',
    'Checks a branch out in a new folder, a linked worktree of this repository, so work there leaves this working copy alone. With create: true the branch is made first, at start (default: HEAD). Returns the new worktree.',
    {
      path: {
        type: 'string',
        description:
          'The new folder: absolute, or relative to the folder the agent runs in. It must not exist yet, and must be inside the repository (not in .git) or next to it with the repository’s name and a dash in front, such as ../myrepo-feature.',
      },
      branch: { type: 'string', description: 'The branch to check out there.' },
      create: { type: 'boolean', description: 'Create the branch.' },
      start: { ...COMMIT, description: `Where a new branch starts. ${COMMIT.description} Default: HEAD.` },
    },
    ['path', 'branch'],
    async (repo, a) => {
      // A bare main repository is a git folder, not a working tree.
      const [first] = await git.ops.worktrees(repo);
      const main = first && !first.bare ? first.path : null;
      const dir = await worktreeFolder(
        main ? [repo, main] : [repo],
        path.resolve(process.cwd(), a.path),
        undefined,
        await git.gitDirs(repo),
      );
      const start = a.create && a.start ? await commitOf(repo, a.start) : undefined;
      await git.ops.addWorktree(repo, dir, a.branch, !!a.create, start);
      const top = await git.toplevel(dir);
      return (await git.ops.worktrees(repo)).find((w) => w.path === top) ?? { path: top };
    },
  ),
  writeTool(
    'save_recovery_point',
    'Save a recovery point',
    'Keeps a recovery point now, before risky work: the working copy, untracked files included (not ignored ones), and the current commit, without changing anything. The user can go back to it from Recovery Points in Git Octa, and recovery_points lists it. Returns its ref and sha.',
    {
      before: {
        type: 'string',
        description:
          'What you are about to do, such as "refactoring the parser". Shown as "Before refactoring the parser".',
      },
    },
    ['before'],
    async (repo, a) => {
      const label = a.before.trim();
      if (!label || label.length > 200 || /\p{Cc}/u.test(label))
        throw new Error('before must be one line of up to 200 characters');
      return git.ops.recoveryPoint(repo, label);
    },
  ),
];
