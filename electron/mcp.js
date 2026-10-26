// @ts-check
// `git-octa mcp`: a Model Context Protocol server, so coding agents (Claude
// Code, Codex, …) read repositories through Git Octa's git layer instead of
// running git and parsing its output. The terminal command starts it with the
// app's own binary in node mode (ELECTRON_RUN_AS_NODE, see cli.js), so it
// needs no window and works while the app is closed.
//
// It speaks JSON-RPC over stdin / stdout, one message per line (the MCP stdio
// transport); anything else it prints goes to stderr. Agents only reach
// repositories the user allowed in Preferences > Coding Agents, and their
// linked worktrees: reading needs settings.repos[path].agents, the write
// tools (stage, commit, branch, stash, worktree) agentsWrite too. Nothing
// here discards changes, rewrites or deletes history, or talks to a remote.
// The commands it runs aren't in the app's Activity Log, which lives in the
// app's process.

// git's children (hooks, editors, credential helpers) must not inherit node mode.
delete process.env.ELECTRON_RUN_AS_NODE;

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const git = require('./git');
const engine = require('./engine');
const settings = require('./settings');
const { parseDiff, linesPatch } = require('./git/patch');
const { productName, version } = require('../package.json');

// Newest first; an initialize asking for another version gets the first.
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
// Characters in one tool result. Longer ones are cut, saying so.
const MAX_TEXT = 100_000;

const INSTRUCTIONS =
  'Git repositories through Git Octa. Every tool takes `repo`, a path to the repository or any folder in it (default: the folder the agent runs in). Commits can be a sha, a branch, a tag or an expression such as HEAD~2. Git Octa only lets agents read repositories the user allowed in Preferences ▸ Coding Agents, and only change those the user also allowed changes in. No tool discards changes, rewrites or deletes history, or pushes.';

/**
 * Where the app keeps its settings: GITOCTA_USER_DATA (as in main.js), else
 * Electron's default userData folder for this app.
 * @param {NodeJS.ProcessEnv} [env] @param {NodeJS.Platform} [platform] @param {string} [home]
 */
function userData(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.GITOCTA_USER_DATA) return env.GITOCTA_USER_DATA;
  const base =
    platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support')
      : platform === 'win32'
        ? env.APPDATA || path.join(home, 'AppData', 'Roaming')
        : env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(base, productName);
}

/** @type {{ src: string, mimeType: string, sizes: string[], theme: string }[] | undefined} */
let iconList;
/**
 * The app icon for clients that show one, inline so it needs no network: the
 * dark tile for light backgrounds, the light tile for dark ones. A missing file
 * leaves it out rather than failing initialize.
 */
function icons() {
  if (iconList) return iconList;
  try {
    iconList = [
      ['icon-64.png', 'light'],
      ['icon-light-64.png', 'dark'],
    ].map(([file, theme]) => ({
      src: `data:image/png;base64,${fs.readFileSync(path.join(__dirname, '..', 'assets', file)).toString('base64')}`,
      mimeType: 'image/png',
      sizes: ['64x64'],
      theme,
    }));
  } catch {
    iconList = [];
  }
  return iconList;
}

