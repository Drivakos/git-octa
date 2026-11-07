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
// tools (stage, commit, branch, stash, worktree) agentsWrite too, the remote
// tools (fetch, pull, push) agentsRemote as well, and the tools that discard
// or rewrite agentsRewrite, each saving a recovery point first (recovery.js).
// While settings.agents.askFirst is on (the default), those first ask the
// user in the running app (agent-approval.js), and refuse when it's closed.
// The commands it runs aren't in the app's Activity Log, which lives in the
// app's process. `git-octa --json <tool>` runs one tool the same way (cli).

// git's children (hooks, editors, credential helpers) must not inherit node mode.
delete process.env.ELECTRON_RUN_AS_NODE;

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const git = require('./git');
const engine = require('./engine');
const settings = require('./settings');
const approval = require('./agent-approval');
const { parseDiff, linesPatch } = require('./git/patch');
const { productName, version } = require('../package.json');

// Newest first; an initialize asking for another version gets the first.
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
// Characters in one tool result. Longer ones are cut, saying so.
const MAX_TEXT = 100_000;

const INSTRUCTIONS =
  'Git repositories through Git Octa. Every tool takes `repo`, a path to the repository or any folder in it (default: the folder the agent runs in). Commits can be a sha, a branch, a tag or an expression such as HEAD~2. Git Octa only lets agents read repositories the user allowed in Preferences ▸ Coding Agents, change those the user also allowed changes in, and fetch, pull and push, or discard and rewrite history, only where the user allowed that too. Agents can use Git Octa to keep recovery points: save_recovery_point keeps the working copy, untracked files included, and the current commit before risky work, and before a tool discards or rewrites anything Git Octa saves one on its own. recovery_points lists them; they stay until the user deletes them. Unless the user turned it off, Git Octa also asks the user in its window before a tool discards or rewrites anything, and refuses while Git Octa is closed. Remote tools use the credentials git finds on its own (a credential helper, an SSH agent) and never ask for a password.';

// What each kind of tool needs on top of reading: the setting, what it lets
// agents do, and its label in Preferences ▸ Coding Agents.
const LEVELS = {
  write: { key: 'agentsWrite', what: 'change', label: 'Let coding agents change this repository' },
  remote: { key: 'agentsRemote', what: 'fetch, pull or push in', label: 'Let coding agents use remotes' },
  rewrite: {
    key: 'agentsRewrite',
    what: 'discard changes or rewrite history in',
    label: 'Let coding agents discard and rewrite',
  },
};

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
 * The repository `dir` is in, if the user lets agents read it and do what
 * `needs` names (keys of LEVELS), and its preferences. Settings are read
 * again on every call: the user may have allowed it since.
 * @param {unknown} dir @param {(keyof LEVELS)[]} needs
 * @returns {Promise<{ repo: string, prefs: Record<string, any> }>}
 */
async function access(dir, needs) {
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
  for (const need of needs) {
    const { key, what, label } = LEVELS[need];
    if (repos[allowed][key]) continue;
    throw new Error(
      need === 'write'
        ? `Git Octa lets coding agents read ${top} but not change it. To allow changes, ${where} ${label}.`
        : `Git Octa doesn't let coding agents ${what} ${top}. To allow it, ${where} ${label}.`,
    );
  }
  const prefs = { ...repos[allowed], ...repos[top] };
  git.setEncoding(top, prefs.encoding);
  // Commits get the author the app would use.
  if (needs.length) git.setIdentity(engine.identity(profiles));
  return { repo: top, prefs };
}

/**
 * The folder an agent's new worktree goes in, with symbolic links resolved: a
 * folder that doesn't exist yet, inside one of `roots` (not in a .git folder)
 * or next to it with the root's name and `-`, `_` or `.` in front
 * (`../app-feature`). Anywhere else, committed files could be checked out
 * into a folder that something runs, such as ~/.config/git (a git config) or
 * ~/bin. A root that is the home folder, or holds it, only allows the folders
 * next to it. Never inside `gitDirs`, whatever their folders are called: a
 * bare main repository's hooks/ would run the files checked out there.
 * @param {string[]} roots the repository and its main worktree
 * @param {string} dir an absolute path
 * @param {string} [home]
 * @param {string[]} [gitDirs] the repository's git folders
 */
