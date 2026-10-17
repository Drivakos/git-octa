// Thin wrapper around the `git` binary (the bundled one or the system's).
// Every operation the UI can trigger lives in `ops`; nothing else is
// reachable from the renderer.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let extraEnv = {};
const setEnv = (env) => {
  extraEnv = env;
};
// Preferences > Encoding: each repository's file encoding, used to read
// diffs, blame and files. Git's own output (paths, messages) stays UTF-8.
const encodings = new Map();
const setEncoding = (repo, enc) => {
  if (enc && enc.toLowerCase() !== 'utf-8') encodings.set(repo, enc);
  else encodings.delete(repo);
};
const textOf = (repo) => ({ decode: encodings.get(repo) });
function decodeText(buf, enc) {
  try {
    return new TextDecoder(enc).decode(buf);
  } catch {
    return buf.toString('utf8');
  }
}
// The way back for single-byte encodings (Windows 125x, ISO 8859, KOI8):
// each of the 256 bytes decodes to its own character.
const byteMaps = new Map();
function byteMap(enc) {
  if (!byteMaps.has(enc)) {
    let map = null;
    try {
      const chars = [...new TextDecoder(enc).decode(Uint8Array.from({ length: 256 }, (_, i) => i))];
      if (chars.length === 256) map = new Map(chars.map((c, i) => [c, i]));
    } catch {
      /* unknown encoding */
    }
    byteMaps.set(enc, map);
  }
  return byteMaps.get(enc);
}
// A patch made from decoded diff text, with its content lines turned back
// into the file's bytes so `git apply` matches them.
function encodePatch(patch, enc) {
  const map = byteMap(enc);
  if (!map)
    throw new Error(
      `Staging parts of a file isn't possible in ${enc}. Stage the whole file, or set the encoding to UTF-8.`,
    );
  const parts = patch.split(/(?<=\n)/).map((line) => {
    if (!/^[ +-]/.test(line) || /^(\+\+\+|---) /.test(line)) return Buffer.from(line, 'utf8');
    const bytes = [];
    for (const c of line) {
      const b = map.get(c);
      if (b === undefined) throw new Error(`"${c}" can't be written in ${enc}`);
      bytes.push(b);
    }
    return Buffer.from(bytes);
  });
  return Buffer.concat(parts);
}
// Text edited in the app, written back in the file's encoding.
function encodeText(text, enc) {
  if (!enc) return Buffer.from(text, 'utf8');
  const map = byteMap(enc);
  if (!map) throw new Error(`Saving files isn't possible in ${enc}. Set the encoding to UTF-8 to edit this file.`);
  const bytes = [];
  for (const c of text) {
    const b = map.get(c);
    if (b === undefined) throw new Error(`"${c}" can't be written in ${enc}`);
    bytes.push(b);
  }
  return Buffer.from(bytes);
}
// Preferences > SSH: with the local agent off, connect with the chosen key
// file only.
let sshPrefs = {};
const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
// Preferences > Profiles with ".gitconfig updated" off: the active profile's
// author applies to the app's commands only (git's command-line config scope).
let identityEnv = {};
const setIdentity = (who) => {
  identityEnv =
    who?.name && who?.email
      ? {
          GIT_CONFIG_COUNT: '2',
          GIT_CONFIG_KEY_0: 'user.name',
          GIT_CONFIG_VALUE_0: who.name,
          GIT_CONFIG_KEY_1: 'user.email',
          GIT_CONFIG_VALUE_1: who.email,
        }
      : {};
};
const setSsh = (prefs = {}) => {
  sshPrefs = prefs;
};
function sshEnv() {
  const { useAgent, privateKey } = sshPrefs;
  const ssh = sshBin === 'ssh' ? 'ssh' : shellQuote(sshBin);
  if (useAgent === false && privateKey && path.isAbsolute(privateKey))
    return { GIT_SSH_COMMAND: `${ssh} -i ${shellQuote(privateKey)} -o IdentitiesOnly=yes` };
  // GIT_SSH ranks below the user's core.sshCommand, so their own choice still wins.
  return sshBin === 'ssh' ? {} : { GIT_SSH: sshBin };
}

// A broken LD_PRELOAD in the user's environment makes every process print
// "ld.so: object ... cannot be preloaded" (git relays the remote side's copy
// as "remote: ..."); drop it so git's real message shows.
const stripLoaderNoise = (text) =>
  text
    .split('\n')
    .filter((l) => !/^(remote: )?ERROR: ld\.so: object .* LD_PRELOAD/.test(l))
    .join('\n');

// Network commands run in their own process group (POSIX), so stopping one
// also stops the ssh or credential helper it started; killing only git would
// leave those running.
const NETWORK = new Set(['fetch', 'pull', 'push', 'clone', 'ls-remote', 'lfs', 'submodule', 'remote']);
const subcommand = (args) => {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-c' || args[i] === '-C') i++;
    else if (!args[i].startsWith('-')) return args[i];
  }
};

// Network commands in flight. Those without a timeout may be waiting on a
// credential prompt, so they can't time out; the user cancels them instead.
const network = new Set();
let networkListener = () => {};
const onNetworkChange = (fn) => {
  networkListener = fn;
};
const cancelableCount = () => [...network].filter((n) => !n.timeout).length;

function stop(entry, error) {
  if (entry.error) return;
  entry.error = error;
  const { child } = entry;
  const kill = (signal) => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    try {
      if (process.platform === 'win32')
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else process.kill(entry.group ? -child.pid : child.pid, signal);
    } catch {
      child.kill(signal);
    }
  };
  kill('SIGTERM');
  setTimeout(() => kill('SIGKILL'), 3000).unref();
}

// Stops the network commands the user started (not the timed background ones).
function cancel() {
  const list = [...network].filter((n) => !n.timeout);
  for (const n of list) stop(n, Object.assign(new Error('Cancelled'), { cancelled: true }));
  return list.length;
}
const cancelAll = () => {
  for (const n of network) stop(n, new Error('Cancelled'));
};

const duration = (ms) =>
  ms >= 60_000
    ? `${Math.round(ms / 60_000)} minute${ms >= 90_000 ? 's' : ''}`
    : ms >= 1000
      ? `${Math.round(ms / 1000)} s`
      : `${ms} ms`;

// `raw` resolves with stdout as a Buffer (file contents), not a string;
// `decode` names the character encoding of stdout (default UTF-8). With
// `timeout` (ms) the command is stopped and rejects once that has passed.
function run(cmd, cwd, args, { input, okCodes = [0], env, raw, decode, timeout } = {}) {
  return new Promise((resolve, reject) => {
    const isNetwork = NETWORK.has(subcommand(args));
    const group = isNetwork && process.platform !== 'win32';
    const child = spawn(cmd, args, {
      cwd,
      detached: group,
      env: {
        ...process.env,
        ...extraEnv,
        ...sshEnv(),
        ...identityEnv,
        GIT_TERMINAL_PROMPT: '0',
        GIT_OPTIONAL_LOCKS: '0',
        LC_ALL: 'C.UTF-8',
        LANG: 'C.UTF-8',
        ...env,
      },
    });
    const entry = { child, group, timeout };
    let timer;
    if (timeout)
      timer = setTimeout(
        () => stop(entry, new Error(`git ${subcommand(args)} took longer than ${duration(timeout)} and was stopped`)),
        timeout,
      );
    if (isNetwork) {
      network.add(entry);
      if (!timeout) networkListener(cancelableCount());
    }
    const done = () => {
      clearTimeout(timer);
      if (network.delete(entry) && !timeout) networkListener(cancelableCount());
    };
    const out = [];
    const err = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', (e) => {
      done();
      reject(e);
    });
    child.on('close', (code) => {
      done();
      if (entry.error) return reject(entry.error);
      const stdout = decode ? decodeText(Buffer.concat(out), decode) : Buffer.concat(out).toString('utf8');
      const stderr = stripLoaderNoise(Buffer.concat(err).toString('utf8'));
      if (okCodes.includes(code)) resolve(raw ? Buffer.concat(out) : stdout);
      // Merge/rebase report conflicts on stdout, so keep both streams.
      else
        reject(
          new Error(
            [stderr.trim(), stdout.trim()].filter(Boolean).join('\n') || `${cmd} ${args[0]} exited with code ${code}`,
          ),
        );
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? undefined);
  });
}

// The git shipped in the app's resources, or for dev runs in
// vendor/git/<platform>-<arch> (scripts/fetch-git.mjs). Null when there's none.
let bundled;
function bundledGit() {
  if (bundled !== undefined) return bundled;
  const win = process.platform === 'win32';
  const dir = [
    process.resourcesPath && path.join(process.resourcesPath, 'git'),
    path.join(__dirname, '..', 'vendor', 'git', `${process.platform}-${process.arch}`),
  ].find((d) => d && existsSync(path.join(d, win ? 'cmd/git.exe' : 'bin/git')));
  bundled = dir ? { dir, bin: path.join(dir, win ? 'cmd/git.exe' : 'bin/git'), env: bundledEnv(dir) } : null;
  return bundled;
}

// What a git unpacked away from its build prefix needs to find its own parts
// (the same as GitHub's dugite sets up for this build).
function bundledEnv(dir) {
  // The bundled Git Credential Manager stores HTTPS passwords but shows no
  // sign-in windows of its own: git asks Git Octa (GIT_ASKPASS) instead. Not
  // credential.interactive, which would stop git asking too.
  const GCM_INTERACTIVE = 'never';
  if (process.platform === 'win32') {
    const sub = ['clangarm64', 'mingw64'].find((s) => existsSync(path.join(dir, s))) ?? 'mingw64';
    const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    // Hooks, merge tools and the rebase editor need its sh, cp and friends.
    const PATH = [path.join(dir, sub, 'bin'), path.join(dir, 'usr', 'bin'), process.env[key]]
      .filter(Boolean)
      .join(path.delimiter);
    return { GCM_INTERACTIVE, GIT_EXEC_PATH: path.join(dir, sub, 'libexec', 'git-core'), [key]: PATH };
  }
  const env = {
    GCM_INTERACTIVE,
    GIT_EXEC_PATH: path.join(dir, 'libexec', 'git-core'),
    // Git Octa's own system config, which includes /etc/gitconfig.
    GIT_CONFIG_SYSTEM: path.join(dir, 'etc', 'gitconfig'),
    GIT_TEMPLATE_DIR: path.join(dir, 'share', 'git-core', 'templates'),
  };
  if (process.platform === 'linux') {
    env.PREFIX = dir;
    if (!process.env.GIT_SSL_CAINFO) env.GIT_SSL_CAINFO = path.join(dir, 'ssl', 'cacert.pem');
  }
  return env;
}

// The bundled git on Windows puts its own MSYS ssh first on PATH, which can't
// reach the Windows OpenSSH agent (or 1Password's); use Windows' ssh instead
// when it's installed.
function windowsOpenSsh() {
  const ssh = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe');
  return existsSync(ssh) ? ssh : null;
}

// Preferences > Experimental > Git Executable: which git binary runs every
// command. 'bundled' is the git shipped with Git Octa (the first `git` on PATH
// when this build has none), empty means the first `git` on PATH.
const BUNDLED = 'bundled';
let gitBin = 'git';
let gitEnv = {};
let sshBin = 'ssh';
function setGitPath(p) {
  const b = p === BUNDLED ? bundledGit() : null;
  gitBin = b?.bin ?? (p && p !== BUNDLED ? p : 'git');
  gitEnv = b?.env ?? {};
  sshBin = (b && process.platform === 'win32' && windowsOpenSsh()) || 'ssh';
}
const git = (cwd, args, opts) => run(gitBin, cwd, args, { ...opts, env: { ...gitEnv, ...opts?.env } });

// git's empty tree, to diff a root commit against.
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
// Merge/diff tools that run inside a terminal, which Git Octa can't host.
const TERMINAL_TOOLS = /^(n?vimdiff\d?|emerge)$/;

// Preferences > General, set by main from settings.json.
// quietTimeout: how long a background fetch or pull (auto-fetch, dashboard) may run.
const options = {
  prune: true,
  submodules: false,
  deleteOrig: true,
  mergeTool: '',
  diffTool: 'merge',
  quietTimeout: 5 * 60_000,
};
const setOptions = (o) => Object.assign(options, o);

// Background commands never ask for credentials (a repository that needs a
// login just fails) and are stopped after options.quietTimeout.
const QUIET = { GIT_ASKPASS: 'false', SSH_ASKPASS: 'false', SSH_ASKPASS_REQUIRE: 'force' };
const quietRun = () => ({ env: QUIET, timeout: options.quietTimeout });
const pruneArg = () => (options.prune ? ['--prune'] : []);

// "Keep submodules up to date": after an action that changes which commit is
// checked out, update submodules to the commits it records.
const MOVES_HEAD = new Set([
  'checkout',
  'checkoutRemote',
  'checkoutDetached',
  'createBranch',
  'merge',
  'mergeInto',
  'mergeIntoAbort',
  'rebase',
  'rebaseContinue',
  'rebaseSkip',
  'rebaseCommits',
  'rebaseInteractive',
  'rewordCommit',
  'fastForward',
  'pull',
  'reset',
  'cherryPick',
  'cherryPickMany',
  'revert',
  'revertMany',
  'gitflowStart',
  'gitflowFinish',
  'stashPop',
  'stashApply',
]);
async function keepSubmodulesUpdated(repo, op) {
  if (!options.submodules || !MOVES_HEAD.has(op)) return;
  try {
    await fs.access(path.join(repo, '.gitmodules'));
  } catch {
    return;
  }
  await git(repo, ['submodule', 'update', '--init', '--recursive']);
}

// Below this, features that rely on `git merge-tree --write-tree` (conflict
// prevention) and `git switch` / `git restore` stop working.
const GIT_MINIMUM = '2.38.0';
const versionAtLeast = (v, min) => {
  const a = String(v)
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const b = min.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== b[i]) return (a[i] ?? 0) > b[i];
  return true;
};

async function gitVersion(bin, env) {
  try {
    return /git version (\S+)/.exec(await run(bin, os.homedir(), ['--version'], { env }))?.[1] ?? null;
  } catch {
    return null;
  }
}

// Every git on this machine: each `git` on PATH and in
// the usual install folders (one entry per real file), plus `extra`.
async function findGits(extra) {
  const exe = process.platform === 'win32' ? 'git.exe' : 'git';
  const dirs = [
    ...(process.env.PATH ?? '').split(path.delimiter),
    '/usr/bin',
    '/usr/local/bin',
    '/bin',
    '/opt/homebrew/bin',
    '/opt/local/bin',
    '/home/linuxbrew/.linuxbrew/bin',
    '/snap/bin',
    path.join(os.homedir(), '.local', 'bin'),
  ];
  const paths = [...dirs.filter(Boolean).map((d) => path.join(d, exe)), ...(extra ? [extra] : [])];
  const seen = new Set();
  const found = [];
  for (const p of paths) {
    let real;
    try {
      real = await fs.realpath(p);
      await fs.access(real, fs.constants.X_OK);
    } catch {
      continue;
    }
    if (seen.has(real)) continue;
    seen.add(real);
    const version = await gitVersion(p);
    if (version) found.push({ path: p, version });
  }
  return found;
}

// "OpenSSH_10.0p2, OpenSSL 3.5.0" (ssh -V writes to stderr), of the ssh the
// current git runs.
function sshVersion() {
  const r = spawnSync(sshBin, ['-V'], { encoding: 'utf8', env: { ...process.env, ...gitEnv } });
  return /OpenSSH[_\w.]*/.exec(`${r.stderr ?? ''}${r.stdout ?? ''}`)?.[0] ?? null;
}

// --- argument validation -------------------------------------------------

function name(value) {
  if (typeof value !== 'string' || !value || value.startsWith('-') || /[\0\n\r]/.test(value)) {
    throw new Error(`Invalid name: ${value}`);
  }
  return value;
}