/** An error the client gets as a JSON-RPC error, not as a failed tool call. */
class RpcError extends Error {
  /** @param {number} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * The repository `dir` is in, if the user lets agents read it (or, with
 * `write`, change it), and its preferences. Settings are read again on every
 * call: the user may have allowed it since.
 * @param {unknown} dir @param {boolean} write
 * @returns {Promise<{ repo: string, prefs: Record<string, any> }>}
 */
async function access(dir, write) {
  const top = await git.toplevel(path.resolve(typeof dir === 'string' && dir ? dir : process.cwd()));
  settings.reload();
  const { repos, profiles } = settings.get();
  let allowed = repos[top]?.agents ? top : null;
  if (!allowed) {
    // A linked worktree counts as its main repository.
    const main = (await git.ops.worktrees(top).catch(() => []))[0]?.path;
    if (main && repos[main]?.agents) allowed = main;
  }
  const where = 'open the repository in Git Octa and turn on Preferences ▸ Coding Agents ▸';
  if (!allowed)
    throw new Error(
      `Git Octa doesn't let coding agents read ${top}. To allow it, ${where} Let coding agents read this repository.`,
    );
  if (write && !repos[allowed].agentsWrite)
    throw new Error(
      `Git Octa lets coding agents read ${top} but not change it. To allow changes, ${where} Let coding agents change this repository.`,
    );
  const prefs = { ...repos[allowed], ...repos[top] };
  git.setEncoding(top, prefs.encoding);
  // Commits get the author the app would use.
  if (write) git.setIdentity(engine.identity(profiles));
  return { repo: top, prefs };
}

/**
 * The folder an agent's new worktree goes in, with symbolic links resolved: a
 * folder that doesn't exist yet, inside one of `roots` (not in a .git folder)
 * or next to it with the root's name and `-`, `_` or `.` in front
 * (`../app-feature`). Anywhere else, committed files could be checked out
 * into a folder that something runs, such as ~/.config/git (a git config) or
 * ~/bin. A root that is the home folder, or holds it, only allows the folders
 * next to it.
 * @param {string[]} roots the repository and its main worktree
 * @param {string} dir an absolute path
 * @param {string} [home]
 */
async function worktreeFolder(roots, dir, home = os.homedir()) {
  // The nearest folder on disk, links resolved, then the part still to make.
  let base = dir;
  const rest = [];
  for (;;) {
    try {
      base = await fs.promises.realpath(base);
      break;
    } catch (e) {
      if (e.code !== 'ENOENT' || path.dirname(base) === base) throw e;
      rest.unshift(path.basename(base));
      base = path.dirname(base);
    }
  }
  if (!rest.length) throw new Error(`${dir} already exists. Choose a new folder for the worktree.`);
  const target = path.join(base, ...rest);
  const realHome = await fs.promises.realpath(home).catch(() => home);
  for (const root of roots) {
    const real = await fs.promises.realpath(root);
    const inside = path.relative(real, target);
    const toHome = path.relative(real, realHome);
    const holdsHome = !toHome.startsWith('..') && !path.isAbsolute(toHome);
    if (
      !holdsHome &&
      !inside.startsWith('..') &&
      !path.isAbsolute(inside) &&
      !inside.split(path.sep).some((part) => part.toLowerCase() === '.git')
    )
      return target;
    const name = path.basename(real);
    if (path.dirname(target) === path.dirname(real) && ['-', '_', '.'].some((c) => rest[0].startsWith(name + c)))
      return target;
  }
  const name = path.basename(roots[0]);
  throw new Error(
    `Git Octa adds an agent's worktree only inside the repository (not in .git) or next to it, named like ../${name}-feature. ${dir} is neither.`,
  );
}

/** @param {string} repo @param {unknown} revision */
const commitOf = (repo, revision) => git.ops.resolveCommit(repo, typeof revision === 'string' ? revision : 'HEAD');

const day = (/** @type {number} */ time) => new Date(time * 1000).toISOString().slice(0, 10);

/**
 * Full ref names for `log`: the branches given (local, or remote such as
 * origin/main), else the current branch. An empty list (detached HEAD) is
 * the whole graph.
 * @param {string} repo @param {unknown} names
 */
async function branchRefs(repo, names) {
  const refs = await git.ops.refs(repo);
  if (!Array.isArray(names) || !names.length) {
    const current = refs.local.find((b) => b.current);
    return current ? [`refs/heads/${current.name}`] : [];
  }
  return names.map((n) => {
    if (refs.local.some((b) => b.name === n)) return `refs/heads/${n}`;
    if (refs.remote.some((b) => b.name === n)) return `refs/remotes/${n}`;
    throw new Error(`No branch named ${n}`);
  });
}

/**
 * One diff per file, one after another, until they reach MAX_TEXT.
 * @param {{ path: string, orig?: string }[]} list
 * @param {(f: { path: string, orig?: string }) => Promise<string>} diff
 */
async function diffs(list, diff) {
  let out = '';
  for (let i = 0; i < list.length; i++) {
    if (out.length >= MAX_TEXT) {
      out += `\n… ${list.length - i} more files not shown; ask for one with \`file\`.\n`;
      break;
    }
    out += await diff(list[i]);
  }
  return out || 'No changes.';
}

const REPO = {
  type: 'string',
  description: 'The repository, or any folder in it. Default: the folder the agent runs in.',
};
const COMMIT = { type: 'string', description: 'A sha, branch, tag or expression such as HEAD~2.' };
const FILE = { type: 'string', description: 'A path relative to the repository root.' };
const FILES = { type: 'array', items: { type: 'string' }, description: 'Paths relative to the repository root.' };
const ALL = (/** @type {string} */ what) => ({ type: 'boolean', description: `Every ${what} file, instead of files.` });
const LINES = (/** @type {string} */ what) => ({ type: 'array', items: { type: 'integer' }, description: what });

/** The files a stage, unstage or stash call names. @param {Record<string, any>} a */
function filesOf(a) {
  if (!Array.isArray(a.files) || !a.files.length) throw new Error('Name the files, or pass all: true');
  return a.files;
}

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
const LIMIT = (/** @type {number} */ fallback, /** @type {number} */ max) => ({
  type: 'integer',
  minimum: 1,
  maximum: max,
  description: `How many to return. Default ${fallback}.`,
});

/**
 * @typedef {{ name: string, title: string, description: string,
 *   inputSchema: { type: 'object', properties: Record<string, any>, required: string[], additionalProperties: false },
 *   annotations: { readOnlyHint: boolean, destructiveHint?: boolean, openWorldHint: false },
 *   write: boolean,
 *   run: (repo: string, args: Record<string, any>, prefs: Record<string, any>) => Promise<unknown> }} Tool
 */

/**
 * @param {string} name @param {string} title @param {string} description
 * @param {Record<string, any>} properties @param {string[]} required @param {Tool['run']} run
 * @returns {Tool}
 */
const tool = (name, title, description, properties, required, run) => ({
  name,
  title,
  description,
  inputSchema: { type: 'object', properties: { repo: REPO, ...properties }, required, additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
  write: false,
  run,
});

/** A tool that changes the repository, without losing anything. @type {typeof tool} */
const writeTool = (...args) => ({
  ...tool(...args),
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  write: true,
});

/** @type {Tool[]} */
const TOOLS = [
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
    'search_commits',
    'Search commits',
    'Commits on any branch whose message or author contains the text (case-insensitive), or whose sha starts with it, newest first.',
    { query: { type: 'string', description: 'The text to look for.' }, limit: LIMIT(20, 200) },
    ['query'],
    async (repo, a) => {
      const hits = (await git.ops.searchCommits(repo, a.query)).slice(0, a.limit ?? 20);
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
      const sha = await commitOf(repo, 'HEAD');
      const [info, files] = await Promise.all([git.ops.commitInfo(repo, sha), git.ops.commitFiles(repo, sha)]);
      return { ...info, files };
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
      const main = (await git.ops.worktrees(repo))[0]?.path;
      const dir = await worktreeFolder(main ? [repo, main] : [repo], path.resolve(process.cwd(), a.path));
      const start = a.create && a.start ? await commitOf(repo, a.start) : undefined;
      await git.ops.addWorktree(repo, dir, a.branch, !!a.create, start);
      const top = await git.toplevel(dir);
      return (await git.ops.worktrees(repo)).find((w) => w.path === top) ?? { path: top };
    },
  ),
];

const TYPES = { string: 'string', boolean: 'boolean', integer: 'number', array: 'object' };

/** Whether `v` is of schema type `type` (string, boolean, integer). @param {unknown} v @param {string} type */
const isType = (v, type) => typeof v === TYPES[type] && (type !== 'integer' || Number.isInteger(v));

/** Checks arguments against the tool's schema: required, known, of the right type and in range. @param {Tool} t @param {any} args */
function check(t, args) {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) throw new Error('Arguments must be an object');
  const { properties, required } = t.inputSchema;
  for (const k of required) if (args[k] === undefined) throw new Error(`Missing argument: ${k}`);
  for (const [k, v] of Object.entries(args)) {
    const type = properties[k]?.type;
    if (!type) throw new Error(`Unknown argument: ${k}`);
    const items = properties[k].items?.type;
    const ok = type === 'array' ? Array.isArray(v) && v.every((x) => isType(x, items)) : isType(v, type);
    const kind = type === 'array' ? `a list of ${items}s` : type === 'integer' ? 'an integer' : `a ${type}`;
    if (!ok) throw new Error(`${k} must be ${kind}`);
    const { minimum, maximum } = properties[k];
    if (minimum !== undefined && v < minimum) throw new Error(`${k} must be at least ${minimum}`);
    if (maximum !== undefined && v > maximum) throw new Error(`${k} must be at most ${maximum}`);
  }
}