async function worktreeFolder(roots, dir, home = os.homedir(), gitDirs = []) {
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
  for (const g of gitDirs) {
    const inGit = path.relative(await fs.promises.realpath(g).catch(() => g), target);
    if (inGit !== '..' && !inGit.startsWith(`..${path.sep}`) && !path.isAbsolute(inGit))
      throw new Error(`Git Octa doesn't add a worktree inside the repository's git folder: ${dir}`);
  }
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

/** HEAD with its author, message and files. @param {string} repo */
async function headCommit(repo) {
  const sha = await commitOf(repo, 'HEAD');
  const [info, files] = await Promise.all([git.ops.commitInfo(repo, sha), git.ops.commitFiles(repo, sha)]);
  return { ...info, files };
}

// The client's name from initialize, for the question the app asks.
let agentName = 'A coding agent';

const TURN_OFF =
  'The user can turn this off in Git Octa ▸ Preferences ▸ Coding Agents ▸ Ask before agents discard or rewrite.';

/**
 * Asks the user in the app before `label` happens, while the setting is on.
 * Throws when the answer isn't yes, so nothing has changed.
 * @param {string} repo @param {string} label
 */
async function approve(repo, label) {
  if (settings.get().agents?.askFirst === false) return;
  const answer = await approval.request(userData(), { agent: agentName, repo, action: label });
  if (answer === 'allowed') return;
  throw new Error(
    {
      denied: `The user didn't allow ${label} in Git Octa, so nothing changed.`,
      closed: `Git Octa asks the user before agents discard or rewrite, and Git Octa isn't open, so nothing changed. Ask the user to open Git Octa, then try again. ${TURN_OFF}`,
      timeout: `The user didn't answer in Git Octa within ${approval.TIMEOUT_MS / 60000} minutes, so nothing changed.`,
    }[answer],
  );
}

/**
 * Asks the user first (approve), saves a recovery point (`label`: what is
 * about to happen; `keep`: commits it removes), then runs `fn`. The point's
 * ref goes in the result, or in the error when `fn` fails part way.
 * @param {string} repo @param {string} label @param {string[]} keep @param {() => Promise<unknown>} fn
 */
async function guarded(repo, label, keep, fn) {
  await approve(repo, label);
  const { ref } = await git.ops.recoveryPoint(repo, label, keep);
  try {
    const result = await fn();
    return { recoveryPoint: ref, ...(result && typeof result === 'object' ? result : { result }) };
  } catch (e) {
    throw new Error(`${e instanceof Error ? e.message : e}\nRecovery point: ${ref}`, { cause: e });
  }
}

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
 *   annotations: { readOnlyHint: boolean, destructiveHint?: boolean, openWorldHint: boolean },
 *   needs: (keyof LEVELS)[],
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
  needs: [],
  run,
});

/** A tool that changes the repository, without losing anything. @type {typeof tool} */
const writeTool = (...args) => ({
  ...tool(...args),
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  needs: ['write'],
});

/** A tool that talks to a remote, without overwriting anything there. @type {typeof tool} */
const remoteTool = (...args) => ({
  ...tool(...args),
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  needs: ['write', 'remote'],
});

/** A tool that discards or rewrites, after a recovery point (guarded). @type {typeof tool} */
const rewriteTool = (...args) => ({
  ...tool(...args),
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  needs: ['write', 'rewrite'],
});

