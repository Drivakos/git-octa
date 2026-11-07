// @ts-check
const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  clipboard,
  shell,
  nativeTheme,
  session,
  protocol,
  net,
} = require('electron');
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const activity = require('./activity');
const git = require('./git');
const { watchGitDir } = require('./watch');
const updates = require('./updates');
const askpass = require('./askpass-server');
const recent = require('./recent');
const settings = require('./settings');
const store = require('./store');
const ai = require('./ai');
const avatars = require('./avatars');
const hosting = require('./hosting');
const menu = require('./menu');
const launch = require('./launch');
const security = require('./security');
const engine = require('./engine');
const reporting = require('./reporting');

security.registerScheme(protocol);

// Lets tests (or a second profile) keep app data apart from the default.
if (process.env.GITOCTA_USER_DATA) app.setPath('userData', process.env.GITOCTA_USER_DATA);

// Apps started from the Dock or Finder get launchd's short PATH; add the
// Homebrew and MacPorts folders so git, gh and editors installed there run.
if (process.platform === 'darwin') {
  const dirs = (process.env.PATH ?? '').split(':').filter(Boolean);
  process.env.PATH = [...new Set([...dirs, '/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin'])].join(':');
}

// One Git Octa per profile: starting it again (`git-octa <path>`, a
// git-octa:// link on Windows and Linux) hands the command line to the
// running one and quits.
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
if (primary && app.isPackaged) app.setAsDefaultProtocolClient(launch.PROTOCOL);

// A bug in the main process: logged and maybe reported, then shown like
// Electron shows one when nothing handles it.
process.on('uncaughtException', (e) => {
  reporting.report({ kind: 'main', message: `${e?.name ?? 'Error'}: ${e?.message ?? e}`, stack: e?.stack });
  dialog.showErrorBox('A JavaScript error occurred in the main process', `Uncaught Exception:\n${e?.stack ?? e}`);
});
process.on('unhandledRejection', (e) => {
  const err = /** @type {any} */ (e);
  if (err?.cancelled) return;
  reporting.report({ kind: 'main', message: `${err?.name ?? 'Error'}: ${err?.message ?? err}`, stack: err?.stack });
});

let win = null;
// Repositories open in tabs. The renderer may only run git in one of these.
const openRepos = new Set();
let unwatch = () => {};

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 600,
    title: 'Git Octa',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    backgroundColor: '#13181a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:\/\/|mailto:)/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  if (process.env.GITOCTA_DEBUG) {
    win.webContents.on('console-message', (e) => console.log(`[renderer:${e.level}] ${e.message}`));
  }
  // The page crashed or stopped answering: say so and offer a reload, rather
  // than leave an empty or frozen window. Open tabs come back with the page.
  let restarting = false;
  win.webContents.on('render-process-gone', async (_e, { reason }) => {
    if (restarting || reason === 'clean-exit' || !win || win.isDestroyed()) return;
    reporting.report({ kind: 'crash', message: `The window stopped working (${reason})` });
    const { response } = await dialog.showMessageBox(win, {
      type: 'error',
      message: "Git Octa's window stopped working",
      detail: `Reload it to carry on where you were (${reason}).`,
      buttons: ['Reload', 'Quit'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0 && !win.isDestroyed()) win.reload();
    else app.quit();
  });
  // Closed by itself when the page starts answering again.
  let hang = null;
  win.on('unresponsive', async () => {
    if (hang || !win || win.isDestroyed()) return;
    hang = new AbortController();
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      message: 'Git Octa is not responding',
      detail: 'It may be busy with a large repository or diff. Wait for it, or reload the window.',
      buttons: ['Wait', 'Reload'],
      defaultId: 0,
      cancelId: 0,
      signal: hang.signal,
    });
    hang = null;
    if (response !== 1 || !win || win.isDestroyed()) return;
    // A hung page can't reload itself: end its process first.
    restarting = true;
    win.webContents.forcefullyCrashRenderer();
    win.reload();
    win.webContents.once('did-finish-load', () => (restarting = false));
  });
  win.on('responsive', () => hang?.abort());
  menu.init(win);
  win.loadURL(security.PAGE_URL);
  win.on('closed', () => {
    win = null;
  });
}

// Every handler returns { ok, data } / { ok, error } so error messages
// survive the IPC boundary intact. Messages from anywhere but the app's own
// page in its window are refused. Channels and their arguments are listed in
// ipc.d.ts.
/**
 * @template {keyof import('./ipc').Invoke} K
 * @param {K} channel
 * @param {(...args: import('./ipc').Invoke[K]) => unknown} fn
 */
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!security.trustedSender(event, win)) return { ok: false, error: 'Refused: not sent by the Git Octa window.' };
    try {
      return { ok: true, data: await fn(.../** @type {import('./ipc').Invoke[K]} */ (args)) };
    } catch (e) {
      // An error the user may report (reporting.js): its ID goes with the message.
      let report = null;
      try {
        report = reporting.fromRequest(channel === 'git' ? String(args[0]) : channel, e);
      } catch {
        // reporting never stands in the way of the error itself
      }
      return { ok: false, error: e?.message || String(e), ...(report ? { report } : {}) };
    }
  });
}

/**
 * Messages to the renderer, typed by ipc.d.ts.
 * @template {keyof import('./ipc').Events} K
 * @param {K} channel
 * @param {import('./ipc').Events[K]} args
 */
function emit(channel, ...args) {
  win?.webContents.send(channel, ...args);
}

/**
 * Renderer messages that need no reply.
 * @template {keyof import('./ipc').Send} K
 * @param {K} channel
 * @param {(event: Electron.IpcMainEvent, ...args: import('./ipc').Send[K]) => void} fn
 */
function listen(channel, fn) {
  ipcMain.on(channel, (event, ...args) => {
    if (security.trustedSender(event, win)) fn(event, .../** @type {import('./ipc').Send[K]} */ (args));
  });
}

function showWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// Repositories asked for on the command line or by a link, until the page
// takes them (app:takeOpens). The page may not be listening yet at startup,
// so 'app:open' only tells it to come and take them.
/** @type {import('./launch').OpenTarget[]} */
const pendingOpens = [];
// Words before the arguments: the executable, plus the app's folder when
// started as `electron <folder>`.
const argvSkip = process.defaultApp ? 2 : 1;
function queueOpens(targets) {
  if (!targets.length) return;
  pendingOpens.push(...targets);
  emit('app:open');
  showWindow();
}
queueOpens(launch.fromArgv(process.argv, process.cwd(), argvSkip));
if (launch.outdatedLauncher(process.argv)) app.whenReady().then(() => menu.outdatedCommand());
app.on('second-instance', (_e, argv, cwd) => {
  showWindow();
  queueOpens(launch.fromArgv(argv, cwd, argvSkip));
  if (launch.outdatedLauncher(argv)) menu.outdatedCommand();
});
// macOS delivers links as an event, possibly before the app is ready.
app.on('open-url', (e, url) => {
  e.preventDefault();
  const t = launch.fromUrl(url);
  if (t) queueOpens([t]);
});

function closeWatcher() {
  unwatch();
  unwatch = () => {};
}

const execFileP = promisify(execFile);
const exists = (p) =>
  fs.promises.access(p).then(
    () => true,
    () => false,
  );
// The paths still on disk, checked off the main thread: a folder on a network
// drive that has gone away can be slow to answer.
async function existing(paths) {
  const found = await Promise.all(paths.map(exists));
  return paths.filter((_, i) => found[i]);
}

// Where a program runs from: an absolute path that exists, or the first match
// on PATH (on Windows with PATHEXT's .exe / .cmd / ... added). Null if none.
async function which(bin) {
  if (path.isAbsolute(bin)) return (await exists(bin)) ? bin : null;
  const win32 = process.platform === 'win32';
  const exts = win32 && !path.extname(bin) ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';') : [''];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const file = path.join(dir, bin + ext);
      try {
        if (!(await fs.promises.stat(file)).isFile()) continue;
        if (!win32) await fs.promises.access(file, fs.constants.X_OK);
        return file;
      } catch {
        // Not here; keep looking.
      }
    }
  }
  return null;
}
const installed = async (bin) => (await which(bin)) !== null;

