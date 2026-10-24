// @ts-check
// `git-octa mcp`: a Model Context Protocol server, so coding agents (Claude
// Code, Codex, …) read repositories through Git Octa's git layer instead of
// running git and parsing its output. The terminal command starts it with the
// app's own binary in node mode (ELECTRON_RUN_AS_NODE, see cli.js), so it
// needs no window and works while the app is closed.
//
// It speaks JSON-RPC over stdin / stdout, one message per line (the MCP stdio
// transport); anything else it prints goes to stderr. Every tool only reads,
// and only repositories the user allowed in Preferences > Coding Agents
// (settings.repos[path].agents), or their linked worktrees. The commands it
// runs aren't in the app's Activity Log, which lives in the app's process.

// git's children (hooks, editors, credential helpers) must not inherit node mode.
delete process.env.ELECTRON_RUN_AS_NODE;

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const git = require('./git');
const engine = require('./engine');
const settings = require('./settings');
const { productName, version } = require('../package.json');

// Newest first; an initialize asking for another version gets the first.
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
// Characters in one tool result. Longer ones are cut, saying so.
const MAX_TEXT = 100_000;

const INSTRUCTIONS =
  'Read-only access to git repositories through Git Octa. Every tool takes `repo`, a path to the repository or any folder in it (default: the folder the agent runs in). Commits can be a sha, a branch, a tag or an expression such as HEAD~2. Git Octa only lets agents read repositories the user allowed in Preferences ▸ Coding Agents.';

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

/** An error the client gets as a JSON-RPC error, not as a failed tool call. */
class RpcError extends Error {
  /** @param {number} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * The repository `dir` is in, if the user lets agents read it. Settings are
 * read again on every call: the user may have allowed it since.
 * @param {unknown} dir @returns {Promise<string>}
 */
async function access(dir) {
  const top = await git.toplevel(path.resolve(typeof dir === 'string' && dir ? dir : process.cwd()));
  settings.reload();
  const { repos } = settings.get();
  let allowed = repos[top]?.agents ? top : null;
  if (!allowed) {
    // A linked worktree counts as its main repository.
    const main = (await git.ops.worktrees(top).catch(() => []))[0]?.path;
    if (main && repos[main]?.agents) allowed = main;
  }
  if (!allowed)
    throw new Error(
      `Git Octa doesn't let coding agents read ${top}. To allow it, open the repository in Git Octa and turn on Preferences ▸ Coding Agents ▸ Let coding agents read this repository.`,
    );
  git.setEncoding(top, repos[top]?.encoding ?? repos[allowed]?.encoding);
  return top;
}

/** @param {string} repo @param {unknown} revision */
const commitOf = (repo, revision) => git.ops.resolveCommit(repo, typeof revision === 'string' ? revision : 'HEAD');

/** @param {unknown} n @param {number} fallback @param {number} max */
const clamp = (n, fallback, max) => Math.min(Math.max(1, Number.isInteger(n) ? Number(n) : fallback), max);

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
const LIMIT = (/** @type {number} */ fallback, /** @type {number} */ max) => ({
  type: 'integer',
  minimum: 1,
  maximum: max,
  description: `How many to return. Default ${fallback}.`,
});

/**
 * @typedef {{ name: string, title: string, description: string,
 *   inputSchema: { type: 'object', properties: Record<string, any>, required: string[], additionalProperties: false },
 *   annotations: { readOnlyHint: true, openWorldHint: false },
 *   run: (repo: string, args: Record<string, any>) => Promise<unknown> }} Tool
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
  run,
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
    async (repo, a) =>
      git.ops.log(repo, clamp(a.limit, 50, 1000), { solo: a.all ? [] : await branchRefs(repo, a.branches) }),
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
    async (repo, a) => (await git.ops.fileHistory(repo, a.file)).slice(0, clamp(a.limit, 50, 500)),
  ),
  tool(
    'search_commits',
    'Search commits',
    'Commits on any branch whose message or author contains the text (case-insensitive), or whose sha starts with it, newest first.',
    { query: { type: 'string', description: 'The text to look for.' }, limit: LIMIT(20, 200) },
    ['query'],
    async (repo, a) => {
      const hits = (await git.ops.searchCommits(repo, a.query)).slice(0, clamp(a.limit, 20, 200));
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
];

const TYPES = { string: 'string', boolean: 'boolean', integer: 'number', array: 'object' };

/** Checks arguments against the tool's schema: required, known and of the right type. @param {Tool} t @param {any} args */
function check(t, args) {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) throw new Error('Arguments must be an object');
  const { properties, required } = t.inputSchema;
  for (const k of required) if (args[k] === undefined) throw new Error(`Missing argument: ${k}`);
  for (const [k, v] of Object.entries(args)) {
    const type = properties[k]?.type;
    if (!type) throw new Error(`Unknown argument: ${k}`);
    const ok =
      typeof v === TYPES[type] &&
      (type !== 'integer' || Number.isInteger(v)) &&
      (type !== 'array' || (Array.isArray(v) && v.every((x) => typeof x === 'string')));
    if (!ok)
      throw new Error(
        `${k} must be ${type === 'array' ? 'a list of strings' : type === 'integer' ? 'an integer' : `a ${type}`}`,
      );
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
    const repo = await access(args.repo);
    return { content: [{ type: 'text', text: text(await t.run(repo, args)) }] };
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
          serverInfo: { name: 'git-octa', title: productName, version },
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: TOOLS.map(({ run, ...t }) => t) }); // eslint-disable-line no-unused-vars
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

module.exports = { start, handle, userData, TOOLS };

if (require.main === module) start();