const SAVES = 'A recovery point is saved first.';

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
  remoteTool(
    'fetch',
    'Fetch',
    'Downloads new commits, branches and tags from every remote. Returns the remotes fetched and those that failed, with why.',
    {},
    [],
    (repo) => git.ops.fetch(repo, true),
  ),
  remoteTool(
    'pull',
    'Pull',
    'Fetches the upstream of the current branch and brings its commits in, carrying local changes over. mode: ff (default) fast-forwards when it can and merges otherwise, ff-only stops instead of merging, rebase replays the local commits on top. A conflict stops it, as in rebase. Returns the status after.',
    { mode: { type: 'string', enum: ['ff', 'ff-only', 'rebase'], description: 'ff, ff-only or rebase. Default ff.' } },
    [],
    async (repo, a) => {
      await git.ops.pull(repo, a.mode ?? 'ff', true);
      return git.ops.status(repo);
    },
  ),
  remoteTool(
    'push',
    'Push',
    'Pushes the current branch to its upstream, or to origin when it has none (which then becomes its upstream). Never forced: git refuses when the remote branch has commits this one lacks, so pull first. Returns the status after.',
    {},
    [],
    async (repo) => {
      await git.ops.push(repo, undefined, true);
      return git.ops.status(repo);
    },
  ),
  rewriteTool(
    'discard',
    'Discard changes',
    `Throws away the unstaged changes of files and deletes new (untracked) files, or every unstaged change and new file with all: true. What is staged stays. ${SAVES} Returns the status after.`,
    { files: FILES, all: ALL('changed') },
    [],
    async (repo, a) => {
      const list = a.all ? [] : filesOf(a);
      const label = a.all ? 'discarding every change' : `discarding changes to ${list.length} file(s)`;
      return guarded(repo, label, [], async () => {
        if (a.all) await git.ops.discardAll(repo);
        else {
          const fresh = new Set((await git.ops.status(repo)).untracked.map((f) => f.path));
          const tracked = list.filter((f) => !fresh.has(f));
          const untracked = list.filter((f) => fresh.has(f));
          if (tracked.length) await git.ops.discard(repo, tracked, false);
          if (untracked.length) await git.ops.discard(repo, untracked, true);
        }
        return git.ops.status(repo);
      });
    },
  ),
  rewriteTool(
    'reset',
    'Reset the branch',
    `Moves the current branch to a commit. mode: soft keeps the changes since then staged, mixed (default) keeps them unstaged, hard throws them away with every uncommitted change, keep moves only when no uncommitted change is in the way. ${SAVES} Returns the status after.`,
    {
      commit: COMMIT,
      mode: {
        type: 'string',
        enum: ['soft', 'mixed', 'hard', 'keep'],
        description: 'soft, mixed, hard or keep. Default mixed.',
      },
    },
    ['commit'],
    async (repo, a) => {
      const to = await commitOf(repo, a.commit);
      const mode = a.mode ?? 'mixed';
      return guarded(repo, `reset --${mode} to ${to.slice(0, 8)}`, [], async () => {
        await git.ops.reset(repo, to, mode);
        return git.ops.status(repo);
      });
    },
  ),
  rewriteTool(
    'amend',
    'Amend the last commit',
    `Replaces the last commit with one that also has what is staged, with message if given, otherwise the same message. Hooks and signing as in commit. ${SAVES} Returns the new commit.`,
    { message: { type: 'string', description: 'The new commit message. Default: the current one.' } },
    [],
    async (repo, a, prefs) =>
      guarded(repo, 'amending the last commit', [], async () => {
        const message = a.message ?? (await git.ops.lastMessage(repo));
        await git.ops.commit(repo, message, true, !!prefs.skipHooks);
        return headCommit(repo);
      }),
  ),
  rewriteTool(
    'rebase',
    'Rebase',
    `Replays the commits of the current branch that onto lacks on top of it, carrying local changes over. A conflict stops it: resolve the files, stage them and call rebase_continue, or call abort. ${SAVES} Returns the status after.`,
    { onto: { ...COMMIT, description: `The branch or commit to rebase onto. ${COMMIT.description}` } },
    ['onto'],
    async (repo, a) => {
      const onto = await commitOf(repo, a.onto);
      return guarded(repo, `rebasing onto ${onto.slice(0, 8)}`, [], async () => {
        await git.ops.rebase(repo, onto);
        return git.ops.status(repo);
      });
    },
  ),
  rewriteTool(
    'rebase_continue',
    'Continue a rebase',
    'Goes on with a rebase that stopped on a conflict, once the conflicted files are resolved and staged. Each commit keeps its message. Returns the status after.',
    {},
    [],
    async (repo) => {
      await git.ops.rebaseContinue(repo);
      return git.ops.status(repo);
    },
  ),
  rewriteTool(
    'abort',
    'Abort an operation',
    `Stops the merge, rebase, cherry-pick or revert in progress and goes back to where it started. Conflicts resolved so far are lost. ${SAVES} Returns the status after.`,
    {},
    [],
    async (repo) => {
      const { operation } = await git.ops.status(repo);
      if (!operation) throw new Error('No merge, rebase, cherry-pick or revert is in progress');
      return guarded(repo, `aborting the ${operation}`, [], async () => {
        await git.ops.abort(repo, operation);
        return git.ops.status(repo);
      });
    },
  ),
  rewriteTool(
    'delete_branch',
    'Delete a branch',
    `Deletes a local branch, even one whose commits no other branch has. ${SAVES}`,
    { branch: { type: 'string', description: 'The local branch name.' } },
    ['branch'],
    async (repo, a) => {
      const b = (await git.ops.refs(repo)).local.find((x) => x.name === a.branch);
      if (!b) throw new Error(`No local branch named ${a.branch}`);
      if (b.current) throw new Error(`${a.branch} is checked out. Switch to another branch first.`);
      return guarded(repo, `deleting branch ${a.branch} at ${b.sha.slice(0, 8)}`, [b.sha], async () => {
        await git.ops.deleteBranch(repo, a.branch, true);
        return { deleted: a.branch, sha: b.sha };
      });
    },
  ),
  rewriteTool(
    'delete_tag',
    'Delete a tag',
    `Deletes a local tag. Tags on remotes stay. ${SAVES}`,
    { tag: { type: 'string', description: 'The tag name.' } },
    ['tag'],
    async (repo, a) => {
      const t = (await git.ops.refs(repo)).tags.find((x) => x.name === a.tag);
      if (!t) throw new Error(`No tag named ${a.tag}`);
      return guarded(repo, `deleting tag ${a.tag} at ${t.sha.slice(0, 8)}`, [t.sha], async () => {
        const object = await git.ops.deleteTag(repo, a.tag);
        return { deleted: a.tag, sha: t.sha, object };
      });
    },
  ),
  rewriteTool(
    'drop_stash',
    'Drop a stash',
    `Removes a stash from the list without applying it. ${SAVES}`,
    { stash: { type: 'string', description: 'The stash, as stash@{n}. Default: stash@{0}, the newest.' } },
    [],
    async (repo, a) => {
      const ref = a.stash ?? 'stash@{0}';
      const s = (await git.ops.stashes(repo)).find((x) => x.ref === ref);
      if (!s) throw new Error(`No stash ${ref}`);
      return guarded(repo, `dropping ${ref} (${s.sha.slice(0, 8)})`, [s.sha], async () => {
        await git.ops.stashDrop(repo, ref);
        return { dropped: ref, sha: s.sha };
      });
    },
  ),
  {
    ...rewriteTool(
      'force_push',
      'Force push',
      'Pushes the current branch over what its remote branch has, as after an amend or rebase. Only replaces commits that were on this branch before; when the remote has commits from elsewhere it refuses, so pull first. The remote commits it replaces are kept in a recovery point. Returns the status after.',
      {},
      [],
      async (repo) => {
        const info = await git.ops.pushCheck(repo, true);
        if (info.sha && info.count === null)
          throw new Error(`Could not check what ${info.label} has, so nothing was pushed. Fetch and try again.`);
        if (info.count && !info.rewritten)
          throw new Error(
            `${info.label} has commits that were never on ${info.branch}, so Git Octa didn't force push over them. Pull first.`,
          );
        const label = `force pushing ${info.branch} to ${info.label}`;
        return guarded(repo, label, info.sha ? [info.sha] : [], async () => {
          await git.ops.push(repo, info.sha ?? undefined, true);
          return git.ops.status(repo);
        });
      },
    ),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    needs: ['write', 'remote', 'rewrite'],
  },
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
    const { minimum, maximum, enum: one } = properties[k];
    if (one && !one.includes(v)) throw new Error(`${k} must be one of ${one.join(', ')}`);
    if (minimum !== undefined && v < minimum) throw new Error(`${k} must be at least ${minimum}`);
    if (maximum !== undefined && v > maximum) throw new Error(`${k} must be at most ${maximum}`);
  }
}