function sha(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{4,64}$/i.test(value)) throw new Error(`Invalid commit: ${value}`);
  return value;
}

// A commit, optionally its first parent (`<sha>^`), or HEAD.
function rev(value) {
  if (typeof value !== 'string' || !/^([0-9a-f]{4,64}|HEAD)\^?$/i.test(value))
    throw new Error(`Invalid revision: ${value}`);
  return value;
}

function stashRef(value) {
  if (typeof value !== 'string' || !/^stash@\{\d+\}$/.test(value)) throw new Error(`Invalid stash: ${value}`);
  return value;
}

function files(list) {
  if (!Array.isArray(list) || !list.length) throw new Error('No files given');
  for (const f of list) if (typeof f !== 'string' || !f || f.includes('\0')) throw new Error(`Invalid path: ${f}`);
  return list;
}

function inside(repo, file) {
  const full = path.resolve(repo, file);
  if (!full.startsWith(repo + path.sep)) throw new Error(`Path is outside the repository: ${file}`);
  return full;
}

// Image previews larger than this are not sent to the renderer.
const BLOB_PREVIEW = 25 * 1024 * 1024;

// --- local changes in the way ---------------------------------------------

const BLOCKED_BY_CHANGES =
  /would be overwritten by|Your index contains uncommitted changes|You have unstaged changes|Please commit your changes or stash them/i;

// `--autostash` (pull, merge, rebase) restores the changes itself when the
// operation is committed, continued or aborted; git's hint says otherwise.
function autostashHint(e) {
  e.message = e.message
    .replace(/^Created autostash: \w+\n/m, '')
    .replace(
      /When finished, apply stashed changes with `git stash pop`\n?/,
      'Your uncommitted changes were stashed; they come back once you commit or abort.\n',
    );
  throw e;
}

// For operations without `--autostash` (cherry-pick, revert): when local
// changes block `fn`, stash them, run it again and restore them
// ("Auto stash before cherry pick of ...").
async function withAutoStash(repo, message, fn) {
  try {
    return await fn();
  } catch (e) {
    if (!BLOCKED_BY_CHANGES.test(e.message)) throw e;
  }
  await git(repo, ['stash', 'push', '--include-untracked', '-m', message]);
  try {
    await fn();
  } catch (e) {
    if ((await ops.status(repo)).operation) {
      e.message += `\n\nYour uncommitted changes were stashed as "${message}". Pop that stash once you've finished.`;
    } else {
      await git(repo, ['stash', 'pop']).catch(() => {});
    }
    throw e;
  }
  try {
    await git(repo, ['stash', 'pop']);
  } catch (e) {
    throw new Error(
      `Done, but reapplying your uncommitted changes caused conflicts. Resolve them; the changes are also kept in the stash.\n\n${e.message}`,
      { cause: e },
    );
  }
  return '';
}

async function takeSide(repo, file, side) {
  files([file]);
  try {
    await git(repo, ['checkout', side, '--', file]);
  } catch (e) {
    if (!/does not have (our|their) version/.test(e.message)) throw e;
    return git(repo, ['rm', '-q', '--', file]);
  }
  return git(repo, ['add', '--', file]);
}

const shq = (s) => `'${s.replace(/'/g, `'\\''`)}'`;

// --- commit signing --------------------------------------------------------

// The Commit Signing preferences, as git config keys.
const SIGNING = {
  format: 'gpg.format',
  key: 'user.signingkey',
  signCommits: 'commit.gpgsign',
  signTags: 'tag.gpgSign',
  program: 'gpg.program',
  sshProgram: 'gpg.ssh.program',
};

// Signing fails without a usable key or a way to ask for its passphrase.
function signHint(e) {
  if (
    /gpg failed to sign|failed to write commit object|signing failed|Couldn't load public key|No such file or directory.*\.pub|incorrect passphrase|agent refused/i.test(
      e.message,
    )
  ) {
    e.message +=
      '\n\nThe commit could not be signed. Check the signing key in Preferences > Commit Signing. For a GPG key with a passphrase, gpg-agent asks for it with its own (pinentry) window.';
  }
  throw e;
}

// What git's %G? letters mean, in words.
const VERIFICATION = {
  G: 'Verification completed successfully',
  B: 'Verification failed because the signature was invalid',
  U: 'Verification failed because the key was not trusted',
  X: 'Verification failed because the key or signature was expired',
  Y: 'Verification failed because the key or signature was expired',
  R: 'Verification failed because the key was revoked',
  E: 'Verification failed because the public key used to sign the commit was not found',
};

async function emptyTree(repo) {
  return (await git(repo, ['hash-object', '-t', 'tree', '/dev/null'])).trim();
}

async function hasHead(repo) {
  return Boolean((await git(repo, ['rev-parse', '-q', '--verify', 'HEAD'], { okCodes: [0, 1] })).trim());
}

async function parentsOf(repo, commit) {
  const out = await git(repo, ['rev-list', '--parents', '-n', '1', sha(commit)]);
  return out.trim().split(' ').slice(1);
}

// --- Regroup with AI --------------------------------------------------------

// The change between `base` and `tip`, cut into units the AI can group into
// commits: each hunk of a plainly modified file, or a whole file when it is
// added, deleted, renamed, binary or changes mode (those don't split).
async function changeUnits(repo, base, tip) {
  const diff = await git(repo, [
    '-c',
    'diff.noprefix=false',
    'diff',
    '--binary',
    '--full-index',
    '-M',
    '--no-color',
    '--no-ext-diff',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    base,
    tip,
  ]);
  const units = [];
  for (const section of diff.split(/^(?=diff --git )/m).filter((x) => x.startsWith('diff --git '))) {
    const at = section.search(/^@@ /m);
    const header = at === -1 ? section : section.slice(0, at);
    const file =
      /^\+\+\+ b\/(.*)$/m.exec(header)?.[1] ??
      /^--- a\/(.*)$/m.exec(header)?.[1] ??
      /^rename to (.*)$/m.exec(header)?.[1] ??
      /^diff --git a\/.* b\/(.*)$/m.exec(header)?.[1] ??
      '?';
    const plain =
      at !== -1 &&
      header
        .trimEnd()
        .split('\n')
        .every((l) => /^(diff --git |index |--- |\+\+\+ )/.test(l));
    const count = (t) => ({
      added: (t.match(/^\+(?!\+\+ )/gm) ?? []).length,
      removed: (t.match(/^-(?!-- )/gm) ?? []).length,
    });
    if (!plain) {
      units.push({
        id: units.length + 1,
        file,
        whole: true,
        header: '',
        text: section,
        ...count(section.slice(Math.max(0, at))),
      });
      continue;
    }
    for (const hunk of section.slice(at).split(/^(?=@@ )/m))
      units.push({ id: units.length + 1, file, whole: false, header, text: hunk, ...count(hunk) });
  }
  return units;
}

// One patch for these units, in diff order with one header per file, so the
// hunks apply exactly against `base`.
function unitsPatch(units) {
  const out = [];
  let last = null;
  for (const u of [...units].sort((a, b) => a.id - b.id)) {
    if (u.whole) {
      out.push(u.text);
      last = null;
      continue;
    }
    if (last !== u.header) {
      out.push(u.header);
      last = u.header;
    }
    out.push(u.text);
  }
  return out.join('');
}

// The tree `base` would have with these units applied, built in a throwaway
// index so the working copy and the real index are never touched.
async function treeWith(repo, base, units) {
  const index = path.join(
    await gitDir(repo),
    `octa-regroup-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const env = { GIT_INDEX_FILE: index };
  try {
    await git(repo, ['read-tree', base], { env });
    const patch = unitsPatch(units);
    if (patch) await git(repo, ['apply', '--cached', '--whitespace=nowarn', '-'], { env, input: patch });
    return (await git(repo, ['write-tree'], { env })).trim();
  } finally {
    await fs.rm(index, { force: true });
  }
}

// What can be regrouped: `oldest`..`newest` on the checked-out branch, with
// no merge between them and HEAD (as for rewording).
async function regroupRange(repo, newest, oldest) {
  sha(newest);
  sha(oldest);
  const head = (await git(repo, ['rev-parse', 'HEAD'])).trim();
  const parents = await parentsOf(repo, oldest);
  if (parents.length > 1) throw new Error("Merge commits can't be regrouped.");
  if (!parents.length) throw new Error("The repository's first commit can't be regrouped.");
  const base = parents[0];
  const list = await ops.rebaseCommits(repo, base);
  if (list.some((c) => c.merge))
    throw new Error('There are merge commits after these commits; regrouping them would flatten the merges.');
  const from = list.findIndex((c) => c.sha === oldest);
  const to = list.findIndex((c) => c.sha === newest);
  if (from !== 0 || to < from) throw new Error('Select commits on the checked-out branch, one after another.');
  return { head, base, commits: list.slice(0, to + 1), after: list.slice(to + 1) };
}

// --- Gitflow -----------------------------------------------------------------

// git-flow's own config keys, so repositories set up with either tool work in both.
const GITFLOW_KINDS = ['feature', 'release', 'hotfix', 'support'];

async function branchExists(repo, branch) {
  return Boolean(
    (await git(repo, ['rev-parse', '-q', '--verify', `refs/heads/${branch}`], { okCodes: [0, 1] })).trim(),
  );
}

async function validBranch(repo, branch, what) {
  name(branch);
  await git(repo, ['check-ref-format', '--branch', branch]).catch(() => {
    throw new Error(`"${branch}" is not a valid ${what}`);
  });
  return branch;
}

// --- repository lifecycle (called from main, not the renderer) ----------

async function toplevel(dir) {
  try {
    return (await git(dir, ['rev-parse', '--show-toplevel'])).trim();
  } catch {
    throw new Error(`Not a Git repository: ${dir}`);
  }
}

async function gitDir(repo) {
  return (await git(repo, ['rev-parse', '--absolute-git-dir'])).trim();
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
      throw new Error("Enter a valid date in 'YYYY-MM-DD' format");
    if (date.getTime() > Date.now()) throw new Error('Date cannot be in the future');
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

// --- parsers -------------------------------------------------------------

function parseNameStatus(out) {
  const t = out.split('\0');
  const result = [];
  for (let i = 0; i < t.length;) {
    const s = t[i++];
    if (!s) continue;
    if (s[0] === 'R' || s[0] === 'C') {
      const orig = t[i++];
      result.push({ status: s[0], path: t[i++], orig });
    } else {
      result.push({ status: s[0], path: t[i++] });
    }
  }
  return result;
}

// Which multi-step operation (merge, rebase, ...) is in progress, and the
// names shown for it: "Merging <from> into <into>".
async function operationState(repo, st) {
  const gitPath = async (p) => path.resolve(repo, (await git(repo, ['rev-parse', '--git-path', p])).trim());
  const read = (p) =>
    fs
      .readFile(p, 'utf8')
      .then((t) => t.trim())
      .catch(() => '');
  const nameOf = async (rev) => {
    const n = (
      await git(repo, ['name-rev', '--name-only', '--no-undefined', '--exclude=tags/*', rev], { okCodes: [0, 128] })
    ).trim();
    return n && !/\^|~/.test(n) ? n.replace(/^remotes\//, '') : (await git(repo, ['rev-parse', '--short', rev])).trim();
  };
  const into = st.branch ?? (st.oid ? st.oid.slice(0, 7) : 'HEAD');
  for (const dir of ['rebase-merge', 'rebase-apply']) {
    const d = await gitPath(dir);
    const onto = await read(path.join(d, 'onto'));
    if (!onto) continue;
    const head = (await read(path.join(d, 'head-name'))).replace(/^refs\/heads\//, '');
    // "Rebasing commit X out of Y"
    const step = Number(await read(path.join(d, dir === 'rebase-merge' ? 'msgnum' : 'next'))) || null;
    const total = Number(await read(path.join(d, dir === 'rebase-merge' ? 'end' : 'last'))) || null;
    return {
      operation: 'rebase',
      operationFrom: head || into,
      operationInto: await nameOf(onto),
      rebaseStep: step,
      rebaseTotal: total,
    };
  }
  for (const [ref, kind] of [
    ['MERGE_HEAD', 'merge'],
    ['CHERRY_PICK_HEAD', 'cherry-pick'],
    ['REVERT_HEAD', 'revert'],
  ]) {
    if (!(await git(repo, ['rev-parse', '-q', '--verify', ref], { okCodes: [0, 1] })).trim()) continue;
    let from;
    if (kind === 'merge') {
      const msg = await read(await gitPath('MERGE_MSG'));
      from = /^Merge (?:remote-tracking )?branch '([^']+)'/.exec(msg)?.[1];
    }
    return { operation: kind, operationFrom: from ?? (await nameOf(ref)), operationInto: into };
  }
  return { operation: null };
}

// --- conflict prevention ---------------------------------------------------

// Conflict Prevention: guess which branch the current one will
// be merged into (its "base" or target), then do the merge in memory with
// `git merge-tree` to see whether it would conflict. Nothing is written to the
// working tree or the index.

// Base branch rules, as set in Preferences: `origin/main`,
// `origin/**`, `origin/feature/**`, and `!origin/abc` to leave one out. Short
// names mean remote branches; full `refs/...` names are taken as they are.
function ruleMatcher(rules) {
  const escape = (text) => text.replace(/[.+?^$(){}|[\]\\]/g, '\\$&');
  const toRegex = (glob) => {
    const body = glob
      .split(/(\*\*|\*)/)
      .map((part) => (part === '**' ? '.*' : part === '*' ? '[^/]*' : escape(part)))
      .join('');
    return new RegExp(`^${body}$`);
  };
  const full = (p) => (p.startsWith('refs/') ? p : `refs/remotes/${p}`);
  const include = [];
  const exclude = [];
  for (const raw of rules) {
    const r = raw.trim();
    if (!r) continue;
    if (r.startsWith('!')) exclude.push(toRegex(full(r.slice(1).trim())));
    else include.push(toRegex(full(r)));
  }
  return { include, exclude };
}

function checkRules(rules) {
  if (rules == null) return [];
  if (!Array.isArray(rules) || rules.length > 100) throw new Error('Invalid base branch rules');
  for (const r of rules)
    if (typeof r !== 'string' || /[\0\n\r]/.test(r)) throw new Error(`Invalid base branch rule: ${r}`);
  return rules;
}

// The refs that may be a base branch: by default every remote branch,
// or every local branch in a repository without remotes; never
// the current branch or a symbolic ref like origin/HEAD. The branch's copy on
// a remote (origin/feature for feature) is kept apart as `upstream`: it is
// the last resort, so every branch has something to be checked against.
async function baseCandidates(repo, branch, rules) {
  const out = await git(repo, [
    'for-each-ref',
    '--format=%(refname)%1f%(objectname)%1f%(symref)%1f%(upstream)',
    'refs/heads',
    'refs/remotes',
  ]);
  const refs = out
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [ref, oid, symref, upstream] = l.split('\x1f');
      return { ref, oid, symref, upstream };
    });
  // A branch tracking origin/main (not origin/<itself>) is meant to merge
  // there, so that upstream stays an ordinary candidate.
  const own = refs.find((r) => r.ref === `refs/heads/${branch}`)?.upstream;
  const sameBranch = own && own.replace(/^refs\/remotes\/[^/]+\//, '') === branch ? own : null;
  const { include, exclude } = ruleMatcher(rules);
  const allowed = (r) =>
    !exclude.some((re) => re.test(r.ref)) && (!include.length || include.some((re) => re.test(r.ref)));
  const hasRemotes = refs.some((r) => !r.symref && r.ref.startsWith('refs/remotes/'));
  const inScope = (r) => include.length || r.ref.startsWith(hasRemotes ? 'refs/remotes/' : 'refs/heads/');
  const list = refs.filter(
    (r) => !r.symref && r.ref !== `refs/heads/${branch}` && r.ref !== sameBranch && inScope(r) && allowed(r),
  );
  const upstream = sameBranch ? (refs.find((r) => r.ref === sameBranch && allowed(r)) ?? null) : null;
  return { all: refs, list, upstream };
}