// Starts a program that outlives the app. Windows can only run .cmd / .bat
// files (VS Code's `code`, for one) through cmd.exe; paths there can't
// contain quotes, so quoting every word is enough.
function spawnDetached(file, args, cwd) {
  const child =
    process.platform === 'win32' && /\.(cmd|bat)$/i.test(file)
      ? spawn(
          process.env.ComSpec || 'cmd.exe',
          ['/d', '/s', '/c', `"${[file, ...args].map((a) => `"${String(a).replace(/"/g, '')}"`).join(' ')}"`],
          { cwd, detached: true, stdio: 'ignore', windowsVerbatimArguments: true, windowsHide: true },
        )
      : spawn(file, args, { cwd, detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}

// Terminals tried in order on this platform: id, name, the command that opens
// one in a directory and, when that command is always there, how to tell
// whether the terminal itself is installed.
const macApp = (name) => () => exists(`/Applications/${name}.app`);
const gitBash = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'git-bash.exe');
const TERMINALS =
  {
    linux: [
      ['konsole', 'Konsole', (d) => ['konsole', '--workdir', d]],
      ['gnome-terminal', 'GNOME Terminal', (d) => ['gnome-terminal', `--working-directory=${d}`]],
      ['kgx', 'Console', (d) => ['kgx', `--working-directory=${d}`]],
      ['xfce4-terminal', 'Xfce Terminal', (d) => ['xfce4-terminal', `--working-directory=${d}`]],
      ['alacritty', 'Alacritty', (d) => ['alacritty', '--working-directory', d]],
      ['kitty', 'kitty', (d) => ['kitty', '--directory', d]],
      ['wezterm', 'WezTerm', (d) => ['wezterm', 'start', '--cwd', d]],
      ['foot', 'foot', (d) => ['foot', `--working-directory=${d}`]],
      ['xterm', 'xterm', () => ['xterm']],
    ],
    darwin: [
      ['iterm', 'iTerm', (d) => ['open', '-a', 'iTerm', d], macApp('iTerm')],
      ['warp', 'Warp', (d) => ['open', '-a', 'Warp', d], macApp('Warp')],
      ['ghostty', 'Ghostty', (d) => ['open', '-a', 'Ghostty', d], macApp('Ghostty')],
      ['terminal', 'Terminal', (d) => ['open', '-a', 'Terminal', d], () => true],
    ],
    win32: [
      ['wt', 'Windows Terminal', (d) => ['wt', '-d', d]],
      ['git-bash', 'Git Bash', (d) => [gitBash, `--cd=${d}`]],
      ['pwsh', 'PowerShell', () => ['pwsh', '-NoExit']],
      ['powershell', 'Windows PowerShell', () => ['powershell', '-NoExit']],
      ['cmd', 'Command Prompt', () => ['cmd']],
    ],
  }[process.platform] ?? [];
const terminalInstalled = async ([, , argv, available]) => (available ? available() : installed(argv('')[0]));

// Editors offered in Preferences > External Tools when installed: id, name,
// open-file command, open-folder command.
const EDITORS = [
  ['code', 'Visual Studio Code', 'code -g %f', 'code %d'],
  ['codium', 'VSCodium', 'codium -g %f', 'codium %d'],
  ['cursor', 'Cursor', 'cursor -g %f', 'cursor %d'],
  ['zed', 'Zed', 'zed %f', 'zed %d'],
  ['subl', 'Sublime Text', 'subl %f', 'subl %d'],
  ['kate', 'Kate', 'kate %f', 'kate %d'],
  ['gnome-text-editor', 'GNOME Text Editor', 'gnome-text-editor %f', ''],
  ['gedit', 'gedit', 'gedit %f', ''],
  ['idea', 'IntelliJ IDEA', 'idea %f', 'idea %d'],
  ['webstorm', 'WebStorm', 'webstorm %f', 'webstorm %d'],
  ['phpstorm', 'PhpStorm', 'phpstorm %f', 'phpstorm %d'],
  ['pycharm', 'PyCharm', 'pycharm %f', 'pycharm %d'],
  ['goland', 'GoLand', 'goland %f', 'goland %d'],
  ['emacs', 'Emacs', 'emacs %f', 'emacs %d'],
  ['gvim', 'gVim', 'gvim %f', 'gvim %d'],
];

// Font families for Preferences > Editor, each marked monospace or not
// (fontconfig's spacing: 100 mono, 90 dual-width). Null without fontconfig;
// the page then asks Chromium.
async function systemFonts() {
  const [r, match] = await Promise.all([
    execFileP('fc-list', ['--format', '%{family[0]}\t%{spacing}\n'], { encoding: 'utf8' }).catch(() => null),
    execFileP('fc-match', ['monospace', '--format', '%{family[0]}'], { encoding: 'utf8' }).catch(() => null),
  ]);
  if (!r?.stdout) return null;
  const fonts = new Map();
  for (const line of r.stdout.split('\n')) {
    const [family, spacing] = line.split('\t');
    if (!family) continue;
    const mono = spacing === '100' || spacing === '90';
    fonts.set(family, fonts.get(family) || mono);
  }
  return {
    fonts: [...fonts].map(([family, mono]) => ({ family, mono })).sort((a, b) => a.family.localeCompare(b.family)),
    monospace: match?.stdout.trim() || null,
  };
}

// What Preferences > External Tools can offer on this machine.
async function detectTools() {
  const [mergeTools, diffTools, editors, terminals] = await Promise.all([
    git.availableTools('merge'),
    git.availableTools('diff'),
    Promise.all(EDITORS.map(([bin]) => installed(bin))),
    Promise.all(TERMINALS.map(terminalInstalled)),
  ]);
  return {
    mergeTools,
    diffTools,
    editors: EDITORS.filter((_, i) => editors[i]).map(([id, label, file, repo]) => ({ id, label, file, repo })),
    terminals: TERMINALS.filter((_, i) => terminals[i]).map(([id, label, argv]) => ({
      id,
      label,
      command: argv('%d')
        .map((a) => (/\s/.test(a) ? `"${a}"` : a))
        .join(' '),
    })),
  };
}

// A command from Preferences > External Tools, split like a shell would
// (quotes group words); "%d" / "%f" become the directory / file.
function splitCommand(cmd) {
  return (cmd.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^(["'])(.*)\1$/, '$2'));
}

async function runTool(cmd, vars, cwd) {
  const [bin, ...args] = splitCommand(cmd);
  const file = bin && (await which(bin));
  if (!file) throw new Error(`Command not found: ${bin || cmd}. Check Preferences > External Tools.`);
  const filled = args.map((a) => a.replace(/%([df])/g, (_, k) => vars[k] ?? ''));
  if (!args.some((a) => /%[df]/.test(a)) && vars.f) filled.push(vars.f);
  spawnDetached(file, filled, cwd);
  return bin;
}

async function openTerminal(dir) {
  const custom = settings.get().tools.terminal.trim();
  if (custom) return runTool(custom, { d: dir }, dir);
  const preferred = process.env.TERMINAL
    ? [[process.env.TERMINAL, process.env.TERMINAL, () => [process.env.TERMINAL]]]
    : [];
  for (const terminal of [...preferred, ...TERMINALS]) {
    if (!(await terminalInstalled(terminal))) continue;
    const [bin, ...args] = terminal[2](dir);
    spawnDetached(await which(bin), args, dir);
    return terminal[0];
  }
  throw new Error('No terminal emulator found. Set the TERMINAL environment variable.');
}

// Preferences > General options that change how git runs.
const applyGeneral = () => engine.applyGeneral(settings.get());

// Preferences > Profiles: author identities to switch between. The first
// one is made from the global git config. With syncGitconfig the active
// profile is written to ~/.gitconfig; without it the
// app's own git commands use it and ~/.gitconfig is left alone.
const clean = (v) =>
  String(v ?? '')
    .trim()
    .replace(/[\0\r\n]/g, '');
async function profilesGet() {
  let p = settings.get().profiles;
  if (!p.list.length) {
    const cfg = await git.globalConfig().catch(() => ({}));
    const first = {
      id: 'default',
      name: 'Default Profile',
      authorName: cfg['user.name'] || '',
      authorEmail: cfg['user.email'] || '',
    };
    settings.update({ profiles: { list: [first], active: first.id } });
    p = settings.get().profiles;
  }
  // Whether git knows a name and email for commits (from any config or the environment).
  const known = await git.requireIdentity(os.homedir()).then(
    () => true,
    () => false,
  );
  return { ...p, known };
}
async function applyProfile(write) {
  const p = await profilesGet();
  git.setIdentity(engine.identity(p));
  if (p.syncGitconfig === false || !write) return;
  const active = p.list.find((x) => x.id === p.active) ?? p.list[0];
  if (active.authorName) await git.setGlobalConfig('user.name', active.authorName);
  if (active.authorEmail) await git.setGlobalConfig('user.email', active.authorEmail);
}
async function profilesSave(next) {
  if (!next || !Array.isArray(next.list) || !next.list.length) throw new Error('Keep at least one profile');
  const ids = new Set();
  const list = next.list.map((x) => {
    const id = clean(x.id) || `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    if (ids.has(id)) throw new Error('Duplicate profile');
    ids.add(id);
    const name = clean(x.name);
    if (!name) throw new Error('A profile needs a name');
    return { id, name, authorName: clean(x.authorName), authorEmail: clean(x.authorEmail) };
  });
  const active = ids.has(next.active) ? next.active : list[0].id;
  // Arrays replace in settings.update, so the list is saved whole.
  settings.update({ profiles: { list, active, syncGitconfig: next.syncGitconfig !== false } });
  await applyProfile(true);
  return profilesGet();
}

