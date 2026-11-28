// Runs git (and ssh, gpg): the environment, the process runner with its timeout
// and cancel, and which git binary is used.
const { spawn, spawnSync, execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { decodeText } = require('./encoding');
const activity = require('../activity');

const execFileP = promisify(execFile);

let extraEnv = {};
const setEnv = (env) => {
  extraEnv = env;
};
// The credential prompt server's key for one command (askpass-server.js grant).
/** @type {((opts: { auto: boolean, command: string }) => { env: Record<string, string>, revoke: () => void }) | null} */
let askpassGrant = null;
const setAskpass = (fn) => {
  askpassGrant = fn;
};
// Preferences > SSH: with the local agent off, connect with the chosen key
// file only.
let sshPrefs = {};
const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
// Preferences > Profiles with ".gitconfig updated" off: the active profile's
// author applies to the app's commands only (git's command-line config scope).
let identity = null;
const setIdentity = (who) => {
  identity = who?.name && who?.email ? who : null;
};
// Origins whose account is connected in Git Octa (a saved token). An empty
// helper clears git's helper list for that host, so git asks GIT_ASKPASS,
// which answers with the connected account ahead of the user's own logins.
let connectedOrigins = () => [];
const setConnectedOrigins = (fn) => {
  connectedOrigins = fn;
};
// Both go in through git's command-line config scope, which is read last.
function configEnv() {
  const pairs = identity
    ? [
        ['user.name', identity.name],
        ['user.email', identity.email],
      ]
    : [];
  for (const origin of connectedOrigins()) pairs.push([`credential.${origin}.helper`, '']);
  if (!pairs.length) return {};
  const env = { GIT_CONFIG_COUNT: String(pairs.length) };
  pairs.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return env;
}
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
const NETWORK = new Set(['fetch', 'pull', 'push', 'clone', 'ls-remote']);
// For these, only some subcommands talk to a remote (`git submodule status`
// and `git remote -v` don't).
const NETWORK_SUB = {
  lfs: ['fetch', 'pull', 'push', 'clone'],
  submodule: ['update', 'add'],
  remote: ['update', 'prune', 'show'],
};
// The first two words that aren't options: the command and its subcommand.
const words = (args) => {
  const out = [];
  for (let i = 0; i < args.length && out.length < 2; i++) {
    if (args[i] === '-c' || args[i] === '-C') i++;
    else if (!args[i].startsWith('-')) out.push(args[i]);
  }
  return out;
};
const subcommand = (args) => words(args)[0];
const isNetworkCommand = (args) => {
  const [cmd, sub] = words(args);
  return NETWORK.has(cmd) || !!NETWORK_SUB[cmd]?.includes(sub);
};
// Local commands that run hooks or the user's tools, which can hang (a slow
// lint-staged, a hook waiting for input). They can be cancelled too, in their
// own process group like network commands, once they've run for LOCAL_CANCEL_MS
// (so Cancel doesn't flash on every commit).
const HOOKED = new Set([
  'commit',
  'merge',
  'rebase',
  'cherry-pick',
  'revert',
  'am',
  'checkout',
  'switch',
  'difftool',
  'mergetool',
]);
const HOOKED_SUB = { worktree: ['add'] };
const isHookedCommand = (args) => {
  const [cmd, sub] = words(args);
  return HOOKED.has(cmd) || !!HOOKED_SUB[cmd]?.includes(sub);
};
const LOCAL_CANCEL_MS = 2000;

// Commands that only read. The app runs them on every refresh, so the
// activity log hides them unless asked.
const READS = new Set([
  'status',
  'log',
  'rev-parse',
  'rev-list',
  'for-each-ref',
  'diff',
  'diff-tree',
  'diff-index',
  'diff-files',
  'show',
  'show-ref',
  'cat-file',
  'ls-files',
  'ls-tree',
  'merge-base',
  'merge-tree',
  'describe',
  'blame',
  'var',
  'symbolic-ref',
  'name-rev',
  'count-objects',
  'check-ignore',
  'check-attr',
  'check-ref-format',
  'shortlog',
  'grep',
  'cherry',
  'hash-object',
  'version',
]);
const READ_SUB = {
  stash: ['list', 'show'],
  worktree: ['list'],
  submodule: ['status', 'summary', undefined],
  lfs: ['ls-files', 'status', 'env', 'version', 'locks'],
  remote: ['get-url', undefined],
  reflog: ['show', 'exists', undefined],
  notes: ['list', 'show'],
  'sparse-checkout': ['list'],
};
const CONFIG_READ = /^--(get|get-all|get-regexp|get-urlmatch|list|show-origin|show-scope)$|^-l$/;
const isReadCommand = (args) => {
  const [cmd, sub] = words(args);
  if (cmd === undefined) return true; // --version
  if (READS.has(cmd) || !!READ_SUB[cmd]?.includes(sub)) return true;
  if (cmd === 'config') return args.some((a) => CONFIG_READ.test(a));
  if (cmd === 'branch' || cmd === 'tag')
    return args.some((a) => /^(--list|-l|--show-current|--contains|--points-at)$/.test(a));
  return false;
};

// Cancelable commands in flight: network ones, and hooked local ones (see
// above). Network commands without a timeout may be waiting on a credential
// prompt, so they can't time out; the user cancels them instead.
const running = new Set();
let networkListener = () => {};
/** @param {(count: number) => void} fn gets how many network commands can be cancelled. */
const onNetworkChange = (fn) => {
  networkListener = fn;
};
const offered = (n) => !n.timeout && (n.isNetwork || n.slow);
const cancelableCount = () => [...running].filter(offered).length;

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
      /* c8 ignore next 2: the process ended between the check above and the kill */
      child.kill(signal);
    }
  };
  kill('SIGTERM');
  setTimeout(() => kill('SIGKILL'), 3000).unref();
}