// The branch the current one will most likely be merged into. First
// trust the reflog's "branch: Created from X" (unless the branch was reset
// since), then git's own guess, `%(is-base:HEAD)`, then the remote's default
// branch. The default branch itself (main) and any branch left without a
// target are compared with their upstream: a pull that would conflict.
async function detectBase(repo, branch, headSha, rules) {
  const { all, list, upstream } = await baseCandidates(repo, branch, rules);
  const fromUpstream = () => (upstream ? { ...upstream, source: 'upstream' } : null);
  const byRef = new Map(list.map((r) => [r.ref, r]));

  // main / master (or whatever origin/HEAD names) has no branch to merge into.
  const remoteHead = all.find((r) => r.symref && r.symref === upstream?.ref);
  if (remoteHead || /^(main|master)$/.test(branch)) return fromUpstream();
  if (!list.length) return fromUpstream();

  const reflog = await git(repo, ['log', '-g', '--format=%gs', `refs/heads/${branch}`], { okCodes: [0, 128] });
  const created = /^branch: Created from (.+)$/m.exec(reflog)?.[1]?.trim();
  if (created && created !== 'HEAD' && !/^(reset: moving to|branch: Reset to) /m.test(reflog)) {
    // A local start point counts through its upstream.
    const local = all.find((r) => r.ref === `refs/heads/${created}`);
    const tries = [local?.upstream, `refs/remotes/${created}`, `refs/heads/${created}`, created];
    const hit = tries.find((t) => t && byRef.has(t));
    if (hit) return { ...byRef.get(hit), source: 'reflog' };
  }

  try {
    const out = await git(repo, [
      'for-each-ref',
      `--format=%(refname)%1f%(is-base:${headSha})`,
      '--no-contains',
      headSha,
      ...list.map((r) => r.ref),
    ]);
    const line = out.split('\n').find((l) => l.split('\x1f')[1]?.trim());
    if (line) return { ...byRef.get(line.split('\x1f')[0]), source: 'is-base' };
  } catch {
    // git older than 2.48 has no %(is-base); use the default branch below.
  }

  // The remote's default branch (origin/HEAD), else main / master.
  const head = all.find((r) => r.symref && byRef.has(r.symref));
  const fallback = head ? byRef.get(head.symref) : list.find((r) => /\/(main|master)$/.test(r.ref));
  return fallback ? { ...fallback, source: 'default' } : fromUpstream();
}