// Preferences > SSH > Create an SSH key pair: an ed25519 pair in
// ~/.ssh (GITOCTA_SSH_DIR in tests), used from then on instead of the agent.
const sshDir = () => process.env.GITOCTA_SSH_DIR || path.join(os.homedir(), '.ssh');
async function generateSshKey() {
  const dir = sshDir();
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  let file = path.join(dir, 'git_octa_ed25519');
  for (let n = 2; fs.existsSync(file) || fs.existsSync(`${file}.pub`); n++)
    file = path.join(dir, `git_octa_ed25519_${n}`);
  const email = (await git.globalConfig().catch(() => ({})))['user.email'] || 'git-octa';
  try {
    await execFileP('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', email, '-f', file], { encoding: 'utf8' });
  } catch (e) {
    throw new Error(`Couldn't generate the key: ${String(e.stderr ?? '').trim() || e.message}`, { cause: e });
  }
  settings.update({ ssh: { useAgent: false, privateKey: file, publicKey: `${file}.pub` } });
  applyGeneral();
  return settings.get().ssh;
}

// Preferences > Experimental > Git Executable.
async function gitExecutables() {
  const chosen = settings.get().git.executable;
  const b = git.bundledGit();
  const bundled = b && { version: await git.gitVersion(b.bin, b.env) };
  // The bundled choice in a build without one runs the git on PATH.
  const version =
    chosen === git.BUNDLED && bundled
      ? bundled.version
      : await git.gitVersion(chosen === git.BUNDLED ? 'git' : chosen || 'git');
  return {
    path: chosen,
    version,
    minimum: git.GIT_MINIMUM,
    outdated: !!version && !git.versionAtLeast(version, git.GIT_MINIMUM),
    bundled,
    found: await git.findGits(chosen && chosen !== git.BUNDLED ? chosen : undefined),
    ssh: await git.sshVersion(),
  };
}

async function setGitExecutable(p) {
  const value = typeof p === 'string' ? p.trim() : '';
  if (value && value !== git.BUNDLED) {
    if (!path.isAbsolute(value) || value.includes('\0')) throw new Error('Choose the full path to a git executable');
    if (!(await git.gitVersion(value))) throw new Error(`${value} is not a git executable (git --version failed)`);
  }
  settings.update({ git: { executable: value } });
  git.setGitPath(value);
  return gitExecutables();
}

async function openRepo(dir) {
  const top = await git.toplevel(dir);
  openRepos.add(top);
  await recent.add(top);
  closeWatcher();
  unwatch = watchGitDir(await git.gitDir(top), (scope) => emit('repo:changed', scope));
  win?.setTitle(`${path.basename(top)} — Git Octa`);
  return { path: top, name: path.basename(top) };
}

// Coding agents ask here before they discard or rewrite, while Preferences ▸
// Coding Agents ▸ Ask before agents discard or rewrite is on (the MCP server
// checks the setting; agent-approval.js). The answer goes in the Activity Log.
function startAgentApproval() {
  const approval = require('./agent-approval');
  approval
    .serve(app.getPath('userData'), async ({ agent, repo, action }, signal) => {
      const entry = activity.add({ kind: 'request', text: `${agent} asks to go ahead with ${action}`, repo });
      showWindow();
      const options = {
        type: /** @type {const} */ ('question'),
        message: `${agent} wants to discard or rewrite something in ${path.basename(repo)}`,
        detail: `What it's about to do: ${action}.\n\nIf you allow it, Git Octa saves a recovery point first, so you can put things back from Recovery Points in the left panel.\n\n${repo}`,
        buttons: ['Allow', "Don't Allow"],
        defaultId: 1,
        cancelId: 1,
        signal,
      };
      const { response } =
        win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
      const allow = response === 0 && !signal.aborted;
      entry.done(allow ? undefined : signal.aborted ? 'The agent stopped waiting' : 'Not allowed');
      return allow;
    })
    .then((s) => app.on('will-quit', s.stop))
    .catch((e) => reporting.report({ kind: 'main', message: `Agent approval: ${e?.message ?? e}`, stack: e?.stack }));
}