// Stops the cancelable commands the user started (not the timed background ones).
function cancel() {
  const list = [...running].filter(offered);
  for (const n of list) stop(n, Object.assign(new Error('Cancelled'), { cancelled: true }));
  return list.length;
}
const cancelAll = () => {
  for (const n of running) stop(n, new Error('Cancelled'));
};

const duration = (ms) =>
  ms >= 60_000
    ? `${Math.round(ms / 60_000)} minute${ms >= 90_000 ? 's' : ''}`
    : ms >= 1000
      ? `${Math.round(ms / 1000)} s`
      : `${ms} ms`;

// Output kept as text is capped well below V8's longest string (about 512 MB),
// which a huge blob or diff would otherwise exceed and crash the main process.
const MAX_TEXT = 256 * 1024 * 1024;

// `raw` resolves with stdout as a Buffer (file contents), not a string;
// `decode` names the character encoding of stdout (default UTF-8). With
// `timeout` (ms) the command is stopped and rejects once that has passed.
// With `maxBytes` (default MAX_TEXT for text) it is stopped and rejects once
// stdout is longer than that.
function run(cmd, cwd, args, { input, okCodes = [0], env, raw, decode, timeout, maxBytes } = {}) {
  return new Promise((resolve, fail) => {
    const isNetwork = isNetworkCommand(args);
    // A failed network command is one an error report can be about (reporting.js).
    const reject = (e) => fail(isNetwork && e && typeof e === 'object' ? Object.assign(e, { network: true }) : e);
    const cancelable = isNetwork || isHookedCommand(args);
    const group = cancelable && process.platform !== 'win32';
    // Only network commands get a connected account's token without asking.
    const pass = askpassGrant?.({ auto: isNetwork, command: subcommand(args) ?? '' });
    const child = spawn(cmd, args, {
      cwd,
      detached: group,
      env: {
        ...process.env,
        ...extraEnv,
        ...sshEnv(),
        ...configEnv(),
        ...pass?.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_OPTIONAL_LOCKS: '0',
        LC_ALL: 'C.UTF-8',
        LANG: 'C.UTF-8',
        ...env,
      },
    });
    const entry = { child, group, timeout, isNetwork };
    const log = activity.add({
      kind: 'command',
      text: activity.commandLine(cmd, args, SAFE_KV),
      repo: cwd,
      read: path.basename(cmd).startsWith('git') && isReadCommand(args),
    });
    let timer;
    if (timeout)
      timer = setTimeout(
        () => stop(entry, new Error(`git ${subcommand(args)} took longer than ${duration(timeout)} and was stopped`)),
        timeout,
      );
    if (cancelable) {
      running.add(entry);
      if (isNetwork && !timeout) networkListener(cancelableCount());
      else if (!timeout)
        entry.slowTimer = setTimeout(() => {
          entry.slow = true;
          networkListener(cancelableCount());
        }, LOCAL_CANCEL_MS);
    }
    const done = (error) => {
      pass?.revoke();
      log.done(error);
      clearTimeout(timer);
      clearTimeout(entry.slowTimer);
      if (running.delete(entry) && offered(entry)) networkListener(cancelableCount());
    };
    const out = [];
    const err = [];
    const limit = maxBytes ?? (raw ? Infinity : MAX_TEXT);
    let outBytes = 0;
    child.stdout.on('data', (d) => {
      if (entry.error) return;
      outBytes += d.length;
      if (outBytes > limit) {
        out.length = 0;
        return stop(
          entry,
          Object.assign(new Error(`git ${subcommand(args)}: the output is too large to show`), { tooLarge: true }),
        );
      }
      out.push(d);
    });
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', (e) => {
      done(e);
      reject(e);
    });
    // git can start a child (ssh, a hook) just as the stop signal reaches its
    // group, and that child misses it: once git is gone, stop the rest.
    child.on('exit', () => {
      if (!entry.error || !entry.group) return;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // ESRCH: nothing was left in the group.
      }
    });
    child.on('close', (code) => {
      if (entry.error) {
        done(entry.error);
        return reject(entry.error);
      }
      // A throw here would be uncaught in the main process: reject instead.
      try {
        const buf = Buffer.concat(out);
        const text = () => (decode ? decodeText(buf, decode) : buf.toString('utf8'));
        // Paths go to git as `:(literal)<path>` (validate.literal); show them plain.
        const stderr = stripLoaderNoise(Buffer.concat(err).toString('utf8')).replace(/:\(literal\)/g, '');
        if (okCodes.includes(code)) {
          done();
          return resolve(raw ? buf : text());
        }
        // Merge/rebase report conflicts on stdout, so keep both streams.
        const stdout = text();
        const error = new Error(
          [stderr.trim(), stdout.trim()].filter(Boolean).join('\n') ||
            `${cmd} ${subcommand(args)} exited with code ${code}`,
        );
        done(error);
        reject(error);
      } catch (e) {
        /* c8 ignore next 3: defensive; reading the output never throws today */
        done(e);
        reject(e);
      }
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
    path.join(__dirname, '..', '..', 'vendor', 'git', `${process.platform}-${process.arch}`),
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
  /* c8 ignore start: the bundled git's layout on Windows */
  if (process.platform === 'win32') {
    const sub = ['clangarm64', 'mingw64'].find((s) => existsSync(path.join(dir, s))) ?? 'mingw64';
    const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    // Hooks, merge tools and the rebase editor need its sh, cp and friends.
    const PATH = [path.join(dir, sub, 'bin'), path.join(dir, 'usr', 'bin'), process.env[key]]
      .filter(Boolean)
      .join(path.delimiter);
    return { GCM_INTERACTIVE, GIT_EXEC_PATH: path.join(dir, sub, 'libexec', 'git-core'), [key]: PATH };
  }
  /* c8 ignore stop */
  const env = {
    GCM_INTERACTIVE,
    GIT_EXEC_PATH: path.join(dir, 'libexec', 'git-core'),
    // Git Octa's own system config, which includes /etc/gitconfig.
    GIT_CONFIG_SYSTEM: path.join(dir, 'etc', 'gitconfig'),
    GIT_TEMPLATE_DIR: path.join(dir, 'share', 'git-core', 'templates'),
  };
  /* c8 ignore start: Linux */
  if (process.platform === 'linux') {
    env.PREFIX = dir;
    if (!process.env.GIT_SSL_CAINFO) env.GIT_SSL_CAINFO = path.join(dir, 'ssl', 'cacert.pem');
  }
  /* c8 ignore stop */
  return env;
}

// The bundled git reads only its own system config (and /etc/gitconfig), so
// settings in the system config of the git the user runs in the terminal,
// such as credential.helper=osxkeychain in Homebrew's /opt/homebrew/etc/gitconfig
// or Xcode's built-in one, would be lost: saved HTTPS passwords asked for
// again. Write a system config into `dir` that includes both and point the
// bundled git at it. Windows isn't covered.
async function linkSystemConfig(dir) {
  const b = bundledGit();
  if (!b || process.platform === 'win32' || process.env.GIT_CONFIG_NOSYSTEM) return;
  const own = b.env.GIT_CONFIG_SYSTEM;
  const found = [];
  for (const d of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    const real = await fs.realpath(path.join(d, 'git')).catch(() => null);
    if (!real || real.startsWith(b.dir + path.sep)) continue;
    // Without Xcode or its Command Line Tools, Apple's git stub offers to install them.
    if (real === '/usr/bin/git' && spawnSync('xcode-select', ['-p']).status !== 0) break;
    // Only the top file of each scope: files it includes come in with it.
    const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' };
    const top = (scope, list) =>
      list
        .find((l) => l.startsWith(`${scope}\tfile:`))
        ?.split('\t')[1]
        .slice(5);
    const list = (
      await run(real, os.homedir(), ['config', '--list', '--show-scope', '--show-origin', '--name-only'], {
        env,
      }).catch(() => '')
    ).split('\n');
    const system = (await run(real, os.homedir(), ['var', 'GIT_CONFIG_SYSTEM'], { env }).catch(() => '')).trim();
    for (const f of [existsSync(system) ? system : top('system', list), top('unknown', list)])
      if (f && path.isAbsolute(f) && f !== own && f !== '/etc/gitconfig' && !found.includes(f)) found.push(f);
    break;
  }
  if (!found.length) return;
  const quote = (f) => `"${f.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const file = path.join(dir, 'bundled-git.gitconfig');
  await fs.writeFile(
    file,
    `# Written by Git Octa at startup: the bundled git's system config, then the terminal git's.\n[include]\n${[own, ...found].map((f) => `\tpath = ${quote(f)}\n`).join('')}`,
  );
  b.env.GIT_CONFIG_SYSTEM = file;
}

