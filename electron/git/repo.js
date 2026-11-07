// Opening, creating and cloning repositories, plus what the dashboard and
// Preferences call outside an open repository.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const ops = require('./ops');
const { git } = require('./run');
const { TERMINAL_TOOLS, pruneArg, quietRun } = require('./shared');
const { name } = require('./validate');

async function toplevel(dir) {
  try {
    return (await git(dir, ['rev-parse', '--show-toplevel'])).trim();
  } catch (e) {
    // The app offers "Trust this folder" for this one.
    if (/dubious ownership/.test(e.message)) throw e;
    if (/cannot use bare repository/.test(e.message))
      throw new Error(`${dir} is inside a bare repository, which Git Octa doesn't open.`, { cause: e });
    throw new Error(`Not a Git repository: ${dir}`, { cause: e });
  }
}

// "Trust this folder": a repository owned by another user, which git refuses
// to work in until it is listed in safe.directory.
async function trustFolder(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || /[\0\n\r]/.test(dir)) throw new Error('Invalid folder');
  if (!(await fs.stat(dir)).isDirectory()) throw new Error(`${dir} is not a folder`);
  await git(os.homedir(), ['config', '--global', '--add', 'safe.directory', dir]);
}

async function gitDir(repo) {
  return (await git(repo, ['rev-parse', '--absolute-git-dir'])).trim();
}

// The repository's git folders, absolute: the shared one (refs, hooks,
// config; a bare main repository is all of it) and this worktree's own.
async function gitDirs(repo) {
  const out = await git(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir', '--absolute-git-dir']);
  return [...new Set(out.split('\n').filter(Boolean))];
}

async function init(dir) {
  await fs.mkdir(dir, { recursive: true });
  await git(dir, ['init']);
}

// A license template's placeholders, filled in from the git identity.
function fillLicense(text, { name = '', email = '' } = {}) {
  const year = String(new Date().getFullYear());
  return text
    .replace(/\[(year|yyyy)\]/g, year)
    .replace(/\[(fullname|username)\]/g, name)
    .replace(/\[email\]/g, email);
}

// The Init form: a repository at `dir` (created if needed) on `branch`, with
// README.md ("# <folder name>", kept if there is one), LICENSE.md and
// .gitignore from the chosen templates, committed as "Initial commit". `dir`
// may be an empty clone (no commits yet), not a repository with history.
// Resolves with { warning } when only the commit failed (no identity, a hook).
async function createRepo(dir, { branch, gitignore, license } = {}) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('Choose where to create the repository');
  if (branch) {
    name(branch);
    await git(os.tmpdir(), ['check-ref-format', '--branch', branch]).catch(() => {
      throw new Error(`"${branch}" is not a valid branch name`);
    });
  }
  await fs.mkdir(dir, { recursive: true });
  const hasGit = await fs.stat(path.join(dir, '.git')).then(
    () => true,
    () => false,
  );
  if (hasGit && (await git(dir, ['rev-parse', '-q', '--verify', 'HEAD'], { okCodes: [0, 1, 128] })).trim()) {
    throw new Error(`${dir} is already a Git repository`);
  }
  if (!hasGit) await git(dir, ['init', ...(branch ? [`--initial-branch=${branch}`] : [])]);
  else if (branch) await git(dir, ['symbolic-ref', 'HEAD', `refs/heads/${branch}`]);

  const files = ['README.md'];
  const write = (file, text) =>
    fs.writeFile(path.join(dir, file), text, { flag: 'wx' }).catch((e) => {
      if (e.code !== 'EEXIST') throw e;
    });
  await write('README.md', `# ${path.basename(dir)}\n`);
  if (typeof license === 'string' && license) {
    // The commit's author, as git works it out (config or environment).
    const ident = /^(.*?) <([^>]*)>/.exec(await git(dir, ['var', 'GIT_AUTHOR_IDENT']).catch(() => '')) ?? [];
    await fs.writeFile(
      path.join(dir, 'LICENSE.md'),
      fillLicense(license, { name: ident[1] ?? '', email: ident[2] ?? '' }),
    );
    files.push('LICENSE.md');
  }
  if (typeof gitignore === 'string' && gitignore) {
    await fs.writeFile(path.join(dir, '.gitignore'), gitignore);
    files.push('.gitignore');
  }
  await git(dir, ['add', '--', ...files]);
  try {
    await ops.commit(dir, 'Initial commit');
    return {};
  } catch (e) {
    return { warning: `The repository was created, but the initial commit failed: ${e.message}` };
  }
}