app.whenReady().then(async () => {
  if (!primary) return;
  security.guardPermissions(session.defaultSession);
  security.serveApp(session.defaultSession.protocol, net);
  const helper = await askpass.start(() => win, hosting.credential);
  git.setEnv(helper.env);
  git.setAskpass(helper.grant);
  app.on('will-quit', helper.stop);
  startAgentApproval();
  git.setConnectedOrigins(hosting.connectedOrigins);
  applyGeneral();
  // Up to 0.4 a picked binary was saved as git.path ('' meant PATH, which
  // was the default): keep that pick, everyone else gets the bundled git.
  const legacyGit = settings.get().git.path;
  if (legacyGit) settings.update({ git: { executable: legacyGit, path: '' } });
  // Up to 0.4 the regroup instructions were saved as instructions.recompose.
  const legacyRegroup = settings.get().ai.instructions.recompose;
  if (legacyRegroup) settings.update({ ai: { instructions: { regroup: legacyRegroup, recompose: '' } } });
  await engine.applyGit(settings.get(), app.getPath('userData'));
  await applyProfile(false).catch(() => {});

  handle('git', async (op, repo, ...args) => {
    if (!Object.hasOwn(git.ops, op)) throw new Error(`Unknown operation: ${op}`);
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    git.setEncoding(repo, settings.get().repos[repo]?.encoding);
    await git.identityFor(repo, op);
    const result = await git.ops[op](repo, ...args);
    await git.keepSubmodulesUpdated(repo, op);
    // Fetch lists the remotes it couldn't fetch instead of failing; one that
    // failed on the network may be reported. Auto-fetch (quiet) never is.
    const failure = op === 'fetch' && !args[0] && result?.failed?.find((f) => f.network);
    if (failure) {
      const report = reporting.fromRequest(op, Object.assign(new Error(failure.error), { network: true }));
      if (report) return { ...result, report };
    }
    return result;
  });
  // A push, pull, fetch or clone the user started can wait on a hung ssh or
  // credential helper; the status bar offers Cancel while one runs.
  git.onNetworkChange((count) => emit('git:network', count));
  handle('git:cancel', () => git.cancel());
  // Error reports (Preferences > Privacy, Help > Report a Problem).
  const gitVersions = new Map();
  reporting.configure({
    version: app.getVersion(),
    osVersion: process.getSystemVersion(),
    home: os.homedir(),
    appPath: app.getAppPath(),
    logDir: app.getPath('logs'),
    settings: () => settings.get().reporting,
    repos: () => [...openRepos, ...recent.paths(), ...settings.get().favorites],
    notify: () => emit('report:pending'),
    details: async () => {
      const s = settings.get();
      const chosen = s.git.executable;
      const b = git.bundledGit();
      const which = chosen === git.BUNDLED ? (b ? 'bundled' : 'system') : chosen ? 'custom' : 'system';
      if (!gitVersions.has(chosen))
        gitVersions.set(
          chosen,
          await (
            which === 'bundled' && b
              ? git.gitVersion(b.bin, b.env)
              : git.gitVersion(chosen === git.BUNDLED || !chosen ? 'git' : chosen)
          ).catch(() => null),
        );
      const version = gitVersions.get(chosen);
      // Only a helper's name: a helper can be a shell snippet with secrets in it.
      const helpers = (await git.credentialHelpers().catch(() => [])).map((h) =>
        h.startsWith('!') ? 'shell command' : path.basename(h.split(/\s+/)[0]).replace(/^git-credential-/, ''),
      );
      return {
        git: `${which === 'bundled' ? 'The git bundled with Git Octa' : which === 'custom' ? 'A git you chose' : 'The git on your PATH'}${version ? `, version ${version}` : ''}`,
        gitContext: { executable: which, version },
        settings: {
          autoPrune: s.general.autoPrune,
          updateSubmodules: s.general.updateSubmodules,
          sshAgent: s.ssh.useAgent,
          sshKeyChosen: !!s.ssh.privateKey,
          credentialHelpers: helpers,
        },
      };
    },
  });
  handle('report:preview', (id) => reporting.preview(typeof id === 'string' ? id : reporting.startManual()));
  const reportKeys = (keys) => (Array.isArray(keys) ? keys.filter((k) => typeof k === 'string') : undefined);
  const reportExtra = (extra) => ({ comment: String(extra?.comment ?? ''), email: String(extra?.email ?? '') });
  handle('report:event', (id, keys, extra) => reporting.event(String(id), reportKeys(keys), reportExtra(extra)));
  handle('report:send', (id, keys, extra) => reporting.send(String(id), reportKeys(keys), reportExtra(extra)));
  handle('report:pending', () => reporting.takePending());
  handle('report:openLogs', async () => {
    const dir = app.getPath('logs');
    await fs.promises.mkdir(dir, { recursive: true });
    const failed = await shell.openPath(dir);
    if (failed) throw new Error(failed);
  });
  // Errors in the page: its own bugs (main.jsx and ErrorBoundary send them).
  listen('report:capture', (_e, error) => {
    if (!error || typeof error !== 'object') return;
    reporting.report({
      kind: 'window',
      message: String(error.message ?? '').slice(0, 4000),
      stack: String(error.stack ?? '').slice(0, 8000),
    });
  });
  // Status bar > Activity Log. Changes come in bursts (a refresh runs several
  // commands), so the open log hears about them at most every 300 ms.
  handle('activity:list', () => activity.list());
  let activityTimer = null;
  activity.onChange(() => {
    activityTimer ??= setTimeout(() => {
      activityTimer = null;
      emit('activity:changed');
    }, 300);
  });
  // Activity Log ▸ Agents: what coding agents did, from the file the MCP
  // server appends to (agent-log.js). Watched once the log first asks.
  let stopAgentLogWatch = null;
  let agentLogTimer = null;
  handle('agents:log', () => {
    const agentLog = require('./agent-log');
    stopAgentLogWatch ??= agentLog.watch(app.getPath('userData'), () => {
      agentLogTimer ??= setTimeout(() => {
        agentLogTimer = null;
        emit('agents:logChanged');
      }, 300);
    });
    return agentLog.read(app.getPath('userData'));
  });
  app.on('will-quit', () => stopAgentLogWatch?.());
  handle('repo:pickDir', async (title) => {
    const r = await dialog.showOpenDialog(win, { title, properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('repo:open', (dir) => openRepo(dir));
  // Folders opened before (or open now) are known; the page asks before
  // opening any other folder a link names.
  handle('app:takeOpens', () => {
    const known = new Set([...openRepos, ...recent.paths(), ...settings.get().favorites]);
    return pendingOpens.splice(0).map((t) => ({ ...t, known: known.has(t.path) }));
  });
  // The Init form. With `hosted`, the repository is created on that host
  // (GitHub, Bitbucket Cloud or Data Center) first, then (with `hosted.clone`)
  // cloned here, given its first commit and pushed.
  handle('repo:create', async (opts = {}) => {
    const name = String(opts.name ?? '').trim();
    if (!name || /[\\/\0]/.test(name) || name === '.' || name === '..')
      throw new Error('Enter a name for the repository');
    if (typeof opts.parent !== 'string' || !path.isAbsolute(opts.parent))
      throw new Error('Choose where to create the repository');
    const dir = path.join(opts.parent, name);
    const branch = String(opts.branch ?? '').trim() || undefined;
    const texts =
      opts.gitignore || opts.license
        ? await hosting.templateTexts({ gitignore: opts.gitignore, license: opts.license })
        : {};
    const hosted = opts.hosted;
    if (hosted) {
      const created = await hosting.createRepo(hosted.provider, {
        owner: hosted.owner,
        project: hosted.project,
        name,
        description: hosted.description,
        private: hosted.private,
      });
      if (!hosted.clone) return { created };
      if (!created.cloneUrl)
        return { created, warning: `Created ${created.slug}, but the server gave no HTTPS address to clone it from.` };
      await git.clone(created.cloneUrl, dir);
      let { warning } = await git.createRepo(dir, { branch, ...texts });
      if (!warning)
        await git.ops.push(dir).catch((e) => {
          warning = `Created ${created.slug}, but pushing the first commit failed: ${e.message}`;
        });
      return { ...(await openRepo(dir)), created, warning };
    }
    const { warning } = await git.createRepo(dir, { branch, ...texts });
    return { ...(await openRepo(dir)), warning };
  });
  handle('init:templates', () => hosting.initTemplates());
  handle('init:accounts', (provider) => hosting.accounts(provider));
  handle('init:projects', (provider, owner) => hosting.projects(provider, owner));
  handle('repo:clone', async (url, dest, opts) => {
    await git.clone(url, dest, {
      depth: opts?.depth,
      since: opts?.since,
      branch: opts?.branch,
      flags: opts?.flags,
      submodules: !!opts?.submodules,
      sparse: Array.isArray(opts?.sparse) ? opts.sparse : null,
      sparseCone: opts?.sparseCone !== false,
      blobless: !!opts?.blobless,
    });
    return openRepo(dest);
  });
  handle('repo:close', (repo) => {
    openRepos.delete(repo);
    if (!openRepos.size) {
      closeWatcher();
      win?.setTitle('Git Octa');
    }
  });
  handle('app:terminal', (repo) => {
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    return openTerminal(repo);
  });
  handle('app:version', () => app.getVersion());
  handle('app:checkUpdates', () => updates.check());
  handle('app:updateState', () => updates.getState());
  handle('app:downloadUpdate', () => updates.download());
  handle('app:installUpdate', () => updates.install());
  handle('app:releaseNote', () => updates.takeReleaseNote());
  handle('app:savePatch', async (text, suggested) => {
    const r = await dialog.showSaveDialog(win, {
      title: 'Save patch',
      defaultPath: path.join(os.homedir(), String(suggested).replace(/[^\w.-]+/g, '-')),
      filters: [{ name: 'Patch files', extensions: ['patch', 'diff'] }],
    });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, String(text));
    return r.filePath;
  });
  // Apply Patch: the file's bytes, unchanged (git reads the patch's own encoding).
  const PATCH_LIMIT = 50 * 1024 * 1024;
  handle('app:pickPatch', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Apply patch',
      properties: ['openFile'],
      filters: [
        { name: 'Patch files', extensions: ['patch', 'diff', 'eml', 'mbox'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const file = r.filePaths[0];
    if ((await fs.promises.stat(file)).size > PATCH_LIMIT) throw new Error('That file is too large to be a patch');
    return { name: path.basename(file), bytes: await fs.promises.readFile(file) };
  });
  handle('app:openFile', async (repo, file) => {
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    const full = path.resolve(repo, String(file));
    if (!full.startsWith(repo + path.sep)) throw new Error('Path is outside the repository');
    const editor = settings.get().tools.editor.trim();
    if (editor) {
      await runTool(editor, { d: repo, f: full }, repo);
      return;
    }
    const err = await shell.openPath(full);
    if (err) throw new Error(err);
  });
  // "Show in folder": the file manager, with the file selected.
  handle('app:showInFolder', (repo, file) => {
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    const full = path.resolve(repo, String(file ?? ''));
    if (full !== repo && !full.startsWith(repo + path.sep)) throw new Error('Path is outside the repository');
    if (full === repo || (fs.existsSync(full) && fs.statSync(full).isDirectory()))
      return shell.openPath(full).then((err) => {
        if (err) throw new Error(err);
      });
    if (!fs.existsSync(full)) throw new Error(`${file} is not in the working copy`);
    shell.showItemInFolder(full);
    return null;
  });
  // The status bar's path: open the repository folder or any folder above it.
  handle('app:openAncestor', async (repo, dir) => {
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    const full = path.resolve(String(dir));
    const rel = path.relative(full, repo);
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('That folder does not contain the repository');
    const err = await shell.openPath(full);
    if (err) throw new Error(err);
  });
  handle('recent:list', () => existing(recent.paths()));
  handle('recent:remove', (p) => recent.remove(p));
  handle('app:home', () => os.homedir());
  handle('app:copy', (text) => clipboard.writeText(String(text)));
  // Preferences ▸ Coding Agents: the agents' command line tools, adding the
  // MCP server to them (installing the git-octa command first when it isn't
  // there or is out of date), and the repositories agents may use.
  const launcherArgs = () => {
    const cli = require('./cli');
    return /** @type {const} */ ([
      cli.appCommand(process, app.getAppPath()),
      cli.mcpCommand(process, app.getAppPath()),
    ]);
  };
  handle('agents:status', async () => {
    const cli = require('./cli');
    const agents = require('./agents');
    const launcher = cli.target(process.platform, process.env);
    return {
      launcher,
      installed: cli.current(...launcherArgs()),
      agents: await Promise.all(Object.keys(agents.AGENTS).map((id) => agents.status(id, launcher))),
    };
  });
  handle('agents:add', async (id) => {
    const agents = require('./agents');
    if (!Object.hasOwn(agents.AGENTS, id)) throw new Error(`Unknown agent: ${id}`);
    const launcher = await require('./cli').ensure(...launcherArgs());
    return launcher ? agents.add(id, launcher) : null;
  });
  // Agent tasks (agent-tasks.js): an agent started in a terminal in a worktree.
  handle('agents:tasks', () => require('./agent-tasks').list());
  handle('agents:startTask', async (dir, agent, task, branch) => {
    // Only a repository's top folder: the worktree the task was made in.
    if ((await git.toplevel(dir).catch(() => null)) !== dir) throw new Error(`${dir} is not a repository's folder`);
    return require('./agent-tasks').start({
      dir,
      agent,
      task,
      branch: typeof branch === 'string' ? branch : null,
      which,
      spawnDetached,
    });
  });
  handle('agents:forgetTask', (dir) => require('./agent-tasks').forget(dir));
  handle('agents:repos', () => {
    const { agentAccess } = require('./agent-access');
    return Object.entries(settings.get().repos)
      .map(([dir, r]) => ({ path: dir, ...agentAccess(r) }))
      .filter((r) => r.read)
      .map(({ read, ...r }) => r); // eslint-disable-line no-unused-vars
  });
  handle('avatar:github', (repo, email) => avatars.lookup(openRepos.has(repo) ? repo : null, email));
  // Pull requests and issues for the left panel (GitHub, Bitbucket Cloud and
  // Data Center); their credentials under Preferences > Integrations (kept
  // with the other secrets).
  handle('hosting:list', (repo) => {
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    return hosting.list(repo);
  });
  handle('hosting:call', (repo, action, remote, ...args) => {
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    return hosting.call(repo, action, remote, ...args);
  });
  handle('hosting:templates', (repo) => {
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    return hosting.templates(repo);
  });
  handle('hosting:status', (provider) => hosting.status(provider));
  handle('hosting:setToken', (provider, value) => hosting.setToken(provider, value));
  handle('hosting:connectStart', (provider) => hosting.connectStart(provider));
  // Come back to the front once the browser sends the sign-in back.
  handle('hosting:connectWait', async (provider) => {
    const next = await hosting.connectWait(provider);
    if (next && win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    return next;
  });
  handle('hosting:connectCancel', (provider) => hosting.connectCancel(provider));
  handle('hosting:repos', (provider) => hosting.repos(provider));
  listen('menu:state', (_e, next) => menu.update(next));
  listen('askpass:reply', (_e, id, value, useConnected) => askpass.reply(id, value, useConnected === true));
  // A desktop notification was clicked: bring the window forward.
  listen('window:focus', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!w) return;
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  });
  // A panel couldn't show (the page's error boundary): load the page again.
  // The page can't reload itself, since will-navigate stops every navigation.
  listen('window:reload', (e) => e.sender.reload());
  // Preferences > UI: native window chrome follows the app theme.
  listen('window:theme', (_e, theme) => {
    if (['dark', 'light', 'system'].includes(theme)) nativeTheme.themeSource = theme;
  });
  // Preferences > UI: the window/taskbar icon follows the chosen logo.
  listen('window:icon', (e, variant) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w) w.setIcon(path.join(__dirname, '..', 'assets', variant === 'light' ? 'icon-light.png' : 'icon.png'));
  });

  // Preferences. Only these sections can be written from the page.
  const prefs = async () => ({
    ...ai.describe(),
    tools: settings.get().tools,
    general: settings.get().general,
    ssh: settings.get().ssh,
    reporting: settings.get().reporting,
    agents: settings.get().agents,
    reportingAvailable: reporting.available(),
    credentialHelpers: await git.credentialHelpers(),
  });
  handle('settings:get', () => prefs());
  handle('settings:update', (patch) => {
    const allowed = {};
    for (const k of ['ai', 'tools', 'general', 'ssh', 'reporting'])
      if (patch && typeof patch[k] === 'object') allowed[k] = patch[k];
    const askFirst = /** @type {any} */ (patch)?.agents?.askFirst;
    if (typeof askFirst === 'boolean') allowed.agents = { askFirst };
    // Only the switches Preferences > Privacy has.
    if (allowed.reporting) {
      const r = allowed.reporting;
      const fields = Object.fromEntries(
        reporting.DETAILS.filter((k) => typeof r.fields?.[k] === 'boolean').map((k) => [k, r.fields[k]]),
      );
      allowed.reporting = {
        ...(typeof r.enabled === 'boolean' ? { enabled: r.enabled } : {}),
        ...(typeof r.choose === 'boolean' ? { choose: r.choose } : {}),
        ...(Object.keys(fields).length ? { fields } : {}),
      };
    }
    settings.update(allowed);
    applyGeneral();
    return prefs();
  });
  handle('tools:detect', () => detectTools());
  handle('fonts:list', () => systemFonts());
  handle('ssh:generate', () => generateSshKey());
  handle('profiles:get', () => profilesGet());
  handle('dialog:folder', async (title, defaultPath) => {
    const r = await dialog.showOpenDialog(win, {
      title: String(title || 'Choose a folder'),
      defaultPath: typeof defaultPath === 'string' ? defaultPath : undefined,
      properties: ['openDirectory', 'showHiddenFiles'],
    });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('profiles:save', (next) => profilesSave(next));
  handle('ssh:browse', async (kind) => {
    const r = await dialog.showOpenDialog(win, {
      title: kind === 'public' ? 'Choose your SSH public key' : 'Choose your SSH private key',
      defaultPath: sshDir(),
      properties: ['openFile', 'showHiddenFiles'],
    });
    if (r.canceled) return settings.get().ssh;
    const file = r.filePaths[0];
    // Picking one half fills in the other when it sits next to it.
    const patch =
      kind === 'public'
        ? {
            publicKey: file,
            ...(file.endsWith('.pub') && fs.existsSync(file.slice(0, -4)) ? { privateKey: file.slice(0, -4) } : {}),
          }
        : { privateKey: file, ...(fs.existsSync(`${file}.pub`) ? { publicKey: `${file}.pub` } : {}) };
    settings.update({ ssh: patch });
    applyGeneral();
    return settings.get().ssh;
  });
  const publicKey = async () => {
    const file = settings.get().ssh.publicKey;
    if (!file) throw new Error('Choose or generate an SSH public key first');
    return (await fs.promises.readFile(file, 'utf8')).trim();
  };
  handle('ssh:publicKey', () => publicKey());
  // Preferences > SSH > Add to GitHub / Bitbucket: the public key on the connected account.
  handle('ssh:addToHost', async (provider) => {
    const key = await publicKey();
    if (!/^(ssh-|ecdsa-|sk-)\S+ \S+/.test(key)) throw new Error('That file is not an OpenSSH public key');
    await hosting.addSshKey(provider, key, `Git Octa (${os.hostname()})`);
  });
  // Open the repository folder in the external editor (Preferences > External Tools).
  handle('app:openRepoInEditor', async (repo) => {
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    const cmd = settings.get().tools.editorRepo.trim();
    if (cmd) return runTool(cmd, { d: repo }, repo);
    const err = await shell.openPath(repo);
    if (err) throw new Error(err);
    return null;
  });
  handle('gitexe:get', () => gitExecutables());
  handle('gitexe:set', (p) => setGitExecutable(p));
  handle('gitexe:browse', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose a git executable',
      properties: ['openFile', 'showHiddenFiles'],
    });
    return r.canceled ? null : setGitExecutable(r.filePaths[0]);
  });
  // Preferences > Commit Signing: the global git config.
  const home = os.homedir();
  handle('signing:get', () => git.ops.signingConfig(home, true));
  handle('signing:set', async (values) => {
    await git.ops.setSigningConfig(home, values, true);
    return git.ops.signingConfig(home, true);
  });
  handle('signing:keys', (format) => git.ops.signingKeys(home, format));
  handle('signing:generate', (passphrase) => git.ops.gpgGenerateKey(home, passphrase));
  handle('signing:publicKey', () => git.ops.publicKey(home));
  handle('signing:browse', async (kind) => {
    const r = await dialog.showOpenDialog(win, {
      title: kind === 'key' ? 'Choose an SSH public key' : 'Choose the signing program',
      defaultPath: kind === 'key' ? path.join(home, '.ssh') : undefined,
      properties: ['openFile', 'showHiddenFiles'],
    });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('settings:repo', (repo) => settings.get().repos[repo] ?? {});
  handle('settings:setRepo', (repo, value) => {
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    settings.update({ repos: { [repo]: value } });
    return settings.get().repos[repo];
  });
  // Dashboard. These only touch repositories the user has opened before.
  const known = (dir) => {
    if (!recent.paths().includes(dir) && !settings.get().favorites.includes(dir)) throw new Error('Unknown repository');
    return dir;
  };
  handle('dash:favorites', () => existing(settings.get().favorites));
  handle('dash:toggleFavorite', (dir) => {
    const favs = settings.get().favorites;
    const next = favs.includes(dir) ? favs.filter((p) => p !== dir) : [...favs, known(dir)];
    settings.update({ favorites: next });
    return next;
  });
  handle('dash:summary', (dir) => git.repoSummary(known(dir)));
  // A repository's row menu: open it elsewhere without opening it here.
  handle('dash:openFolder', async (dir) => {
    const err = await shell.openPath(known(dir));
    if (err) throw new Error(err);
  });
  handle('dash:terminal', (dir) => openTerminal(known(dir)));
  handle('dash:editor', async (dir) => {
    const cmd = settings.get().tools.editorRepo.trim();
    if (cmd) return runTool(cmd, { d: known(dir) }, dir);
    const err = await shell.openPath(known(dir));
    if (err) throw new Error(err);
    return null;
  });
  handle('dash:fetch', (dir) => git.fetchQuiet(known(dir)));
  handle('dash:pull', (dir) => git.pullQuiet(known(dir)));
  handle('gitconfig:get', () => git.globalConfig());
  handle('gitconfig:set', (key, value) => git.setGlobalConfig(key, value));
  handle('gitconfig:trust', (dir) => git.trustFolder(dir));

  // AI (bring your own key).
  handle('ai:setKey', (provider, key) => {
    if (!Object.hasOwn(ai.PROVIDERS, provider)) throw new Error(`Unknown AI provider: ${provider}`);
    settings.setKey(provider, key);
    return settings.keyStatus();
  });
  handle('ai:test', (provider) => ai.test(provider));
  handle('ai:models', (provider) => ai.listModels(provider));
  handle('ai:commitMessage', async (repo, amend) => {
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    return ai.commitMessage(await git.ops.aiCommitContext(repo, typeof amend === 'string' ? amend : !!amend));
  });
  // Regroup commits with AI: the plan (the commits' changes as units) and
  // the AI's grouping of them; nothing changes until regroupApply.
  handle('ai:regroup', async (repo, newest, oldest) => {
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    const plan = await git.ops.regroupPlan(repo, newest, oldest);
    const ctx = await git.ops.aiCommitContext(repo, newest);
    const proposal = await ai.regroup({
      ...plan,
      branch: ctx.branch,
      repoMessages: ctx.repoMessages,
      authorMessages: ctx.authorMessages,
    });
    return { plan, ...proposal };
  });
  handle('ai:stashMessage', async (repo) => {
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    return ai.stashMessage(await git.ops.aiStashContext(repo));
  });

  createWindow();
  updates.start({
    onState: (s) => emit('updates:state', s),
    enabled: () => settings.get().general.checkUpdates !== false,
  });
  // Settings, keys or recent repositories that couldn't be read were moved
  // aside (electron/store.js) and the app started without them.
  if (store.corrupted.length)
    dialog.showMessageBox(win, {
      type: 'warning',
      message: "Some of Git Octa's saved settings couldn't be read",
      detail: `They were moved aside and Git Octa started without them:\n\n${store.corrupted
        .map((c) => `${path.basename(c.file)} → ${c.backup}`)
        .join('\n')}`,
    });
});

app.on('window-all-closed', () => app.quit());
// Network commands run in their own process group, so they don't end with the app.
app.on('will-quit', () => git.cancelAll());