// The bundled git on Windows puts its own MSYS ssh first on PATH, which can't
// reach the Windows OpenSSH agent (or 1Password's); use Windows' ssh instead
// when it's installed.
/* c8 ignore start: Windows */
function windowsOpenSsh() {
  const ssh = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe');
  return existsSync(ssh) ? ssh : null;
}
/* c8 ignore stop */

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
// User config that changes the output the app parses: log.showSignature puts
// gpg's lines in `git log`, diff.noprefix / mnemonicPrefix change the a/ b/
// headers `git apply` needs to stage hunks, color.ui=always adds escapes.
const PARSE_SAFE_KV = new Set([
  'log.showSignature=false',
  'diff.noprefix=false',
  'diff.mnemonicPrefix=false',
  'color.ui=false',
]);
// Git uses a bare repository only when told to, never one it finds on its own:
// a clone can commit a folder laid out as a bare repository whose config names
// programs to run (core.fsmonitor). .git folders and worktrees still work.
const SAFE_KV = new Set(['safe.bareRepository=explicit', ...PARSE_SAFE_KV]);
const SAFE = [...SAFE_KV].flatMap((kv) => ['-c', kv]);
const git = async (cwd, args, opts) => {
  if (makesCommits(args)) await requireIdentity(cwd);
  return run(gitBin, cwd, [...SAFE, ...args], { ...opts, env: { ...gitEnv, ...opts?.env } });
};