// Folders for a sparse checkout (cone mode: these folders plus root files),
// or, with `cone` false, .gitignore-style patterns (files, globs, !negations).
function sparsePaths(list, cone = true) {
  if (!Array.isArray(list)) throw new Error('Invalid sparse checkout paths');
  return list
    .map((p) =>
      cone
        ? String(p)
            .trim()
            .replace(/^\/+|\/+$/g, '')
        : String(p).trim(),
    )
    .filter(Boolean)
    .map((p) => {
      if (p.startsWith('-') || /[\0\n\r]/.test(p) || p.split('/').includes('..')) throw new Error(`Invalid path: ${p}`);
      return p;
    });
}

const coneFlag = (cone) => (cone === false ? '--no-cone' : '--cone');

// `depth` makes a shallow clone; `submodules` also clones submodules.
// `sparse` (a list of folders) checks out only those folders and the root
// files; `blobless` downloads file contents only when they're needed.
// Command-line style flags: split on spaces, with '…' or "…" quoting.
function splitFlags(text) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|([^\s"']+)/g;
  let cur = null;
  let last = -1;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const piece = m[1] ?? m[2] ?? m[3];
    // Pieces with no space between them make one word (--x="a b").
    if (cur !== null && m.index === last) cur += piece;
    else {
      if (cur !== null) out.push(cur);
      cur = piece;
    }
    last = re.lastIndex;
  }
  if (cur !== null) out.push(cur);
  return out;
}

// `branch` clones just that branch; `since` (YYYY-MM-DD) limits history by
// date as `depth` does by count; `flags` are more `git clone` options.
/**
 * @param {string} url
 * @param {string} dest
 * @param {{ depth?: number, since?: string, branch?: string, flags?: string, submodules?: boolean,
 *   sparse?: string[], sparseCone?: boolean, blobless?: boolean }} [opts]
 */