/** @param {unknown} value */
function text(value) {
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}\n… cut at ${MAX_TEXT} of ${s.length} characters` : s;
}

/** Checks the arguments and the user's permission, then runs the tool. @param {Tool} t @param {any} args */
async function runTool(t, args) {
  check(t, args);
  const { repo, prefs } = await access(args.repo, t.needs);
  return t.run(repo, args, prefs);
}

/** @param {any} params */
async function call(params) {
  const t = TOOLS.find((x) => x.name === params?.name);
  if (!t) throw new RpcError(-32602, `Unknown tool: ${params?.name}`);
  try {
    return { content: [{ type: 'text', text: text(await runTool(t, params.arguments ?? {})) }] };
  } catch (e) {
    return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true };
  }
}

// `git-octa --json <tool> [--argument value]…`: one tool from a terminal or a
// script, for agents without MCP support. Same tools, permissions and recovery
// points as the server; prints the result as JSON, or {"error": …} with exit
// code 1 (2 for a wrong command line). `git-octa --json` lists the tools.

/** The tool a command-line name means: show-commit or show_commit. @param {string} name */
const toolNamed = (name) => TOOLS.find((t) => t.name === name.replace(/-/g, '_'));

/** What `git-octa --json` lists: each tool, what it does and its arguments. */
function toolList() {
  return TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    arguments: Object.fromEntries(
      Object.entries(t.inputSchema.properties).map(([k, p]) => [
        k,
        {
          type: p.type === 'array' ? `${p.items.type}[]` : p.type,
          ...(t.inputSchema.required.includes(k) ? { required: true } : {}),
          description: p.description,
        },
      ]),
    ),
  }));
}

/**
 * The tool's arguments from words like `--limit 50`, `--limit=50`, `--staged`
 * (true), `--staged=false` and, for lists, `--files a --files b`. Names may use
 * dashes for underscores.
 * @param {Tool} t @param {string[]} words @returns {Record<string, unknown>}
 */
function parseArgs(t, words) {
  const { properties } = t.inputSchema;
  /** @type {Record<string, any>} */
  const args = {};
  for (let i = 0; i < words.length; i++) {
    const m = /^--([^=]+)(?:=(.*))?$/s.exec(words[i]);
    if (!m) throw new Error(`Unexpected argument: ${words[i]}. Arguments are --name value.`);
    const key = m[1].replace(/-/g, '_');
    const p = properties[key];
    if (!p) throw new Error(`Unknown argument for ${t.name}: --${m[1]}`);
    let value = m[2];
    if (value === undefined) {
      if (p.type === 'boolean' && !/^(true|false)$/.test(words[i + 1] ?? '')) value = 'true';
      else if (i + 1 < words.length) value = words[++i];
      else throw new Error(`--${m[1]} needs a value`);
    }
    const type = p.type === 'array' ? p.items.type : p.type;
    let v = /** @type {unknown} */ (value);
    if (type === 'integer') {
      if (!/^-?\d+$/.test(value)) throw new Error(`--${m[1]} must be an integer`);
      v = Number(value);
    } else if (type === 'boolean') {
      if (!/^(true|false)$/.test(value)) throw new Error(`--${m[1]} must be true or false`);
      v = value === 'true';
    }
    if (p.type === 'array') (args[key] ??= []).push(v);
    else args[key] = v;
  }
  return args;
}

/**
 * Runs `git-octa --json …` (`words`: what follows --json) and prints to `out`.
 * Returns the exit code.
 * @param {string[]} words @param {{ write: (s: string) => unknown, isTTY?: boolean }} out
 */
async function cli(words, out) {
  const print = (/** @type {unknown} */ value) => out.write(`${JSON.stringify(value, null, out.isTTY ? 2 : 0)}\n`);
  const [name, ...rest] = words;
  if (!name || name === 'tools' || name === 'help' || name === '--help') {
    print(toolList());
    return 0;
  }
  const t = toolNamed(name);
  let args;
  try {
    if (!t) throw new Error(`Unknown tool: ${name}. git-octa --json lists them.`);
    args = parseArgs(t, rest);
  } catch (e) {
    print({ error: e instanceof Error ? e.message : String(e) });
    return 2;
  }
  agentName = 'A git-octa --json command';
  try {
    print(await runTool(t, args));
    return 0;
  } catch (e) {
    print({ error: e instanceof Error ? e.message : String(e) });
    return 1;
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
        const client = msg.params?.clientInfo;
        const name = [client?.title, client?.name].find((n) => typeof n === 'string' && /^\P{Cc}{1,100}$/u.test(n));
        if (name) agentName = name;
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
        return reply({ tools: TOOLS.map(({ run, needs, ...t }) => t) }); // eslint-disable-line no-unused-vars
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
    const json = process.argv.indexOf('--json');
    if (json === -1) return serve(process.stdin, process.stdout);
    const code = await cli(process.argv.slice(json + 1), process.stdout);
    // Exit once the output is written: a pipe on macOS is written asynchronously.
    process.stdout.write('', () => process.exit(code));
  } catch (e) {
    process.stderr.write(`${e instanceof Error ? e.stack : e}\n`);
    process.exit(1);
  }
}

module.exports = { start, handle, cli, userData, worktreeFolder, TOOLS };

if (require.main === module) start();