/** @param {unknown} value */
function text(value) {
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}\n… cut at ${MAX_TEXT} of ${s.length} characters` : s;
}

/** @param {any} params */
async function call(params) {
  const t = TOOLS.find((x) => x.name === params?.name);
  if (!t) throw new RpcError(-32602, `Unknown tool: ${params?.name}`);
  const args = params.arguments ?? {};
  try {
    check(t, args);
    const { repo, prefs } = await access(args.repo, t.write);
    return { content: [{ type: 'text', text: text(await t.run(repo, args, prefs)) }] };
  } catch (e) {
    return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true };
  }
}

/**
 * The reply to one message, or null for a notification or a response.
 * @param {any} msg
 */
async function handle(msg) {
  const isObject = msg && typeof msg === 'object' && !Array.isArray(msg);
  const id = isObject ? msg.id : undefined;
  const fail = (/** @type {number} */ code, /** @type {string} */ message) => ({
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message },
  });
  if (!isObject || typeof msg.method !== 'string') {
    // Responses to requests this server never sends are ignored.
    return isObject && ('result' in msg || 'error' in msg) ? null : fail(-32600, 'Invalid request');
  }
  // notifications/initialized, notifications/cancelled: nothing to do.
  if (id === undefined) return null;
  const reply = (/** @type {unknown} */ result) => ({ jsonrpc: '2.0', id, result });
  try {
    switch (msg.method) {
      case 'initialize': {
        const asked = msg.params?.protocolVersion;
        return reply({
          protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'git-octa', title: productName, version, icons: icons() },
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: TOOLS.map(({ run, write, ...t }) => t) }); // eslint-disable-line no-unused-vars
      case 'tools/call':
        return reply(await call(msg.params));
      default:
        return fail(-32601, `Unknown method: ${msg.method}`);
    }
  } catch (e) {
    return fail(e instanceof RpcError ? e.code : -32603, e instanceof Error ? e.message : String(e));
  }
}

/** Serves one client until its input ends. @param {NodeJS.ReadableStream} input @param {NodeJS.WritableStream} output */
function serve(input, output) {
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  lines.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      output.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`,
      );
      return;
    }
    handle(msg).then((out) => out && output.write(`${JSON.stringify(out)}\n`));
  });
}

async function start() {
  try {
    settings.useDir(userData());
    const s = settings.get();
    engine.applyGeneral(s);
    // The bundled git's link to the system config (linkSystemConfig) goes in a
    // folder of this process: the app's copy in userData follows the app's
    // PATH, which can differ from the agent's.
    const own = fs.mkdtempSync(path.join(os.tmpdir(), 'git-octa-mcp-'));
    process.on('exit', () => fs.rmSync(own, { recursive: true, force: true }));
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(0));
    await engine.applyGit(s, own);
    serve(process.stdin, process.stdout);
  } catch (e) {
    process.stderr.write(`${e instanceof Error ? e.stack : e}\n`);
    process.exit(1);
  }
}

module.exports = { start, handle, userData, worktreeFolder, TOOLS };

if (require.main === module) start();