const shortRef = (ref) => ref.replace(/^refs\/(heads|remotes)\//, '');

// --- operations exposed to the renderer ---------------------------------

// The commits the graph walks. `view.hide` leaves branches out; `view.solo`
// shows only those branches (and HEAD). Both take full ref names.
async function graphRevs(repo, view = {}) {
  const refname = (r) => {
    if (typeof r !== 'string' || !/^refs\/(heads|remotes)\/[^\0\n\r]+$/.test(r)) throw new Error(`Invalid ref: ${r}`);
    return r;
  };
  const solo = (view.solo ?? []).map(refname);
  const hide = (view.hide ?? []).map(refname);
  // A stash enters the graph as its index commit (the
  // stash's second parent, whose only parent is the commit the stash was
  // made on), so the walk reaches stash bases no branch points at any more.
  const stashIndexes = solo.length
    ? []
    : (await git(repo, ['log', '-g', '--format=%P', 'refs/stash'], { okCodes: [0, 128] }))
        .split('\n')
        .map((l) => l.split(' ')[1])
        .filter(Boolean);
  const which = solo.length
    ? [...solo, 'HEAD']
    : ['--exclude=refs/stash', ...hide.map((r) => `--exclude=${r}`), '--all', ...stashIndexes];
  return { which, stashIndexes };
}

// Leading/trailing whitespace changes left out of a diff
// ("Ignore Leading/Trailing Whitespace").
const wsArgs = (ignoreWs) => (ignoreWs ? ['--ignore-space-change'] : []);
const unifiedArg = (context) => `-U${Math.max(0, Math.min(Number(context) || 3, 1e6))}`;
// Files shown whole in the File View and edited in the app.
const FILE_TEXT_LIMIT = 2 * 1024 * 1024;

const ops = {
  // The graph's commits (see graphRevs for `view`).
  async log(repo, limit = 3000, view = {}) {
    const { which, stashIndexes } = await graphRevs(repo, view);
    const out = await git(repo, [
      // limit 0 loads every commit (Preferences > General > Show All Commits).
      // The graph is in commit-date order, children before parents.
      'log',
      ...which,
      '--date-order',
      ...(Number(limit) === 0 ? [] : [`--max-count=${Math.max(1, Number(limit) || 3000)}`]),
      '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%ct%x1f%s%x1f%b%x1e',
      '--',
    ]);
    const indexes = new Set(stashIndexes);
    return out
      .split('\x1e')
      .map((s) => s.replace(/^\n/, ''))
      .filter(Boolean)
      .map((rec) => {
        const [hash, parents, author, email, time, subject, body = ''] = rec.split('\x1f');
        const description =
          body
            .split('\n')
            .map((l) => l.trim())
            .find(Boolean) ?? '';
        const c = {
          sha: hash,
          parents: parents ? parents.split(' ') : [],
          author,
          email,
          time: Number(time),
          subject,
          description,
        };
        if (indexes.has(hash)) c.stashIndex = true;
        return c;
      });
  },

  // The graph's Changes column: files changed and lines added / deleted per
  // commit, against its first parent (a stash against the commit it was made
  // on). Binary files count as changed with no lines.
  async commitStats(repo, shas) {
    const list = [
      ...new Set((Array.isArray(shas) ? shas : []).filter((s) => typeof s === 'string' && /^[0-9a-f]{40,64}$/.test(s))),
    ].slice(0, 500);
    if (!list.length) return {};
    const walk = (revs) =>
      git(
        repo,
        ['log', '--stdin', '--no-walk=unsorted', '--numstat', '--diff-merges=first-parent', '--format=%x1e%H', '--'],
        { input: `${revs.join('\n')}\n` },
      );
    // A commit that is gone (history rewritten since the graph loaded) fails
    // the whole walk; walk again without it.
    const out = await walk(list).catch(async () => {
      const known = await git(repo, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], {
        input: `${list.join('\n')}\n`,
      });
      const commits = known
        .split('\n')
        .filter((l) => l.endsWith(' commit'))
        .map((l) => l.split(' ')[0]);
      return commits.length ? walk(commits) : '';
    });
    const stats = {};
    for (const rec of out.split('\x1e').filter(Boolean)) {
      const [hash, ...lines] = rec.split('\n');
      const s = { files: 0, additions: 0, deletions: 0 };
      for (const line of lines) {
        const m = /^(\d+|-)\t(\d+|-)\t/.exec(line);
        if (!m) continue;
        s.files++;
        s.additions += Number(m[1]) || 0;
        s.deletions += Number(m[2]) || 0;
      }
      stats[hash.trim()] = s;
    }
    return stats;
  },

  // "Smart Branch Visibility": the branches worth showing next to the
  // checked-out one (full ref names). That is the branch and its upstream,
  // plus its base: the target of its open pull request (`prBase`), else the
  // branch it was created from, else the default branch with the local
  // branches tracking it. Empty on a detached HEAD.
  async smartBranches(repo, prBase) {
    const head = (await git(repo, ['symbolic-ref', '--quiet', 'HEAD'], { okCodes: [0, 1] })).trim();
    if (!head.startsWith('refs/heads/')) return [];
    const [out, remotes] = await Promise.all([
      git(repo, ['for-each-ref', '--format=%(refname)%1f%(upstream)%1f%(symref)', 'refs/heads', 'refs/remotes']),
      ops.remotes(repo),
    ]);
    const upstream = new Map();
    for (const line of out.split('\n').filter(Boolean)) {
      const [ref, up, symref] = line.split('\x1f');
      if (!symref) upstream.set(ref, up);
    }
    const names = remotes.map((r) => r.name).sort((a, b) => b.length - a.length);
    // refs/remotes/<remote>/<branch> -> [remote, branch]
    const split = (ref) => {
      const rest = ref.slice('refs/remotes/'.length);
      const remote = names.find((n) => rest.startsWith(`${n}/`));
      return remote ? [remote, rest.slice(remote.length + 1)] : [null, rest];
    };
    const isRemote = (ref) => ref?.startsWith('refs/remotes/');
    const headRemote = isRemote(upstream.get(head)) ? split(upstream.get(head))[0] : null;
    // A branch name to a ref: `<remote>/<name>`, else the local branch (or
    // the head's remote's branch), else any branch of that name.
    const resolve = (name) => {
      if (!name) return null;
      if (upstream.has(`refs/remotes/${name}`)) return `refs/remotes/${name}`;
      let local = null;
      let remote = null;
      for (const ref of upstream.keys()) {
        if (isRemote(ref)) {
          const [r, branch] = split(ref);
          if (branch !== name) continue;
          if (headRemote && r === headRemote) return ref;
          remote ??= ref;
        } else if (ref === `refs/heads/${name}`) {
          if (!headRemote) return ref;
          local = ref;
        }
      }
      return local ?? remote;
    };

    let base = prBase ? resolve(prBase) : null;
    if (!base) {
      const reflog = await git(repo, ['log', '-g', '--format=%gs', head], { okCodes: [0, 128] });
      const created = /^branch: Created from (.+)$/m.exec(reflog)?.[1]?.trim();
      base = [`refs/heads/${created}`, `refs/remotes/${created}`].find((r) => created && upstream.has(r)) ?? null;
    }
    if (base === head) base = null;

    const shown = new Set();
    const add = (ref) => {
      if (ref && upstream.has(ref)) shown.add(ref);
    };
    // A local branch counts through its upstream; one without stands for itself.
    const addBranch = (ref) => {
      if (upstream.get(ref)) add(upstream.get(ref));
      else add(ref);
    };
    add(head);
    add(upstream.get(head));
    if (base) {
      if (isRemote(base)) add(base);
      else addBranch(base);
      return [...shown];
    }

    // The default branch: the remote's (origin's first), then
    // init.defaultBranch, then main or master.
    const target = async (remote) =>
      (await git(repo, ['symbolic-ref', '--quiet', `refs/remotes/${remote}/HEAD`], { okCodes: [0, 1, 128] })).trim();
    const remote = remotes.find((x) => x.name === 'origin') ?? remotes[0];
    let def = remote ? await target(remote.name) : '';
    if (!def) {
      const configured = (await git(repo, ['config', '--get', 'init.defaultBranch'], { okCodes: [0, 1] })).trim();
      def = [configured, 'main', 'master'].map((n) => n && `refs/heads/${n}`).find((r) => r && upstream.has(r)) ?? '';
    }
    if (!def) return [...shown];
    const defRef = upstream.has(def) ? def : resolve(def.replace(/^refs\/(heads|remotes)\//, ''));
    if (isRemote(defRef)) {
      add(defRef);
      for (const [ref, up] of upstream) if (up === defRef) add(ref);
    } else if (defRef) {
      add(defRef);
      add(upstream.get(defRef));
    }
    return [...shown];
  },

  async remotes(repo) {
    const out = await git(repo, ['remote', '-v']);
    const map = new Map();
    for (const line of out.split('\n')) {
      const m = /^(\S+)\t(\S+) \((fetch|push)\)$/.exec(line);
      if (!m) continue;
      if (!map.has(m[1])) map.set(m[1], { name: m[1], url: m[2] });
      // The push URL: set only when it differs from the fetch URL.
      if (m[3] === 'push' && m[2] !== map.get(m[1]).url) map.get(m[1]).pushUrl = m[2];
    }
    return [...map.values()];
  },

  async refs(repo) {
    const remotes = await ops.remotes(repo);
    const names = remotes.map((r) => r.name).sort((a, b) => b.length - a.length);
    const out = await git(repo, [
      'for-each-ref',
      '--format=%(refname)%1f%(objectname)%1f%(*objectname)%1f%(upstream:short)%1f%(upstream:track,nobracket)%1f%(HEAD)',
      'refs/heads',
      'refs/remotes',
      'refs/tags',
    ]);
    const res = { local: [], remote: [], tags: [], remotes };
    for (const line of out.split('\n')) {
      if (!line) continue;
      const [refname, oid, peeled, upstream, track, head] = line.split('\x1f');
      if (refname.startsWith('refs/heads/')) {
        res.local.push({ name: refname.slice(11), sha: oid, upstream, track, current: head === '*' });
      } else if (refname.startsWith('refs/tags/')) {
        res.tags.push({ name: refname.slice(10), sha: peeled || oid, annotated: !!peeled });
      } else {
        const short = refname.slice(13);
        if (short.endsWith('/HEAD')) continue;
        const remote = names.find((r) => short.startsWith(r + '/')) ?? short.split('/')[0];
        res.remote.push({ name: short, remote, branch: short.slice(remote.length + 1), sha: oid });
      }
    }
    return res;
  },

  async status(repo) {
    const out = await git(repo, ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all']);
    const parts = out.split('\0');
    const res = {
      branch: null,
      oid: null,
      upstream: null,
      ahead: 0,
      behind: 0,
      staged: [],
      unstaged: [],
      untracked: [],
      conflicted: [],
      operation: null,
    };
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p) continue;
      if (p.startsWith('# ')) {
        const [, key, ...rest] = p.split(' ');
        const val = rest.join(' ');
        if (key === 'branch.oid') res.oid = val === '(initial)' ? null : val;
        else if (key === 'branch.head') res.branch = val === '(detached)' ? null : val;
        else if (key === 'branch.upstream') res.upstream = val;
        else if (key === 'branch.ab') {
          const m = /\+(\d+) -(\d+)/.exec(val);
          if (m) {
            res.ahead = Number(m[1]);
            res.behind = Number(m[2]);
          }
        }
      } else if (p[0] === '1' || p[0] === '2') {
        const fields = p.split(' ');
        const xy = fields[1];
        const file = fields.slice(p[0] === '1' ? 8 : 9).join(' ');
        const orig = p[0] === '2' ? parts[++i] : undefined;
        if (xy[0] !== '.') res.staged.push({ path: file, status: xy[0], orig });
        if (xy[1] !== '.') res.unstaged.push({ path: file, status: xy[1] });
      } else if (p[0] === 'u') {
        const fields = p.split(' ');
        res.conflicted.push({ path: fields.slice(10).join(' '), status: 'U', kind: fields[1] });
      } else if (p[0] === '?') {
        res.untracked.push({ path: p.slice(2), status: '?' });
      }
    }
    Object.assign(res, await operationState(repo, res));
    res.shallow = (await git(repo, ['rev-parse', '--is-shallow-repository'])).trim() === 'true';
    // Files that were conflicted and have been marked resolved, so they can
    // be marked conflicted again (git's resolve-undo record).
    res.resolved = [];
    if (res.operation) {
      const undo = await git(repo, ['ls-files', '--resolve-undo', '-z']);
      res.resolved = [
        ...new Set(
          undo
            .split('\0')
            .filter(Boolean)
            .map((l) => l.slice(l.indexOf('\t') + 1)),
        ),
      ];
    }
    return res;
  },

  // Submodules: { path, sha, state: 'ok' | 'uninitialized' | 'changed' | 'conflict' }
  async submodules(repo) {
    const out = await git(repo, ['submodule', 'status'], { okCodes: [0, 1, 128] }).catch(() => '');
    return out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const m = /^([ +\-U])([0-9a-f]+) (.+?)(?: \(.*\))?$/.exec(l);
        if (!m) return null;
        return {
          path: m[3],
          sha: m[2],
          state: { ' ': 'ok', '-': 'uninitialized', '+': 'changed', U: 'conflict' }[m[1]],
        };
      })
      .filter(Boolean);
  },

  // One submodule in detail, for its panel: name and URL from .gitmodules,
  // the commit HEAD records (`recorded`), the one checked out (`head`), and
  // what state it is in. `isNew`: not in HEAD yet; `isDeleted`: its folder is
  // gone; `isOutOfSync`: a different commit is checked out; `isDirty`:
  // uncommitted changes inside it.
  async submoduleInfo(repo, sub) {
    const p = files([sub])[0];
    const dir = inside(repo, p);
    const found = (await ops.submodules(repo)).find((m) => m.path === p);
    if (!found) throw new Error(`There is no submodule at ${p}`);
    const config = await git(repo, ['config', '-f', '.gitmodules', '--get-regexp', '^submodule\\..*\\.(path|url)$'], {
      okCodes: [0, 1],
    }).catch(() => '');
    const entries = {};
    for (const line of config.split('\n')) {
      const m = /^submodule\.(.+)\.(path|url) (.*)$/.exec(line);
      if (m) (entries[m[1]] ??= {})[m[2]] = m[3];
    }
    const [subName, entry] = Object.entries(entries).find(([, e]) => e.path === p) ?? [p, {}];
    const treeSha = async (args) =>
      (/\b160000 commit ([0-9a-f]+)\t/.exec(await git(repo, args, { okCodes: [0, 128] })) ?? [])[1] ?? null;
    const recorded = await treeSha(['ls-tree', 'HEAD', '--', p]);
    const indexed = (/^160000 ([0-9a-f]+) /m.exec(await git(repo, ['ls-files', '-s', '--', p])) ?? [])[1] ?? null;
    const exists = await fs.stat(dir).then(
      (s) => s.isDirectory(),
      () => false,
    );
    const initialized =
      exists &&
      found.state !== 'uninitialized' &&
      (await fs.stat(path.join(dir, '.git')).then(
        () => true,
        () => false,
      ));
    const head = initialized
      ? (await git(dir, ['rev-parse', '-q', '--verify', 'HEAD'], { okCodes: [0, 1] })).trim() || null
      : null;
    const dirty = initialized && (await git(dir, ['status', '--porcelain'])).trim() !== '';
    const commit = async (id) => {
      if (!id || !initialized) return null;
      const out = (await git(dir, ['log', '-1', '--format=%H%x1f%s%x1f%ct', id, '--'], { okCodes: [0, 128] })).trim();
      if (!out) return { sha: id, subject: null, time: null };
      const [hash, subject, time] = out.split('\x1f');
      return { sha: hash, subject, time: Number(time) };
    };
    return {
      path: p,
      name: subName,
      url: entry.url ?? '',
      recorded,
      indexed,
      head,
      isNew: !recorded,
      isUninitialized: !initialized,
      isDeleted: !exists,
      isOutOfSync: Boolean(initialized && recorded && head !== recorded),
      isDirty: dirty,
      headCommit: await commit(head),
      recordedCommit: recorded && recorded !== head ? await commit(recorded) : null,
    };
  },

  // "Edit Submodule": point it at another URL (.gitmodules and its config).
  submoduleSetUrl(repo, sub, url) {
    if (typeof url !== 'string' || !url.trim() || url.trim().startsWith('-') || /[\0\n\r]/.test(url))
      throw new Error('Enter a URL');
    return git(repo, ['submodule', 'set-url', '--', files([sub])[0], url.trim()]);
  },

  // "Discard Submodule Changes": back to the commit HEAD records, with
  // its uncommitted changes and untracked files gone. A deleted folder comes back.
  async submoduleReset(repo, sub) {
    const p = files([sub])[0];
    const recorded = (/\b160000 commit ([0-9a-f]+)\t/.exec(
      await git(repo, ['ls-tree', 'HEAD', '--', p], { okCodes: [0, 128] }),
    ) ?? [])[1];
    if (recorded) await git(repo, ['reset', '-q', '--', p]);
    await git(repo, ['submodule', 'update', '--init', '--force', '--', p]);
    await git(inside(repo, p), ['clean', '-fdq']);
  },

  // "Commit Changes": record the submodule's checked-out commit (and
  // .gitmodules), with `message` (the pending summary, if any) above the
  // "Updated submodule <name>" line.
  async submoduleCommit(repo, sub, message = '') {
    const info = await ops.submoduleInfo(repo, sub);
    await git(repo, ['add', '--', '.gitmodules', info.path]);
    const line = `${info.isNew ? 'Added' : 'Updated'} submodule ${info.name}`;
    return ops.commit(repo, `${String(message ?? '').trim()}\n${line}`.trim());
  },

  // "Delete this submodule": its folder, .gitmodules entry, config and
  // .git/modules copy. `commit` also commits the removal (only that).
  async submoduleRemove(repo, sub, commit) {
    const info = await ops.submoduleInfo(repo, sub);
    await git(repo, ['rm', '-q', '-f', '--', info.path]);
    await git(repo, ['config', '--remove-section', `submodule.${info.name}`], { okCodes: [0, 128] });
    const modules = (await git(repo, ['rev-parse', '--git-path', `modules/${info.name}`])).trim();
    const full = path.resolve(repo, modules);
    if (full.includes(`${path.sep}modules${path.sep}`)) await fs.rm(full, { recursive: true, force: true });
    if (commit)
      await git(repo, [
        'commit',
        '-q',
        '-m',
        `Removed submodule ${info.name}`,
        '--only',
        '--',
        '.gitmodules',
        info.path,
      ]);
  },

  // Init and check out submodules at the commits this repository records.
  submoduleUpdate(repo, list) {
    return git(repo, ['submodule', 'update', '--init', '--recursive', ...(list?.length ? ['--', ...files(list)] : [])]);
  },

  // Worktrees: the main one first. { path, sha, branch, detached, locked, main }
  async worktrees(repo) {
    const out = await git(repo, ['worktree', 'list', '--porcelain']);
    return out
      .split('\n\n')
      .filter((b) => b.trim())
      .map((block, i) => {
        const w = { main: i === 0, branch: null, detached: false, locked: false };
        for (const line of block.split('\n')) {
          const [key, ...rest] = line.split(' ');
          const val = rest.join(' ');
          if (key === 'worktree') w.path = val;
          else if (key === 'HEAD') w.sha = val;
          else if (key === 'branch') w.branch = val.replace(/^refs\/heads\//, '');
          else if (key === 'detached') w.detached = true;
          else if (key === 'locked') {
            w.locked = true;
            if (val) w.lockReason = val;
          } else if (key === 'prunable') w.prunable = true;
          else if (key === 'bare') w.bare = true;
        }
        return w;
      });
  },

  // A new worktree at `dir` with `branch` checked out; `create` makes the
  // branch first, starting at `start`.
  async addWorktree(repo, dir, branch, create, start) {
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('Choose a folder for the worktree');
    name(branch);
    return create
      ? git(repo, ['worktree', 'add', '-b', branch, '--', dir, ...(start ? [sha(start)] : [])])
      : git(repo, ['worktree', 'add', '--', dir, branch]);
  },

  async removeWorktree(repo, dir, force) {
    const known = (await ops.worktrees(repo)).find((w) => w.path === dir && !w.main);
    if (!known) throw new Error(`Not a linked worktree of this repository: ${dir}`);
    // A locked worktree takes --force twice.
    return git(repo, [
      'worktree',
      'remove',
      ...(force ? ['--force'] : []),
      ...(force && known.locked ? ['--force'] : []),
      '--',
      dir,
    ]);
  },

  // "Lock this worktree" (so prune leaves it alone, say on a removable
  // drive), with an optional reason; and "Unlock this worktree".
  async lockWorktree(repo, dir, reason) {
    const known = (await ops.worktrees(repo)).find((w) => w.path === dir && !w.main);
    if (!known) throw new Error(`Not a linked worktree of this repository: ${dir}`);
    const why = typeof reason === 'string' ? reason.replace(/[\0\r\n]+/g, ' ').trim() : '';
    return git(repo, ['worktree', 'lock', ...(why ? ['--reason', why] : []), '--', dir]);
  },
  async unlockWorktree(repo, dir) {
    const known = (await ops.worktrees(repo)).find((w) => w.path === dir && !w.main);
    if (!known) throw new Error(`Not a linked worktree of this repository: ${dir}`);
    return git(repo, ['worktree', 'unlock', '--', dir]);
  },

  // "Prune worktrees": forget worktrees whose folders are gone.
  pruneWorktrees(repo) {
    return git(repo, ['worktree', 'prune']);
  },

  // --- Git LFS ---
  // Tracking is a `.gitattributes` line (what `git lfs track` writes), so it
  // works without git-lfs; downloading files needs the git-lfs binary.
  async lfsInfo(repo) {
    const version = (await git(repo, ['lfs', 'version']).catch(() => '')).trim();
    const attrs = await fs.readFile(path.join(repo, '.gitattributes'), 'utf8').catch(() => '');
    const patterns = attrs
      .split(/\r?\n/)
      .filter((l) => /(^|\s)filter=lfs(\s|$)/.test(l))
      .map((l) => l.trim().split(/\s+/)[0]);
    // Initialized here: `git lfs install` put its hooks in this repository.
    const hooks = path.resolve(
      repo,
      (await git(repo, ['rev-parse', '--git-path', 'hooks']).catch(() => '')).trim() || '.git/hooks',
    );
    const prePush = await fs.readFile(path.join(hooks, 'pre-push'), 'utf8').catch(() => '');
    return { installed: Boolean(version), version, patterns, initialized: /git[ -]lfs/.test(prePush) };
  },

  // Preferences > LFS > Initialize LFS on This Repo.
  async lfsInit(repo) {
    if (!(await ops.lfsInfo(repo)).installed)
      throw new Error('git-lfs is not installed. Install it from https://git-lfs.com first.');
    return git(repo, ['lfs', 'install', '--local']);
  },

  async lfsTrack(repo, pattern) {
    if (typeof pattern !== 'string' || !pattern.trim() || /[\s\0]/.test(pattern))
      throw new Error(`Invalid LFS pattern: ${pattern}`);
    const file = path.join(repo, '.gitattributes');
    const current = await fs.readFile(file, 'utf8').catch(() => '');
    if ((await ops.lfsInfo(repo)).patterns.includes(pattern)) return;
    const line = `${pattern} filter=lfs diff=lfs merge=lfs -text`;
    await fs.writeFile(file, `${current}${current && !current.endsWith('\n') ? '\n' : ''}${line}\n`);
  },

  async lfsUntrack(repo, pattern) {
    const file = path.join(repo, '.gitattributes');
    const current = await fs.readFile(file, 'utf8').catch(() => '');
    const kept = current
      .split('\n')
      .filter((l) => !(l.trim().split(/\s+/)[0] === pattern && /(^|\s)filter=lfs(\s|$)/.test(l)));
    await fs.writeFile(file, kept.join('\n'));
  },

  // Download the LFS files for the current checkout.
  async lfsPull(repo) {
    if (!(await ops.lfsInfo(repo)).installed) {
      throw new Error(
        'git-lfs is not installed, so LFS files stay as small pointer files. Install git-lfs (https://git-lfs.com), run "git lfs install" once, then pull again.',
      );
    }
    return git(repo, ['lfs', 'pull']);
  },

  // The LFS section's commands: 'fetch' (download, no checkout),
  // 'checkout' (fill in downloaded files), 'push' (every LFS file to the
  // default remote) and 'prune' (delete old local copies).
  async lfsCommand(repo, command) {
    if (!['fetch', 'checkout', 'push', 'prune'].includes(command)) throw new Error(`Unknown LFS command: ${command}`);
    if (!(await ops.lfsInfo(repo)).installed)
      throw new Error('git-lfs is not installed. Install it from https://git-lfs.com first.');
    if (command !== 'push') return git(repo, ['lfs', command]);
    const remotes = (await ops.remotes(repo)).map((r) => r.name);
    const remote = remotes.includes('origin') ? 'origin' : remotes[0];
    if (!remote) throw new Error('This repository has no remotes. Add one from the sidebar first.');
    return git(repo, ['lfs', 'push', '--all', name(remote)]);
  },

  // { initialized, master, develop, prefix: { feature, release, hotfix }, versionTag }
  async gitflowConfig(repo) {
    const out = await git(repo, ['config', '--get-regexp', '^gitflow\\.'], { okCodes: [0, 1] });
    const cfg = Object.fromEntries(
      out
        .split('\n')
        .filter(Boolean)
        .map((l) => [l.slice(0, l.indexOf(' ')), l.slice(l.indexOf(' ') + 1)]),
    );
    const master = cfg['gitflow.branch.master'] ?? '';
    const develop = cfg['gitflow.branch.develop'] ?? '';
    return {
      initialized: Boolean(master && develop),
      master,
      develop,
      prefix: Object.fromEntries(GITFLOW_KINDS.map((k) => [k, cfg[`gitflow.prefix.${k}`] ?? `${k}/`])),
      versionTag: cfg['gitflow.prefix.versiontag'] ?? '',
    };
  },

  // "Initialize Gitflow": record the branch names and prefixes, and create
  // the develop branch from main/master if it doesn't exist yet.
  async gitflowInit(repo, { master, develop, prefix = {}, versionTag = '' }) {
    await validBranch(repo, master, 'branch name');
    await validBranch(repo, develop, 'branch name');
    if (master === develop) throw new Error('The production and development branches must differ');
    if (!(await branchExists(repo, master)))
      throw new Error(`There is no branch named ${master}. Make a first commit, or pick an existing branch.`);
    for (const k of GITFLOW_KINDS) {
      const p = prefix[k] ?? `${k}/`;
      if (typeof p !== 'string' || !p || /[\s\0~^:?*[\\]/.test(p) || p.startsWith('-'))
        throw new Error(`Invalid ${k} prefix: ${p}`);
    }
    if (typeof versionTag !== 'string' || /[\s\0~^:?*[\\]/.test(versionTag))
      throw new Error(`Invalid version tag prefix: ${versionTag}`);
    if (!(await branchExists(repo, develop))) await git(repo, ['branch', '--no-track', develop, master]);
    await git(repo, ['config', 'gitflow.branch.master', master]);
    await git(repo, ['config', 'gitflow.branch.develop', develop]);
    for (const k of GITFLOW_KINDS) await git(repo, ['config', `gitflow.prefix.${k}`, prefix[k] ?? `${k}/`]);
    await git(repo, ['config', 'gitflow.prefix.versiontag', versionTag]);
  },

  // Features and releases start from develop, hotfixes from main/master,
  // support branches (long-lived, never finished) from main/master or `from`
  // (e.g. a release tag).
  async gitflowStart(repo, kind, label, from) {
    const cfg = await ops.gitflowConfig(repo);
    if (!cfg.initialized) throw new Error('Initialize Gitflow first');
    if (!GITFLOW_KINDS.includes(kind)) throw new Error(`Unknown Gitflow branch type: ${kind}`);
    const base =
      kind === 'support' && from ? name(from) : kind === 'hotfix' || kind === 'support' ? cfg.master : cfg.develop;
    if (!(await git(repo, ['rev-parse', '-q', '--verify', `${base}^{commit}`], { okCodes: [0, 1] })).trim()) {
      throw new Error(`${base} ${from ? 'does not exist' : 'branch is required'} to start ${kind}`);
    }
    const branch = await validBranch(repo, `${cfg.prefix[kind]}${String(label).trim()}`, `${kind} name`);
    // Local changes come along to the new branch (stashed around the switch if needed).
    await withAutoStash(repo, `Auto stash before starting ${branch}`, () => git(repo, ['switch', '-c', branch, base]));
    return branch;
  },

  // Finish a feature (merge into develop), or a release / hotfix (merge into
  // main/master, tag it, merge into develop). Every step can run again, so
  // after resolving a conflict, finishing again picks up where it stopped.
  async gitflowFinish(repo, kind, label, { keepBranch = false, rebase = false, tagMessage = '' } = {}) {
    const cfg = await ops.gitflowConfig(repo);
    if (!cfg.initialized) throw new Error('Initialize Gitflow first');
    if (!GITFLOW_KINDS.includes(kind)) throw new Error(`Unknown Gitflow branch type: ${kind}`);
    if (kind === 'support') throw new Error('Support branches are long-lived and are not finished');
    const branch = `${cfg.prefix[kind]}${label}`;
    name(branch);
    const Kind = kind[0].toUpperCase() + kind.slice(1);
    if (!(await branchExists(repo, branch))) throw new Error(`No ${kind} to finish`);
    const needs = [cfg.develop, ...(kind === 'feature' ? [] : [cfg.master])];
    const missing = [];
    for (const b of needs) if (!(await branchExists(repo, b))) missing.push(b);
    if (missing.length)
      throw new Error(
        `${missing.join(' and ')} branch${missing.length > 1 ? 'es are' : ' is'} required to finish ${kind}`,
      );
    const st = await ops.status(repo);
    if (st.operation)
      throw new Error(
        `Finish the ${st.operation} in progress first (commit or abort it), then finish the ${kind} again.`,
      );
    // Local changes are stashed around the finish, as for pull and merge.
    const stash = st.staged.length || st.unstaged.length ? `Auto stash before finishing ${branch}` : null;
    if (stash) await git(repo, ['stash', 'push', '--include-untracked', '-m', stash]);
    const mergeInto = async (target) => {
      await git(repo, ['switch', target]);
      await git(repo, ['merge', '--no-ff', '--no-edit', '-m', `Merge branch '${branch}' into ${target}`, branch]).catch(
        (e) => {
          e.message += `\n\nResolve the conflicts and commit the merge, then choose Finish ${Kind} again.`;
          throw e;
        },
      );
    };
    try {
      if (kind === 'feature') {
        if (rebase) await git(repo, ['rebase', cfg.develop, branch]);
        await mergeInto(cfg.develop);
      } else {
        await mergeInto(cfg.master);
        const tag = `${cfg.versionTag}${label}`;
        name(tag);
        if (!(await git(repo, ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { okCodes: [0, 1] })).trim()) {
          await git(repo, ['tag', '-a', tag, '-m', String(tagMessage).trim() || `${Kind} ${label}`, cfg.master]).catch(
            signHint,
          );
        }
        await mergeInto(cfg.develop);
      }
      if (!keepBranch) await git(repo, ['branch', '-d', branch]);
    } catch (e) {
      if (stash)
        e.message += `\n\nYour uncommitted changes were stashed as "${stash}". Pop that stash once you've finished.`;
      throw e;
    }
    if (stash) {
      await git(repo, ['stash', 'pop']).catch((e) => {
        throw new Error(
          `Finished, but reapplying your uncommitted changes caused conflicts. Resolve them; the changes are also kept in the stash.\n\n${e.message}`,
        );
      });
    }
  },

  // { enabled, cone, paths }: the folders (cone mode) or patterns a sparse
  // checkout includes.
  async sparseInfo(repo) {
    const bool = async (key) => (await git(repo, ['config', '--type=bool', '--get', key], { okCodes: [0, 1] })).trim();
    const enabled = (await bool('core.sparseCheckout')) === 'true';
    if (!enabled) return { enabled, cone: true, paths: [] };
    const cone = (await bool('core.sparseCheckoutCone')) !== 'false';
    const out = await git(repo, ['sparse-checkout', 'list'], { okCodes: [0, 128] }).catch(() => '');
    return { enabled, cone, paths: out.split('\n').filter(Boolean) };
  },

  // Enable or update a sparse checkout. In cone mode no folders leaves only
  // the root files; with `cone` false the entries are patterns.
  sparseSet(repo, list, cone = true) {
    return git(repo, ['sparse-checkout', 'set', coneFlag(cone), '--', ...sparsePaths(list, cone)]);
  },

  sparseReapply(repo) {
    return git(repo, ['sparse-checkout', 'reapply']);
  },

  // Turn sparse checkout off and bring back every file.
  sparseDisable(repo) {
    return git(repo, ['sparse-checkout', 'disable']);
  },

  // Turn a shallow clone into a full one.
  unshallow(repo) {
    return git(repo, ['fetch', '--unshallow']);
  },

  async stashes(repo) {
    const out = await git(repo, ['stash', 'list', '--format=%gd%x1f%H%x1f%ct%x1f%P%x1f%gs%x1f%B%x1e']);
    return out
      .split('\x1e')
      .map((r) => r.replace(/^\n/, ''))
      .filter(Boolean)
      .map((rec) => {
        const [ref, hash, time, parents, subject, full] = rec.split('\x1f');
        // The stash list flattens a multi-line message onto one line; while it
        // still matches the stash commit's message (it wasn't renamed), take
        // the first line as the message and the rest as its description.
        const lines = full.trimEnd().split('\n');
        const whole =
          lines
            .map((l) => l.trim())
            .filter(Boolean)
            .join(' ') === subject.trim();
        const message = whole ? lines[0] : subject;
        // The first parent is the commit the stash was made on. `name` drops
        // git's "On <branch>: " prefix.
        return {
          ref,
          sha: hash,
          time: Number(time),
          base: parents.split(' ')[0],
          index: parents.split(' ')[1],
          message,
          name: /^On [^:]+: (.*)$/.exec(message)?.[1] ?? message,
          body: whole ? lines.slice(1).join('\n').trim() : '',
        };
      });
  },

  // Would merging the current branch into its base branch conflict? Returns
  // the base (with how it was found), the files that would conflict, and how
  // far the two branches have diverged. `rules` are the repository's base
  // branch rules (see ruleMatcher).
  async conflictCheck(repo, rules) {
    checkRules(rules);
    const branch = (await git(repo, ['symbolic-ref', '-q', '--short', 'HEAD'], { okCodes: [0, 1] })).trim();
    if (!branch) return { branch: null, base: null };
    const headSha = (await git(repo, ['rev-parse', '-q', '--verify', 'HEAD^{commit}'], { okCodes: [0, 1] })).trim();
    if (!headSha) return { branch, base: null };
    const base = await detectBase(repo, branch, headSha, rules ?? []);
    if (!base) return { branch, headSha, base: null };
    const remote = base.ref.startsWith('refs/remotes/') ? shortRef(base.ref).split('/')[0] : null;
    const info = {
      branch,
      headSha,
      base: { ref: base.ref, name: shortRef(base.ref), sha: base.oid, remote, source: base.source },
    };
    try {
      // With --name-only -z: the merged tree, then each conflicted path.
      const out = await git(
        repo,
        ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', base.ref, headSha],
        { okCodes: [0, 1] },
      );
      info.conflicts = out.split('\0').slice(1).filter(Boolean);
    } catch (e) {
      // e.g. unrelated histories: nothing sensible to compare.
      return { ...info, conflicts: [], error: e.message.split('\n')[0] };
    }
    const [behind, ahead] = (await git(repo, ['rev-list', '--left-right', '--count', `${base.ref}...${headSha}`]))
      .trim()
      .split(/\s+/)
      .map(Number);
    return { ...info, behind, ahead };
  },

  // `context` > 3 is used by the inline view to show the whole file.
  fileDiff(repo, file, mode, context = 3, ignoreWs = false) {
    files([file]);
    const unified = unifiedArg(context);
    if (mode === 'untracked') {
      return git(repo, ['diff', '--no-color', '--no-ext-diff', unified, '--no-index', '--', '/dev/null', file], {
        okCodes: [0, 1],
        ...textOf(repo),
      });
    }
    return git(
      repo,
      [
        'diff',
        '--no-color',
        '--no-ext-diff',
        unified,
        ...wsArgs(ignoreWs),
        ...(mode === 'staged' ? ['--cached'] : []),
        '--',
        file,
      ],
      textOf(repo),
    );
  },

  // A whole version of a text file for the File View: `where` is 'worktree',
  // 'index' or a revision. Null when that version doesn't exist.
  async fileText(repo, where, file) {
    files([file]);
    let buf;
    try {
      if (where === 'worktree') buf = await fs.readFile(inside(repo, file));
      else buf = await git(repo, ['cat-file', 'blob', `${where === 'index' ? '' : rev(where)}:${file}`], { raw: true });
    } catch (e) {
      if (/Invalid revision|outside the repository/.test(e.message)) throw e;
      return null;
    }
    if (buf.length > FILE_TEXT_LIMIT) return { size: buf.length, tooLarge: true };
    if (buf.subarray(0, 8000).includes(0)) return { size: buf.length, binary: true };
    const enc = encodings.get(repo);
    return { size: buf.length, text: enc ? decodeText(buf, enc) : buf.toString('utf8') };
  },

  // Save a working-copy file edited in the app, keeping its line endings
  // (CRLF stays CRLF) and the repository's encoding.
  async saveFile(repo, file, text) {
    files([file]);
    const full = inside(repo, file);
    const before = await fs.readFile(full).catch(() => null);
    let out = String(text).replace(/\r\n/g, '\n');
    if (before?.includes('\r\n')) out = out.replace(/\n/g, '\r\n');
    await fs.writeFile(full, encodeText(out, encodings.get(repo)));
  },

  // "Create File": an empty file, with any missing folders.
  async createFile(repo, file) {
    files([file]);
    const full = inside(repo, file);
    if (file.endsWith('/') || file.endsWith(path.sep)) throw new Error('Enter a file name, not a folder');
    await fs.mkdir(path.dirname(full), { recursive: true });
    try {
      await fs.writeFile(full, '', { flag: 'wx' });
    } catch (e) {
      if (e.code === 'EEXIST') throw new Error(`${file} already exists`, { cause: e });
      throw e;
    }
  },

  // "Delete File": removes it from the working copy (a tracked
  // file then shows as deleted, to be committed).
  async deleteFile(repo, file) {
    files([file]);
    const full = inside(repo, file);
    const st = await fs.lstat(full);
    if (st.isDirectory()) throw new Error(`${file} is a folder`);
    await fs.unlink(full);
  },

  // One version of a file, for image and binary diffs: `where` is
  // 'worktree', 'index' or a revision. Null when that version doesn't exist.
  async fileBlob(repo, where, file) {
    files([file]);
    let buf;
    try {
      if (where === 'worktree') buf = await fs.readFile(inside(repo, file));
      else buf = await git(repo, ['cat-file', 'blob', `${where === 'index' ? '' : rev(where)}:${file}`], { raw: true });
    } catch (e) {
      if (/Invalid revision/.test(e.message)) throw e;
      return null;
    }
    return { size: buf.length, data: buf.length <= BLOB_PREVIEW ? buf.toString('base64') : null };
  },

  async commitInfo(repo, commit) {
    const [out, raw] = await Promise.all([
      git(repo, [
        'show',
        '-s',
        '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ce%x1f%ct%x1f%G?%x1f%GS%x1f%GK%x1f%GT%x1f%B',
        sha(commit),
      ]),
      git(repo, ['cat-file', 'commit', commit]),
    ]);
    const [hash, parents, author, email, time, committer, committerEmail, commitTime, check, signer, key, trust, body] =
      out.split('\x1f');
    // The signature itself is a "gpgsig" header; %G? says whether it checks out.
    const header = raw.slice(0, raw.indexOf('\n\n'));
    let signature = null;
    if (/^gpgsig(-sha256)? /m.test(header)) {
      const type = /BEGIN SSH SIGNATURE/.test(header) ? 'ssh' : 'gpg';
      const allowed =
        type === 'ssh' &&
        (await git(repo, ['config', '--get', 'gpg.ssh.allowedSignersFile'], { okCodes: [0, 1] })).trim();
      const message =
        VERIFICATION[check] ??
        (type === 'ssh' && !allowed
          ? 'gpg.ssh.allowedSignersFile needs to be configured and exist for ssh signature verification'
          : 'Verification failed for unknown reason');
      signature = {
        type,
        status: check,
        valid: check === 'G',
        signer,
        key,
        trust: trust === 'undefined' ? '' : trust,
        message,
      };
    }
    return {
      sha: hash,
      parents: parents ? parents.split(' ') : [],
      author,
      email,
      time: Number(time),
      committer,
      committerEmail,
      commitTime: Number(commitTime),
      message: body.replace(/\n+$/, ''),
      signature,
    };
  },

  async commitFiles(repo, commit) {
    const parents = await parentsOf(repo, commit);
    const out = parents.length
      ? await git(repo, ['diff', '--name-status', '-z', '-M', `${commit}^1`, commit])
      : await git(repo, ['diff-tree', '--root', '-r', '-M', '--no-commit-id', '--name-status', '-z', commit]);
    return parseNameStatus(out);
  },

  async commitFileDiff(repo, commit, file, orig, context = 3, ignoreWs = false) {
    const pathspec = orig ? files([orig, file]) : files([file]);
    const unified = unifiedArg(context);
    const parents = await parentsOf(repo, commit);
    if (!parents.length)
      return git(
        repo,
        ['show', '--no-color', '--no-ext-diff', unified, ...wsArgs(ignoreWs), '--format=', commit, '--', ...pathspec],
        textOf(repo),
      );
    return git(
      repo,
      [
        'diff',
        '--no-color',
        '--no-ext-diff',
        unified,
        ...wsArgs(ignoreWs),
        '-M',
        `${commit}^1`,
        commit,
        '--',
        ...pathspec,
      ],
      textOf(repo),
    );
  },

  // Several selected commits shown as one change: `from` (null: before the
  // first commit) to `to`.
  async rangeFiles(repo, from, to) {
    const base = from ? rev(from) : await emptyTree(repo);
    return parseNameStatus(await git(repo, ['diff', '--name-status', '-z', '-M', base, rev(to)]));
  },

  async rangeFileDiff(repo, from, to, file, orig, context = 3, ignoreWs = false) {
    const pathspec = orig ? files([orig, file]) : files([file]);
    const unified = unifiedArg(context);
    const base = from ? rev(from) : await emptyTree(repo);
    return git(
      repo,
      ['diff', '--no-color', '--no-ext-diff', unified, ...wsArgs(ignoreWs), '-M', base, rev(to), '--', ...pathspec],
      textOf(repo),
    );
  },

  // Where a pull request's head left its base (its changes are this to the
  // head), or null while either commit isn't in the repository.
  async mergeBase(repo, a, b) {
    const out = (await git(repo, ['merge-base', sha(a), sha(b)], { okCodes: [0, 1, 128] }).catch(() => '')).trim();
    return /^[0-9a-f]{40,64}$/.test(out) ? out : null;
  },

  stage(repo, list) {
    return git(repo, ['add', '--', ...files(list)]);
  },

  async unstage(repo, list) {
    if (await hasHead(repo)) return git(repo, ['restore', '--staged', '--', ...files(list)]);
    return git(repo, ['rm', '--cached', '-r', '-q', '--', ...files(list)]);
  },

  stageAll(repo) {
    return git(repo, ['add', '-A']);
  },

  async unstageAll(repo) {
    if (await hasHead(repo)) return git(repo, ['reset', '-q']);
    return git(repo, ['rm', '--cached', '-r', '-q', '--', '.']);
  },

  discard(repo, list, untracked) {
    if (untracked) return git(repo, ['clean', '-f', '-q', '--', ...files(list)]);
    return git(repo, ['restore', '--worktree', '--', ...files(list)]);
  },

  async discardAll(repo) {
    try {
      await git(repo, ['restore', '--worktree', '--', '.']);
    } catch (e) {
      if (!/did not match/.test(e.message)) throw e;
    }
    await git(repo, ['clean', '-f', '-d', '-q']);
  },

  applyPatch(repo, patch, { cached = true, reverse = false } = {}) {
    if (typeof patch !== 'string' || !patch) throw new Error('Empty patch');
    const args = ['apply', '--whitespace=nowarn', '--recount'];
    if (cached) args.push('--cached');
    if (reverse) args.push('--reverse');
    args.push('-');
    const enc = encodings.get(repo);
    return git(repo, args, { input: enc ? encodePatch(patch, enc) : patch });
  },

  // `noVerify` skips the pre-commit and commit-msg hooks. `sign` true/false
  // signs or doesn't, whatever commit.gpgsign says; undefined follows it.
  commit(repo, message, amend, noVerify, sign) {
    if (typeof message !== 'string' || !message.trim()) throw new Error('Enter a commit message');
    const signing = sign === true ? ['-S'] : sign === false ? ['--no-gpg-sign'] : [];
    return git(
      repo,
      ['commit', '-F', '-', ...(amend ? ['--amend'] : []), ...(noVerify ? ['--no-verify'] : []), ...signing],
      { input: message },
    ).catch(signHint);
  },

  // The signing settings in effect here (repository config wins over global),
  // or with `global` only the global ones.
  async signingConfig(repo, global) {
    const get = async (key, bool) =>
      (
        await git(repo, ['config', ...(global ? ['--global'] : []), ...(bool ? ['--type=bool'] : []), '--get', key], {
          okCodes: [0, 1],
        })
      ).trim();
    const v = Object.fromEntries(
      await Promise.all(Object.entries(SIGNING).map(async ([k, key]) => [k, await get(key, k.startsWith('sign'))])),
    );
    return {
      ...v,
      format: v.format || 'openpgp',
      signCommits: v.signCommits === 'true',
      signTags: v.signTags === 'true',
    };
  },

  // Save signing settings for every repository (`global`) or just this one.
  // Empty values are removed so git's defaults apply.
  async setSigningConfig(repo, values, global) {
    const where = global ? '--global' : '--local';
    if (values.format && !['openpgp', 'ssh', 'x509'].includes(values.format))
      throw new Error(`Unknown signing format: ${values.format}`);
    for (const [k, key] of Object.entries(SIGNING)) {
      if (!(k in values)) continue;
      const v = values[k];
      if (typeof v === 'boolean') await git(repo, ['config', where, '--type=bool', key, String(v)]);
      else if (typeof v === 'string' && v.trim() && !/[\n\0]/.test(v))
        await git(repo, ['config', where, key, v.trim()]);
      else await git(repo, ['config', where, '--unset', key], { okCodes: [0, 5] });
    }
  },

  // Keys to sign with: GPG secret keys, or SSH public key files in ~/.ssh.
  async signingKeys(repo, format) {
    if (format === 'ssh') {
      const dir = path.join(os.homedir(), '.ssh');
      const names = (await fs.readdir(dir).catch(() => [])).filter((f) => f.endsWith('.pub')).sort();
      return Promise.all(
        names.map(async (f) => {
          const comment = (await fs.readFile(path.join(dir, f), 'utf8').catch(() => ''))
            .trim()
            .split(/\s+/)
            .slice(2)
            .join(' ');
          return { id: path.join(dir, f), label: comment ? `${f} (${comment})` : f };
        }),
      );
    }
    const program = (await git(repo, ['config', '--get', 'gpg.program'], { okCodes: [0, 1] })).trim() || 'gpg';
    if (program.startsWith('-')) throw new Error(`Invalid GPG program: ${program}`);
    const out = await run(program, repo, ['--list-secret-keys', '--with-colons']).catch(() => '');
    const keys = [];
    for (const line of out.split('\n')) {
      const f = line.split(':');
      if (f[0] === 'sec')
        keys.push({ id: f[4], usable: !/[erd]/.test(f[1]), expires: Number(f[6]) || null, label: f[4] });
      else if (f[0] === 'uid' && keys.length && keys[keys.length - 1].label === keys[keys.length - 1].id) {
        keys[keys.length - 1].label = `${f[9]} (${keys[keys.length - 1].id})`;
      }
    }
    return keys.filter((k) => k.usable);
  },

  // "Generate new GPG Key": a 4096-bit key for the commit name
  // and email that expires in 2 years. Returns the new key ({ id, label }).
  async gpgGenerateKey(repo, passphrase = '') {
    if (typeof passphrase !== 'string' || /[\n\0]/.test(passphrase)) throw new Error('Invalid passphrase');
    const ident = /^(.*) <(.*)> \d+/.exec((await git(repo, ['var', 'GIT_COMMITTER_IDENT']).catch(() => '')).trim());
    if (!ident?.[1] || !ident[2]) throw new Error('Unable to generate GPG key: Profile name and email required');
    const program = (await ops.signingConfig(repo)).program || 'gpg';
    if (program.startsWith('-')) throw new Error(`Invalid GPG program: ${program}`);
    const before = new Set((await ops.signingKeys(repo, 'openpgp')).map((k) => k.id));
    // The passphrase goes through stdin, never the command line.
    await run(
      program,
      repo,
      [
        '--batch',
        '--yes',
        '--pinentry-mode',
        'loopback',
        '--passphrase-fd',
        '0',
        '--quick-gen-key',
        `${ident[1]} <${ident[2]}>`,
        'rsa4096',
        'sign',
        '2y',
      ],
      { input: `${passphrase}\n` },
    ).catch((e) => {
      throw new Error(`GPG Key Generation Failed\n\n${e.message}`);
    });
    const key = (await ops.signingKeys(repo, 'openpgp')).find((k) => !before.has(k.id));
    if (!key) throw new Error('GPG Key Generation Failed');
    return key;
  },

  // The public half of the signing key, to paste into GitHub or GitLab.
  async publicKey(repo) {
    const cfg = await ops.signingConfig(repo);
    if (cfg.format === 'ssh') {
      if (!cfg.key) throw new Error('A key is required for SSH signing.');
      if (cfg.key.startsWith('key::')) return cfg.key.slice(5);
      const file = cfg.key.replace(/^~(?=\/)/, os.homedir());
      return (await fs.readFile(file.endsWith('.pub') ? file : `${file}.pub`, 'utf8')).trim();
    }
    const program = cfg.program || 'gpg';
    const who = cfg.key || (await git(repo, ['config', '--get', 'user.email'], { okCodes: [0, 1] })).trim();
    if (!who || who.startsWith('-') || program.startsWith('-')) throw new Error('No GPG key configured');
    const text = await run(program, repo, ['--armor', '--export', who]);
    if (!text.trim()) throw new Error(`No public GPG key found for ${who}`);
    return text;
  },

  // Reword HEAD without touching whatever is staged.
  amendMessage(repo, message) {
    if (typeof message !== 'string' || !message.trim()) throw new Error('Enter a commit message');
    return git(repo, ['commit', '--amend', '--only', '-F', '-'], { input: message });
  },

  // Reword any commit on the checked-out branch (the click-to-edit
  // message). HEAD is amended; an older commit is reworded by replaying the
  // commits after it, which keep their trees. Returns the reworded commit's
  // new sha.
  async rewordCommit(repo, commit, message) {
    sha(commit);
    if (typeof message !== 'string' || !message.trim()) throw new Error('Enter a commit message');
    const head = (await git(repo, ['rev-parse', 'HEAD'])).trim();
    if (commit === head) {
      await ops.amendMessage(repo, message);
      return (await git(repo, ['rev-parse', 'HEAD'])).trim();
    }
    const base = (await git(repo, ['merge-base', commit, 'HEAD'], { okCodes: [0, 1] })).trim();
    if (base !== commit)
      throw new Error(
        'Only commits on the checked-out branch can be reworded. Check out a branch that contains it first.',
      );
    const parents = (await git(repo, ['rev-list', '--parents', '-n', '1', commit])).trim().split(' ').slice(1);
    if (parents.length > 1) throw new Error("A merge commit's message can't be edited here.");
    if (!parents.length)
      throw new Error("The repository's first commit can't be reworded unless it is the only commit on the branch.");
    const list = await ops.rebaseCommits(repo, parents[0]);
    if (list.some((c) => c.merge))
      throw new Error(
        'There are merge commits after this one; rewording it would flatten them. Use Interactive Rebase instead.',
      );
    const at = list.findIndex((c) => c.sha === commit);
    await ops.rebaseInteractive(
      repo,
      parents[0],
      list.map((c) => (c.sha === commit ? { sha: c.sha, action: 'reword', message } : { sha: c.sha, action: 'pick' })),
    );
    return (await git(repo, ['rev-parse', `HEAD~${list.length - 1 - at}`])).trim();
  },

  // "Regroup commits with AI", git side. The plan is the
  // commits' combined change as units (see changeUnits) plus their authors.
  async regroupPlan(repo, newest, oldest = newest) {
    const r = await regroupRange(repo, newest, oldest);
    const units = await changeUnits(repo, r.base, newest);
    if (!units.length) throw new Error('These commits make no changes, so there is nothing to regroup.');
    const authors = [];
    for (const c of r.commits) {
      const [nm, mail] = (await git(repo, ['log', '-1', '--format=%an%x1f%ae', c.sha])).trim().split('\x1f');
      const a = authors.find((x) => x.email === mail);
      if (a) a.count++;
      else authors.push({ name: nm, email: mail, count: 1 });
    }
    return {
      head: r.head,
      base: r.base,
      newest,
      oldest,
      messages: r.commits.map((c) => c.message),
      units: units.map(({ id, file, whole, text, added, removed }) => ({ id, file, whole, text, added, removed })),
      authors: authors.sort((a, b) => b.count - a.count),
    };
  },

  // Replace oldest..newest with `commits` (oldest first; each { message,
  // units: [id] }), then replay the commits after them. Every unit must be
  // used once, and the result must have exactly the old tree; commits are
  // built with plumbing and the branch moves only if HEAD is still `head`.
  async regroupApply(repo, { head, newest, oldest, commits }) {
    const r = await regroupRange(repo, newest, oldest);
    if (r.head !== sha(head))
      throw new Error('The branch changed since the commits were regrouped. Regroup them again.');
    const units = await changeUnits(repo, r.base, newest);
    const byId = new Map(units.map((u) => [u.id, u]));
    if (!Array.isArray(commits) || !commits.length) throw new Error('There are no commits to create.');
    const seen = new Set();
    for (const c of commits) {
      if (typeof c.message !== 'string' || !c.message.trim()) throw new Error('Every commit needs a message.');
      if (!Array.isArray(c.units) || !c.units.length) throw new Error(`"${c.message.split('\n')[0]}" has no changes.`);
      for (const id of c.units) {
        if (!byId.has(id) || seen.has(id))
          throw new Error('The changes in the plan no longer match these commits. Regroup them again.');
        seen.add(id);
      }
    }
    if (seen.size !== units.length) throw new Error('Some changes are not in any commit.');

    // Main author first; everyone else who wrote the commits as co-authors.
    const people = new Map();
    for (const c of r.commits) {
      const [nm, mail] = (await git(repo, ['log', '-1', '--format=%an%x1f%ae', c.sha])).trim().split('\x1f');
      people.set(mail, { name: nm, email: mail, count: (people.get(mail)?.count ?? 0) + 1 });
    }
    const [author, ...others] = [...people.values()].sort((a, b) => b.count - a.count);
    const authorEnv = { GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email };
    const withTrailers = (msg) => {
      const text = msg.trim();
      const extra = others.map((o) => `Co-authored-by: ${o.name} <${o.email}>`).filter((t) => !text.includes(t));
      return `${text}${extra.length ? `\n\n${extra.join('\n')}` : ''}\n`;
    };

    let parent = r.base;
    const used = [];
    for (const c of commits) {
      used.push(...c.units.map((id) => byId.get(id)));
      const tree = await treeWith(repo, r.base, used).catch((e) => {
        throw new Error(
          `The changes couldn't be put together in this order; try another order or Reset.\n\n${e.message}`,
        );
      });
      parent = (
        await git(repo, ['commit-tree', tree, '-p', parent, '-F', '-'], {
          input: withTrailers(c.message),
          env: authorEnv,
        })
      ).trim();
    }
    if (
      (await git(repo, ['rev-parse', `${parent}^{tree}`])).trim() !==
      (await git(repo, ['rev-parse', `${newest}^{tree}`])).trim()
    ) {
      throw new Error("The regrouped commits don't add up to the original change, so nothing was changed.");
    }
    // Later commits keep their trees, authors and messages on the new base.
    for (const c of r.after) {
      const [tree, an, ae, ad] = (
        await git(repo, ['log', '-1', '--format=%T%x1f%an%x1f%ae%x1f%ad', '--date=raw', c.sha])
      )
        .trim()
        .split('\x1f');
      const msg = await git(repo, ['log', '-1', '--format=%B', c.sha]);
      parent = (
        await git(repo, ['commit-tree', tree, '-p', parent, '-F', '-'], {
          input: msg,
          env: { GIT_AUTHOR_NAME: an, GIT_AUTHOR_EMAIL: ae, GIT_AUTHOR_DATE: ad },
        })
      ).trim();
    }
    await git(repo, ['update-ref', '-m', `regroup ${commits.length} commit(s) with AI`, 'HEAD', parent, r.head]);
    return parent;
  },

  async fileHistory(repo, file) {
    const out = await git(repo, [
      'log',
      '--follow',
      '--max-count=500',
      '--name-status',
      '--format=%x1e%H%x1f%an%x1f%ae%x1f%at%x1f%s',
      '--',
      ...files([file]),
    ]);
    return out
      .split('\x1e')
      .filter((r) => r.trim())
      .map((rec) => {
        const [head, ...rest] = rec.split('\n');
        const [hash, author, email, time, subject] = head.split('\x1f');
        const change = rest.find((l) => l.includes('\t'))?.split('\t') ?? [];
        const status = (change[0] ?? 'M')[0];
        const renamed = status === 'R' || status === 'C';
        return {
          sha: hash,
          author,
          email,
          time: Number(time),
          subject,
          status,
          path: (renamed ? change[2] : change[1]) ?? file,
          orig: renamed ? change[1] : undefined,
        };
      });
  },

  // Line-by-line authorship. `rev` blames a commit; omitted, the working copy.
  async blame(repo, file, rev) {
    const out = await git(
      repo,
      ['blame', '--porcelain', ...(rev ? [sha(rev)] : []), '--', ...files([file])],
      textOf(repo),
    );
    const commits = new Map();
    const lines = [];
    let current = null;
    for (const line of out.split('\n')) {
      const head = /^([0-9a-f]{40}) \d+ (\d+)/.exec(line);
      if (head) {
        if (!commits.has(head[1])) commits.set(head[1], { sha: head[1] });
        current = commits.get(head[1]);
        continue;
      }
      if (!current) continue;
      if (line.startsWith('\t')) lines.push({ sha: current.sha, text: line.slice(1) });
      else if (line.startsWith('author ')) current.author = line.slice(7);
      else if (line.startsWith('author-mail ')) current.email = line.slice(12).replace(/[<>]/g, '');
      else if (line.startsWith('author-time ')) current.time = Number(line.slice(12));
      else if (line.startsWith('summary ')) current.summary = line.slice(8);
    }
    return { lines, commits: Object.fromEntries(commits) };
  },

  async trackedFiles(repo) {
    return (await git(repo, ['ls-files', '-z'])).split('\0').filter(Boolean);
  },

  async lastMessage(repo) {
    return (await git(repo, ['log', '-1', '--format=%B'])).trim();
  },

  // What the AI gets for a commit message: the staged diff (or,
  // when amending, HEAD's changes plus the staged ones), the branch name, and
  // the last 5 messages on the main branch, overall and by the current user.
  // `amend` may also be a commit sha, to describe that commit.
  async aiCommitContext(repo, amend = false) {
    const head = await hasHead(repo);
    let base = [];
    if (amend === true && head) {
      const headSha = (await git(repo, ['rev-parse', 'HEAD'])).trim();
      base = [(await parentsOf(repo, headSha))[0] ?? (await emptyTree(repo))];
    }
    // `amend` as a sha describes that commit's own changes (rewording it).
    const diff =
      typeof amend === 'string'
        ? await git(repo, [
            'diff',
            '--no-color',
            '--no-ext-diff',
            (await parentsOf(repo, sha(amend)))[0] ?? (await emptyTree(repo)),
            amend,
          ])
        : await git(repo, ['diff', '--cached', '--no-color', '--no-ext-diff', ...base]);
    const branch = (await git(repo, ['branch', '--show-current']).catch(() => '')).trim();
    if (!head) return { diff, branch, repoMessages: [], authorMessages: [] };
    let main = 'HEAD';
    const originHead = (
      await git(repo, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { okCodes: [0, 1] })
    ).trim();
    if (originHead) main = originHead;
    else if (await branchExists(repo, 'main')) main = 'main';
    else if (await branchExists(repo, 'master')) main = 'master';
    const messages = async (extra) =>
      (await git(repo, ['log', '-5', '--no-merges', '--format=%B%x00', ...extra, main]))
        .split('\0')
        .map((m) => m.trim())
        .filter(Boolean);
    const email = (await git(repo, ['config', 'user.email'], { okCodes: [0, 1] })).trim();
    return {
      diff,
      branch,
      repoMessages: await messages([]),
      authorMessages: email ? await messages([`--author=<${email}>`]) : [],
    };
  },

  // Everything a stash would take: tracked changes against HEAD plus the
  // names of untracked files.
  async aiStashContext(repo) {
    const diff = (await hasHead(repo))
      ? await git(repo, ['diff', 'HEAD', '--no-color', '--no-ext-diff'])
      : await git(repo, ['diff', '--cached', '--no-color']);
    const untracked = (await git(repo, ['ls-files', '--others', '--exclude-standard'])).trim();
    return { diff: untracked ? `${diff}\nUntracked files:\n${untracked}\n` : diff };
  },

  async mergeMessage(repo) {
    const p = (await git(repo, ['rev-parse', '--git-path', 'MERGE_MSG'])).trim();
    try {
      const text = await fs.readFile(path.resolve(repo, p), 'utf8');
      return text
        .split('\n')
        .filter((l) => !l.startsWith('#'))
        .join('\n')
        .trim();
    } catch {
      return '';
    }
  },

  checkout(repo, branch) {
    return git(repo, ['switch', name(branch)]);
  },

  async checkoutRemote(repo, remoteBranch, localName) {
    name(remoteBranch);
    name(localName);
    const exists = (
      await git(repo, ['rev-parse', '-q', '--verify', `refs/heads/${localName}`], { okCodes: [0, 1] })
    ).trim();
    if (exists) return git(repo, ['switch', localName]);
    return git(repo, ['switch', '-c', localName, '--track', remoteBranch]);
  },

  checkoutDetached(repo, commit) {
    return git(repo, ['switch', '--detach', sha(commit)]);
  },

  async createBranch(repo, branch, start, checkout) {
    name(branch);
    await git(repo, ['check-ref-format', '--branch', branch]).catch(() => {
      throw new Error(`"${branch}" is not a valid branch name`);
    });
    const from = start ? [sha(start)] : [];
    return git(repo, checkout ? ['switch', '-c', branch, ...from] : ['branch', branch, ...from]);
  },

  renameBranch(repo, oldName, newName) {
    return git(repo, ['branch', '-m', name(oldName), name(newName)]);
  },

  deleteBranch(repo, branch, force) {
    return git(repo, ['branch', force ? '-D' : '-d', name(branch)]);
  },

  deleteRemoteBranch(repo, remote, branch) {
    return git(repo, ['push', name(remote), '--delete', name(branch)]);
  },

  // `squash` (Preferences > Commit > Merge Behavior): stage the branch's
  // changes without a merge commit; you commit them yourself. `noFf` always
  // makes a merge commit, as "Merge X into Y" does (the menu's
  // "Fast-forward" item is the other choice).
  merge(repo, ref, squash, noFf) {
    return git(repo, [
      'merge',
      ...(squash ? ['--squash'] : ['--no-edit', ...(noFf ? ['--no-ff'] : [])]),
      '--autostash',
      name(ref),
    ]).catch(autostashHint);
  },

  // Merge into a branch that isn't checked out: stash local
  // changes ("Auto stash before merge of ..."), check `into` out, merge, then
  // check the original branch out again and restore the changes. On a
  // conflict it stops on `into` and returns { conflict, back, stashed } so the
  // app can ask whether to stay and resolve it
  // (mergeIntoAbort goes back). A squash merge stays on `into`, staged, with
  // the changes left in the stash.
  async mergeInto(repo, ref, into, squash) {
    name(ref);
    name(into);
    const branch = (await git(repo, ['symbolic-ref', '-q', '--short', 'HEAD'], { okCodes: [0, 1] })).trim();
    const back = branch || (await git(repo, ['rev-parse', 'HEAD'])).trim();
    const message = `Auto stash before merge of "${ref}" and "${into}"`;
    const stashed = (await git(repo, ['status', '--porcelain'])).trim() ? message : null;
    if (stashed) await git(repo, ['stash', 'push', '--include-untracked', '-m', message]);
    const goBack = async () => {
      await git(repo, branch ? ['switch', branch] : ['switch', '--detach', back]);
      if (stashed) await git(repo, ['stash', 'pop']);
    };
    try {
      await git(repo, ['switch', into]);
    } catch (e) {
      if (stashed) await git(repo, ['stash', 'pop']).catch(() => {});
      throw e;
    }
    try {
      await git(repo, ['merge', ...(squash ? ['--squash'] : ['--no-edit', '--no-ff']), ref]);
    } catch (e) {
      const unmerged = (await git(repo, ['diff', '--name-only', '--diff-filter=U'])).trim();
      if (unmerged) return { conflict: true, back, stashed };
      await git(repo, ['merge', '--abort']).catch(() => {});
      await goBack().catch(() => {});
      throw e;
    }
    if (squash) return { squashed: true, back, stashed };
    await goBack();
    return { back, stashed: null };
  },

  // Cancelling the "Merge conflicts detected ..." prompt: abort the
  // merge, go back to the branch it started from and restore the changes.
  async mergeIntoAbort(repo, back, stashed) {
    await git(repo, ['merge', '--abort']).catch(() => git(repo, ['reset', '--hard', 'HEAD']));
    await git(repo, /^[0-9a-f]{40}$/.test(back) ? ['switch', '--detach', back] : ['switch', name(back)]);
    if (stashed) await git(repo, ['stash', 'pop']);
  },

  // Preferences > Git Hooks: core.hooksPath for this repository, the folder
  // git actually uses, and the hooks in it that will run.
  async hooksInfo(repo) {
    const configured = (await git(repo, ['config', '--local', '--get', 'core.hooksPath'], { okCodes: [0, 1] })).trim();
    const dir = path.resolve(repo, (await git(repo, ['rev-parse', '--git-path', 'hooks'])).trim());
    const names = await fs.readdir(dir).catch(() => []);
    const hooks = [];
    for (const n of names.sort()) {
      if (n.endsWith('.sample') || n.startsWith('.')) continue;
      const st = await fs.stat(path.join(dir, n)).catch(() => null);
      if (st?.isFile() && (process.platform === 'win32' || st.mode & 0o111)) hooks.push(n);
    }
    return { configured, dir, hooks };
  },

  setHooksPath(repo, dir) {
    const v = String(dir ?? '').trim();
    if (/[\0\n\r]/.test(v)) throw new Error('Invalid folder');
    if (!v) return git(repo, ['config', '--local', '--unset', 'core.hooksPath'], { okCodes: [0, 5] });
    return git(repo, ['config', '--local', 'core.hooksPath', v]);
  },

  abort(repo, kind) {
    if (!['merge', 'cherry-pick', 'revert', 'rebase'].includes(kind)) throw new Error(`Cannot abort ${kind}`);
    return git(repo, [kind, '--abort']);
  },

  // With `branch`, git checks it out first (a branch dropped onto another).
  // With `upstream`, only the commits after it move: "Rebase onto
  // X > N selected commits" (`git rebase --onto X <upstream> <branch>`).
  rebase(repo, onto, branch, upstream) {
    const from = upstream ? ['--onto', name(onto), sha(upstream)] : [name(onto)];
    return git(repo, ['rebase', '--autostash', ...from, ...(branch ? [name(branch)] : [])]).catch(autostashHint);
  },

  // `true` as the editor accepts each commit message unchanged.
  rebaseContinue(repo) {
    return git(repo, ['-c', 'core.editor=true', 'rebase', '--continue']);
  },

  // The commits an interactive rebase onto `base` would replay, oldest first.
  async rebaseCommits(repo, base, branch) {
    const tip = branch ? `refs/heads/${name(branch)}` : 'HEAD';
    const out = await git(repo, [
      'log',
      '--reverse',
      '--format=%H%x1f%P%x1f%an%x1f%s%x1f%B%x1e',
      `${sha(base)}..${tip}`,
    ]);
    return out
      .split('\x1e')
      .map((r) => r.replace(/^\n/, ''))
      .filter(Boolean)
      .map((rec) => {
        const [hash, parents, author, subject, body] = rec.split('\x1f');
        return { sha: hash, merge: parents.split(' ').length > 1, author, subject, message: body.replace(/\n+$/, '') };
      });
  },

  // Interactive rebase: `steps` (oldest first) are
  // { sha, action: pick | reword | squash | fixup | drop, message }. The todo
  // list is written for git; rewording runs `commit --amend` from the todo,
  // so no editor is ever needed.
  // With `onto`, the commits after `base` are replayed onto it instead
  // ("Interactive Rebase onto X > N selected commits").
  async rebaseInteractive(repo, base, steps, branch, onto) {
    sha(base);
    if (onto) sha(onto);
    if (!Array.isArray(steps) || !steps.length) throw new Error('Nothing to rebase');
    const dir = path.join(await gitDir(repo), 'octa-rebase');
    await fs.rm(dir, { recursive: true, force: true });
    await fs.mkdir(dir, { recursive: true });
    const todo = [];
    let kept = 0;
    for (const [i, s] of steps.entries()) {
      sha(s.sha);
      if (!['pick', 'reword', 'squash', 'fixup', 'drop'].includes(s.action))
        throw new Error(`Unknown rebase action: ${s.action}`);
      if ((s.action === 'squash' || s.action === 'fixup') && !kept) {
        throw new Error(
          'The oldest commit kept in the rebase cannot be squashed: there is no earlier commit to squash it into.',
        );
      }
      if (s.action !== 'drop') kept++;
      if (s.action === 'reword') {
        if (typeof s.message !== 'string' || !s.message.trim())
          throw new Error('Enter a message for every reworded commit');
        const msg = path.join(dir, `message-${i}`);
        await fs.writeFile(msg, s.message);
        todo.push(`pick ${s.sha}`, `exec git commit --amend --only --no-verify --allow-empty -F ${shq(msg)}`);
      } else {
        todo.push(`${s.action} ${s.sha}`);
      }
    }
    const file = path.join(dir, 'todo');
    await fs.writeFile(file, `${todo.join('\n')}\n`);
    const env = { GIT_SEQUENCE_EDITOR: `cp ${shq(file)}`, GIT_EDITOR: 'true' };
    return git(
      repo,
      ['rebase', '-i', '--autostash', ...(onto ? ['--onto', onto] : []), base, ...(branch ? [name(branch)] : [])],
      { env },
    ).catch(autostashHint);
  },

  // Drop the commit being replayed (e.g. its change is already applied).
  rebaseSkip(repo) {
    return git(repo, ['-c', 'core.editor=true', 'rebase', '--skip']);
  },

  fastForward(repo, ref) {
    return git(repo, ['merge', '--ff-only', '--autostash', name(ref)]);
  },

  // Fast-forward a branch that isn't checked out to `ref`; refuses anything
  // that isn't a fast-forward, as `merge --ff-only` does.
  async fastForwardBranch(repo, branch, ref) {
    const target = `refs/heads/${name(branch)}`;
    const old = (await git(repo, ['rev-parse', '--verify', target])).trim();
    const tip = (await git(repo, ['rev-parse', '--verify', `${name(ref)}^{commit}`])).trim();
    const ff = await git(repo, ['merge-base', '--is-ancestor', old, tip]).then(
      () => true,
      () => false,
    );
    if (!ff) throw new Error(`Cannot fast-forward ${branch} to ${ref}: ${branch} has commits that ${ref} doesn't.`);
    return git(repo, ['update-ref', '-m', `fast-forward: ${ref}`, target, tip, old]);
  },

  setUpstream(repo, branch, upstream) {
    return git(repo, ['branch', `--set-upstream-to=${name(upstream)}`, name(branch)]);
  },

  // "Create Patch from changes in directory": the staged or
  // unstaged changes to these files, new (untracked) files included.
  async wipPatch(repo, list, staged) {
    files(list);
    if (staged) return git(repo, ['diff', '--cached', '--binary', '--no-color', '--no-ext-diff', '--', ...list]);
    const tracked = await git(repo, ['diff', '--binary', '--no-color', '--no-ext-diff', '--', ...list]);
    const untracked = (await git(repo, ['ls-files', '-z', '--others', '--exclude-standard', '--', ...list]))
      .split('\0')
      .filter(Boolean);
    const added = [];
    for (const f of untracked) {
      added.push(
        await git(repo, ['diff', '--binary', '--no-color', '--no-ext-diff', '--no-index', '--', '/dev/null', f], {
          okCodes: [0, 1],
        }),
      );
    }
    return [tracked, ...added].filter(Boolean).join('');
  },

  formatPatch(repo, commit) {
    return git(repo, ['format-patch', '-1', '--stdout', sha(commit)]);
  },

  // One patch file (mbox) for several commits, applied oldest first.
  async formatPatches(repo, commits) {
    if (!Array.isArray(commits) || !commits.length) throw new Error('No commits given');
    const parts = [];
    for (const c of commits) parts.push(await git(repo, ['format-patch', '-1', '--stdout', sha(c)]));
    return parts.join('');
  },

  // Fetch each remote in turn, like `git fetch --all` (which skips remotes
  // with remote.<name>.skipFetchAll), but noting which ones failed: the
  // Remote section shows a warning when an auto-fetch of a remote fails. `quiet`
  // (auto-fetch) never asks for credentials; it just fails.
  // Resolves { fetched: [name], failed: [{ remote, error }] }.
  async fetch(repo, quiet) {
    const remotes = (await git(repo, ['remote'])).split('\n').filter(Boolean);
    const skip = (
      await git(repo, ['config', '--bool', '--get-regexp', '^remote\\..*\\.skipfetchall$'], { okCodes: [0, 1] })
    )
      .split('\n')
      .filter((l) => l.endsWith(' true'))
      .map((l) => l.slice('remote.'.length, -'.skipfetchall true'.length));
    const fetched = [];
    const failed = [];
    for (const r of remotes.filter((r) => !skip.includes(r))) {
      try {
        await git(repo, ['fetch', ...pruneArg(), r], quiet ? quietRun() : undefined);
        fetched.push(r);
      } catch (e) {
        if (e.cancelled) throw e;
        failed.push({ remote: r, error: e.message });
      }
    }
    return { fetched, failed };
  },

  // mode: 'ff' (fast-forward if possible, else merge), 'ff-only', 'rebase'
  async pull(repo, mode = 'ff') {
    const how = { 'ff-only': '--ff-only', rebase: '--rebase' }[mode] ?? '--no-rebase';
    return git(repo, ['pull', how, '--autostash']).catch(autostashHint);
  },

  fetchRemote(repo, remote) {
    return git(repo, ['fetch', ...pruneArg(), name(remote)]);
  },

  // Push a local branch to a chosen remote (to `dest`, the same name by
  // default); the first push sets its upstream.
  async pushTo(repo, remote, branch, dest = branch) {
    const upstream = (await git(repo, ['for-each-ref', '--format=%(upstream)', `refs/heads/${name(branch)}`])).trim();
    return git(repo, [
      'push',
      ...(upstream ? [] : ['-u']),
      name(remote),
      `refs/heads/${branch}:refs/heads/${name(dest)}`,
    ]);
  },

  async push(repo, force) {
    const st = await ops.status(repo);
    if (!st.branch) throw new Error('You are in detached HEAD state. Check out a branch before pushing.');
    const flags = force ? ['--force-with-lease'] : [];
    if (st.upstream) return git(repo, ['push', ...flags]);
    const remotes = (await ops.remotes(repo)).map((r) => r.name);
    const remote = remotes.includes('origin') ? 'origin' : remotes[0];
    if (!remote) throw new Error('This repository has no remotes. Add one from the sidebar first.');
    return git(repo, ['push', ...flags, '-u', remote, name(st.branch)]);
  },

  stashPush(repo, message) {
    return git(repo, ['stash', 'push', '--include-untracked', ...(message ? ['-m', String(message)] : [])]);
  },

  // Stash only the given files ("Stash file").
  stashFiles(repo, list, message) {
    return git(repo, [
      'stash',
      'push',
      '--include-untracked',
      ...(message ? ['-m', String(message)] : []),
      '--',
      ...files(list),
    ]);
  },

  // git can't reword a stash in place. The stash list is the reflog of
  // refs/stash, so rebuild it with the new message: every stash keeps its
  // commit and its place in the list, and the "On <branch>:" prefix stays.
  async stashRename(repo, ref, message) {
    if (typeof message !== 'string' || !message.trim() || /[\n\r\0]/.test(message))
      throw new Error('Enter a stash message');
    const index = Number(/\d+/.exec(stashRef(ref))[0]);
    const entries = (await git(repo, ['log', '-g', '--format=%H%x1f%gs', 'refs/stash']))
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split('\x1f'));
    if (index >= entries.length) throw new Error(`${ref} no longer exists`);
    const prefix = /^(?:WIP on|On) [^:]+: /.exec(entries[index][1])?.[0] ?? '';
    entries[index] = [entries[index][0], prefix.replace(/^WIP on/, 'On') + message.trim()];
    await git(repo, ['update-ref', '-d', 'refs/stash']);
    try {
      for (const [oid, msg] of [...entries].reverse()) await git(repo, ['stash', 'store', '-m', msg, oid]);
    } catch (e) {
      throw new Error(
        `${e.message}\n\nThe stashes are safe as commits ${entries.map(([oid]) => oid.slice(0, 10)).join(', ')}; "git stash store <commit>" brings one back.`,
        { cause: e },
      );
    }
  },

  // Bring one file back from a stash; untracked files live in its third parent.
  async stashApplyFile(repo, ref, file) {
    stashRef(ref);
    files([file]);
    try {
      return await git(repo, ['restore', `--source=${ref}`, '--worktree', '--', file]);
    } catch (e) {
      if (!/did not match/.test(e.message)) throw e;
      return git(repo, ['restore', `--source=${ref}^3`, '--worktree', '--', file]);
    }
  },

  stashApply(repo, ref) {
    return git(repo, ['stash', 'apply', stashRef(ref)]);
  },

  stashPop(repo, ref) {
    return git(repo, ['stash', 'pop', stashRef(ref)]);
  },

  stashDrop(repo, ref) {
    return git(repo, ['stash', 'drop', stashRef(ref)]);
  },

  // Take one side of a conflict. When that side deleted the file
  // (modify/delete conflicts), taking it means deleting the file.
  resolveOurs(repo, file) {
    return takeSide(repo, file, '--ours');
  },

  resolveTheirs(repo, file) {
    return takeSide(repo, file, '--theirs');
  },

  // Modify/delete conflicts: keep the modified file or delete it.
  resolveKeep(repo, file) {
    return git(repo, ['add', '--', ...files([file])]);
  },

  resolveDelete(repo, file) {
    return git(repo, ['rm', '-q', '--ignore-unmatch', '--', ...files([file])]);
  },

  // The three versions of a conflicted file, merged with `--diff3` so the
  // conflict editor can show base / current / incoming for each conflict.
  async conflictParts(repo, file) {
    files([file]);
    const show = (stage) => git(repo, ['show', `:${stage}:${file}`]).catch(() => null);
    const [base, ours, theirs] = await Promise.all([1, 2, 3].map(show));
    if (ours == null || theirs == null) return { missing: true };
    if ([base, ours, theirs].some((t) => t?.includes('\0'))) return { binary: true };
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'octa-merge-'));
    try {
      const [o, b, t] = ['current', 'base', 'incoming'].map((n) => path.join(dir, n));
      await Promise.all([fs.writeFile(o, ours), fs.writeFile(b, base ?? ''), fs.writeFile(t, theirs)]);
      // exit code = number of conflicts
      const okCodes = Array.from({ length: 128 }, (_, i) => i);
      const merged = await git(
        repo,
        ['merge-file', '-p', '--diff3', '-L', 'current', '-L', 'base', '-L', 'incoming', o, b, t],
        { okCodes },
      );
      return { merged };
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  },

  // Open the merge tool (Preferences > External Tools, else git's merge.tool);
  // resolves when the tool exits. git stages the file if the tool reports it
  // resolved.
  async mergetool(repo, file) {
    files([file]);
    const tool = options.mergeTool || (await git(repo, ['config', '--get', 'merge.tool'], { okCodes: [0, 1] })).trim();
    if (!tool) throw new Error('There is no merge tool set. Choose one in Preferences > External Tools.');
    if (TERMINAL_TOOLS.test(tool))
      throw new Error(`"${tool}" runs in a terminal. Open the Terminal and run: git mergetool -- ${file}`);
    // "Delete .orig files after merging": git's backups of the conflicted file.
    return git(repo, [
      '-c',
      `mergetool.keepBackup=${options.deleteOrig ? 'false' : 'true'}`,
      'mergetool',
      '--no-prompt',
      `--tool=${tool}`,
      '--',
      file,
    ]);
  },

  // Open one file's changes in the external diff tool (Ctrl+D).
  // `at`: 'unstaged' | 'staged' | a commit sha (its changes against its first
  // parent). Resolves when the tool exits.
  async difftool(repo, file, at) {
    files([file]);
    const config = async (key) => (await git(repo, ['config', '--get', key], { okCodes: [0, 1] })).trim();
    const tool =
      options.diffTool === 'merge'
        ? options.mergeTool || (await config('diff.tool')) || (await config('merge.tool'))
        : options.diffTool || (await config('diff.tool')) || (await config('merge.tool'));
    if (!tool) throw new Error('There is no diff tool set. Choose one in Preferences > External Tools.');
    if (TERMINAL_TOOLS.test(tool))
      throw new Error(`"${tool}" runs in a terminal. Open the Terminal and run: git difftool -- ${file}`);
    let range;
    if (at === 'unstaged') range = [];
    else if (at === 'staged') range = ['--cached'];
    else {
      sha(at);
      const parent = (await git(repo, ['rev-parse', '-q', '--verify', `${at}^`], { okCodes: [0, 1] })).trim();
      range = [parent || EMPTY_TREE, at];
    }
    return git(repo, ['difftool', '--no-prompt', `--tool=${tool}`, ...range, '--', file]);
  },

  // Undo "Mark resolved": bring back the conflict entries, keeping whatever
  // is in the working copy; a file deleted while resolving comes back too.
  async markConflicted(repo, list) {
    await git(repo, ['update-index', '--unresolve', '--', ...files(list)]);
    const exists = (f) =>
      fs.access(inside(repo, f)).then(
        () => true,
        () => false,
      );
    for (const f of list) {
      // `-m` rebuilds a content conflict; a modify/delete one only has one side.
      for (const how of ['-m', '--ours', '--theirs']) {
        if (await exists(f)) break;
        await git(repo, ['checkout', how, '--', f]).catch(() => {});
      }
    }
  },

  // Add a pattern to .gitignore; `untrack` files also leave the index
  // ("Ignore and Stop Tracking").
  // `pattern` may be a list (ignoring several selected files).
  async ignore(repo, pattern, untrack = []) {
    const patterns = Array.isArray(pattern) ? pattern : [pattern];
    for (const p of patterns)
      if (typeof p !== 'string' || !p.trim() || /[\n\r\0]/.test(p)) throw new Error(`Invalid pattern: ${p}`);
    const file = path.join(repo, '.gitignore');
    const current = await fs.readFile(file, 'utf8').catch(() => '');
    const have = new Set(current.split(/\r?\n/));
    const add = [...new Set(patterns)].filter((p) => !have.has(p));
    if (add.length) {
      await fs.writeFile(file, `${current}${current && !current.endsWith('\n') ? '\n' : ''}${add.join('\n')}\n`);
    }
    if (untrack.length) await git(repo, ['rm', '--cached', '-r', '-q', '--ignore-unmatch', '--', ...files(untrack)]);
  },

  // Put files back the way they were in `commit` (index and working copy).
  restoreFromCommit(repo, commit, list) {
    return git(repo, ['checkout', sha(commit), '--', ...files(list)]);
  },

  // A commit's version of a file against the working copy.
  compareFileDiff(repo, commit, file, context = 3, ignoreWs = false) {
    return git(
      repo,
      [
        'diff',
        '--no-color',
        '--no-ext-diff',
        unifiedArg(context),
        ...wsArgs(ignoreWs),
        sha(commit),
        '--',
        ...files([file]),
      ],
      textOf(repo),
    );
  },

  async readFile(repo, file) {
    const enc = encodings.get(repo);
    const buf = await fs.readFile(inside(repo, file));
    return enc ? decodeText(buf, enc) : buf.toString('utf8');
  },

  writeFile(repo, file, content) {
    return fs.writeFile(inside(repo, file), String(content));
  },

  reset(repo, commit, mode) {
    if (!['soft', 'mixed', 'hard'].includes(mode)) throw new Error(`Unknown reset mode: ${mode}`);
    return git(repo, ['reset', `--${mode}`, sha(commit)]);
  },

  // `noCommit` leaves the changes staged instead of committing them.
  cherryPick(repo, commit, isMerge, noCommit) {
    return withAutoStash(repo, `Auto stash before cherry pick of ${sha(commit).slice(0, 7)}`, () =>
      git(repo, ['cherry-pick', ...(isMerge ? ['-m', '1'] : []), ...(noCommit ? ['--no-commit'] : []), commit]),
    );
  },

  // "Cherry pick {0} commits": oldest first, as one sequence.
  cherryPickMany(repo, commits, noCommit) {
    if (!Array.isArray(commits) || !commits.length) throw new Error('No commits given');
    commits.forEach(sha);
    return withAutoStash(repo, `Auto stash before cherry pick of ${commits.length} commits`, () =>
      git(repo, ['cherry-pick', ...(noCommit ? ['--no-commit'] : []), ...commits]),
    );
  },

  // Reverting several commits undoes the newest first.
  revertMany(repo, commits, noCommit) {
    if (!Array.isArray(commits) || !commits.length) throw new Error('No commits given');
    commits.forEach(sha);
    return withAutoStash(repo, `Auto stash before revert of ${commits.length} commits`, () =>
      git(repo, ['revert', '--no-edit', ...(noCommit ? ['--no-commit'] : []), ...commits]),
    );
  },

  revert(repo, commit, isMerge, noCommit) {
    return withAutoStash(repo, `Auto stash before revert of ${sha(commit).slice(0, 7)}`, () =>
      git(repo, ['revert', '--no-edit', ...(isMerge ? ['-m', '1'] : []), ...(noCommit ? ['--no-commit'] : []), commit]),
    );
  },

  // Only annotated tags (with a message) can be signed; `sign` undefined
  // follows tag.gpgSign.
  createTag(repo, tag, commit, message, sign) {
    name(tag);
    if (message) {
      const signing = sign === true ? ['-s'] : sign === false ? ['--no-sign'] : [];
      return git(repo, ['tag', '-a', ...signing, tag, '-m', String(message), sha(commit)]).catch(signHint);
    }
    return git(repo, ['tag', '--no-sign', tag, sha(commit)]);
  },

  deleteTag(repo, tag) {
    return git(repo, ['tag', '-d', name(tag)]);
  },

  // "Annotate <tag>": a lightweight tag becomes an annotated one
  // on the same commit.
  async annotateTag(repo, tag, message, sign) {
    name(tag);
    if (!String(message ?? '').trim()) throw new Error('An annotated tag needs a message');
    const commit = (await git(repo, ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`])).trim();
    const signing = sign === true ? ['-s'] : sign === false ? ['--no-sign'] : [];
    return git(repo, ['tag', '-a', '-f', ...signing, tag, '-m', String(message), commit]).catch(signHint);
  },

  deleteRemoteTag(repo, remote, tag) {
    return git(repo, ['push', name(remote), '--delete', `refs/tags/${name(tag)}`]);
  },

  pushTag(repo, remote, tag) {
    return git(repo, ['push', name(remote), `refs/tags/${name(tag)}`]);
  },

  addRemote(repo, remote, url) {
    return git(repo, ['remote', 'add', name(remote), name(url)]);
  },

  setRemoteUrl(repo, remote, url) {
    return git(repo, ['remote', 'set-url', name(remote), name(url)]);
  },

  // A separate URL to push to; empty pushes to the fetch URL again.
  setRemotePushUrl(repo, remote, url) {
    if (!url) return git(repo, ['config', '--unset-all', `remote.${name(remote)}.pushurl`], { okCodes: [0, 5] });
    return git(repo, ['remote', 'set-url', '--push', name(remote), name(url)]);
  },

  // "Add a new submodule": clone `url` into `dir` and record it.
  submoduleAdd(repo, url, dir) {
    name(url);
    return git(repo, ['submodule', 'add', '--', url, ...(dir ? [name(dir)] : [])]);
  },

  // Commit search over the whole history the graph walks, not only the
  // loaded commits: full messages (subject and body), authors, and a sha
  // prefix. Each match comes with its row in the graph's order, so the
  // graph can load that far.
  async searchCommits(repo, query, view = {}) {
    const q = String(query ?? '').trim();
    if (!q || /[\0\n\r]/.test(q)) return [];
    const { which } = await graphRevs(repo, view);
    const base = ['log', ...which, '--date-order', '--format=%H'];
    const [all, byMessage, byAuthor] = await Promise.all([
      git(repo, base),
      git(repo, [...base, '-i', '--fixed-strings', `--grep=${q}`]),
      git(repo, [...base, '-i', '--fixed-strings', `--author=${q}`]),
    ]);
    const hit = new Set([...byMessage.split('\n'), ...byAuthor.split('\n')].filter(Boolean));
    const prefix = /^[0-9a-f]{4,64}$/i.test(q) ? q.toLowerCase() : null;
    return all
      .split('\n')
      .filter(Boolean)
      .map((h, index) => ({ sha: h, index }))
      .filter((c) => hit.has(c.sha) || (prefix && c.sha.startsWith(prefix)));
  },

  removeRemote(repo, remote) {
    return git(repo, ['remote', 'remove', name(remote)]);
  },
};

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

// --- dashboard (called from main for repositories in the recent list) ------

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
  ops,
  cancel,
  cancelAll,
  onNetworkChange,
  setEnv,
  setEncoding,
  setSsh,
  setIdentity,
  setOptions,
  availableTools,
  keepSubmodulesUpdated,
  credentialHelpers,
  setGitPath,
  bundledGit,
  BUNDLED,
  gitVersion,
  findGits,
  sshVersion,
  versionAtLeast,
  GIT_MINIMUM,
  toplevel,
  gitDir,
  init,
  createRepo,
  fillLicense,
  clone,
  splitFlags,
  globalConfig,
  setGlobalConfig,
  repoSummary,
  fetchQuiet,
  pullQuiet,
};