async function clone(url, dest, { depth, since, branch, flags, submodules, sparse, sparseCone = true, blobless } = {}) {
  if (typeof url !== 'string' || !url.trim() || url.startsWith('-')) throw new Error('Enter a repository URL');
  if (typeof dest !== 'string' || !path.isAbsolute(dest)) throw new Error('Choose a destination folder');
  if (branch) {
    name(branch);
    await git(os.tmpdir(), ['check-ref-format', '--branch', branch]).catch(() => {
      throw new Error(`"${branch}" is not a valid branch name`);
    });
  }
  if (since) {
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(since);
    const date = day && new Date(Date.UTC(+day[1], +day[2] - 1, +day[3]));
    if (!date || date.getUTCMonth() !== +day[2] - 1 || date.getUTCDate() !== +day[3])
      throw new Error('Use a real date written as YYYY-MM-DD');
    if (date.getTime() > Date.now()) throw new Error('Pick a date that is not in the future');
  }
  const extra = typeof flags === 'string' ? splitFlags(flags) : [];
  if (extra.some((f) => f === '--')) throw new Error('Custom flags cannot include "--"');
  try {
    if ((await fs.readdir(dest)).length) throw new Error(`Destination is not empty: ${dest}`);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const parent = path.dirname(dest);
  await fs.mkdir(parent, { recursive: true });
  const opts = [];
  if (since) opts.push(`--shallow-since=${since}`);
  else if (depth) opts.push(`--depth=${Math.max(1, Math.floor(Number(depth)) || 1)}`);
  if (branch) opts.push('--single-branch', '--branch', branch);
  if (submodules) opts.push('--recurse-submodules');
  if (blobless) opts.push('--filter=blob:none');
  const folders = sparse ? sparsePaths(sparse, sparseCone) : null;
  if (folders) opts.push('--sparse');
  await git(parent, ['clone', ...opts, ...extra, '--', url.trim(), dest]);
  if (folders && (folders.length || sparseCone === false))
    await git(dest, ['sparse-checkout', 'set', coneFlag(sparseCone), '--', ...folders]);
}

// Global settings shown in Preferences (General and Profile).
const GLOBAL_KEYS = ['user.name', 'user.email', 'init.defaultBranch'];

async function globalConfig() {
  const out = {};
  for (const key of GLOBAL_KEYS) {
    out[key] = (await git(os.homedir(), ['config', '--global', '--get', key], { okCodes: [0, 1] })).trim();
  }
  return out;
}

async function setGlobalConfig(key, value) {
  if (!GLOBAL_KEYS.includes(key)) throw new Error(`Can't change ${key} here`);
  const v = String(value ?? '').trim();
  if (/[\0\n\r]/.test(v)) throw new Error('Invalid value');
  if (v) await git(os.homedir(), ['config', '--global', key, v]);
  else await git(os.homedir(), ['config', '--global', '--unset', key], { okCodes: [0, 5] });
  return globalConfig();
}

// What the dashboard shows per repository: branch, ahead/behind its
// upstream, how many files have uncommitted changes, and the last commit.
async function repoSummary(dir) {
  const out = await git(dir, ['status', '--porcelain=v2', '--branch', '--untracked-files=normal']);
  const s = { branch: null, detached: false, upstream: null, ahead: 0, behind: 0, changes: 0, conflicts: 0 };
  for (const line of out.split('\n')) {
    if (line.startsWith('# branch.head ')) {
      const head = line.slice(14);
      s.detached = head === '(detached)';
      s.branch = s.detached ? null : head;
    } else if (line.startsWith('# branch.upstream ')) s.upstream = line.slice(18);
    else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      if (m) {
        s.ahead = Number(m[1]);
        s.behind = Number(m[2]);
      }
    } else if (line.startsWith('u ')) {
      s.conflicts++;
      s.changes++;
    } else if (line && !line.startsWith('#')) s.changes++;
  }
  const last = (await git(dir, ['log', '-1', '--format=%ct%x00%s'], { okCodes: [0, 128] })).trim();
  if (last) {
    const [time, subject] = last.split('\0');
    s.lastCommit = { time: Number(time), subject };
  }
  return s;
}

const fetchQuiet = (dir) => git(dir, ['fetch', '--all', ...pruneArg()], quietRun());

// The merge or diff tools git can run here (`git mergetool --tool-help`, first
// list). Terminal tools (vimdiff, emerge) are left out: they need a terminal.
async function availableTools(kind) {
  const out = await git(os.homedir(), [kind === 'diff' ? 'difftool' : 'mergetool', '--tool-help'], { okCodes: [0, 1] });
  const tools = [];
  for (const line of out.split('\n').slice(1)) {
    if (!line.trim()) break;
    const m = /^\s+(\S+)\s+Use (.+?)(?: \(requires a graphical session\))?(?: with| where|$)/.exec(line);
    if (m && !TERMINAL_TOOLS.test(m[1])) tools.push({ id: m[1], label: m[2] });
  }
  return tools;
}

// What stores passwords for git (Git Octa itself never does).
async function credentialHelpers() {
  const out = await git(os.homedir(), ['config', '--get-all', 'credential.helper'], { okCodes: [0, 1] });
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}
const pullQuiet = (dir) => git(dir, ['pull', '--ff-only'], quietRun());

module.exports = {
  toplevel,
  gitDir,
  gitDirs,
  init,
  fillLicense,
  createRepo,
  sparsePaths,
  coneFlag,
  splitFlags,
  clone,
  globalConfig,
  setGlobalConfig,
  trustFolder,
  repoSummary,
  fetchQuiet,
  availableTools,
  credentialHelpers,
  pullQuiet,
};