// Without user.name and user.email git makes them up from the OS account and
// host name (`me@Mac.home`) and commits anyway. Commands that write commits
// first check that git knows who the user is (config, a profile or
// GIT_AUTHOR_* in the environment all count). Not cached: two quick `git var`s.
const IDENTITY_UNKNOWN = "Git doesn't know your name and email yet, so it can't record who made this commit.";
const COMMITS = new Set(['commit', 'merge', 'rebase', 'cherry-pick', 'revert', 'am', 'pull', 'notes']);
const makesCommits = (args) => {
  if (args.some((a) => ['--abort', '--quit', '--ff-only'].includes(a))) return false;
  const [cmd, sub] = words(args);
  if (COMMITS.has(cmd)) return true;
  if (cmd === 'stash') return [undefined, 'push', 'save'].includes(sub);
  if (cmd === 'tag') return args.some((a) => /^(-a|-s|-m|-u|--annotate|--sign|--message|-F|--file)(=|$)/.test(a));
  return false;
};
async function requireIdentity(cwd) {
  try {
    for (const v of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'])
      await run(gitBin, cwd, [...SAFE, '-c', 'user.useConfigOnly=true', 'var', v], { env: gitEnv });
  } catch {
    throw new Error(IDENTITY_UNKNOWN);
  }
}

// Below this, features that rely on `git merge-tree --write-tree` (conflict
// warnings) and `git switch` / `git restore` stop working.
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
async function sshVersion() {
  const r = await execFileP(sshBin, ['-V'], { encoding: 'utf8', env: { ...process.env, ...gitEnv } }).catch((e) => e);
  return /OpenSSH[_\w.]*/.exec(`${r.stderr ?? ''}${r.stdout ?? ''}`)?.[0] ?? null;
}

module.exports = {
  setEnv,
  setAskpass,
  setIdentity,
  requireIdentity,
  IDENTITY_UNKNOWN,
  setConnectedOrigins,
  setSsh,
  onNetworkChange,
  cancel,
  cancelAll,
  run,
  bundledGit,
  BUNDLED,
  setGitPath,
  git,
  GIT_MINIMUM,
  versionAtLeast,
  gitVersion,
  findGits,
  linkSystemConfig,
  sshVersion,
};
