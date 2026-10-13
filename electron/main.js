const { app, BrowserWindow, ipcMain, dialog, clipboard, shell } = require('electron');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const git = require('./git');
const askpass = require('./askpass-server');
const recent = require('./recent');

// Lets tests (or a second profile) keep app data apart from the default.
if (process.env.GITOCTA_USER_DATA) app.setPath('userData', process.env.GITOCTA_USER_DATA);

let win = null;
// Repositories open in tabs. The renderer may only run git in one of these.
const openRepos = new Set();
let watchers = [];

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 600,
    title: 'Git Octa',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    backgroundColor: '#1a1d23',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  if (process.env.GITOCTA_DEBUG) {
    win.webContents.on('console-message', (e) => console.log(`[renderer:${e.level}] ${e.message}`));
  }
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.on('closed', () => { win = null; });
}

// Every handler returns { ok, data } / { ok, error } so error messages
// survive the IPC boundary intact.
function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (e) {
      return { ok: false, error: e?.message || String(e) };
    }
  });
}

function closeWatcher() {
  for (const w of watchers) w.close();
  watchers = [];
}

function watchGitDir(dir) {
  closeWatcher();
  let timer = null;
  const changed = (_evt, file) => {
    if (file && (file.startsWith('objects') || file.endsWith('.lock'))) return;
    clearTimeout(timer);
    timer = setTimeout(() => win?.webContents.send('repo:changed'), 250);
  };
  // The recursive watcher can miss files that git renames into place (it
  // may report only "config.lock"), so the top level (config, HEAD, index,
  // packed-refs) is also watched directly.
  for (const recursive of [true, false]) {
    try {
      const w = fs.watch(dir, { recursive }, changed);
      w.on('error', () => {});
      watchers.push(w);
    } catch {
      // Watching is a convenience; the UI also refreshes on focus.
    }
  }
}

// Terminal emulators tried in order, each with how it takes a start directory.
const TERMINALS = [
  ['konsole', (d) => ['--workdir', d]],
  ['gnome-terminal', (d) => [`--working-directory=${d}`]],
  ['kgx', (d) => [`--working-directory=${d}`]],
  ['xfce4-terminal', (d) => [`--working-directory=${d}`]],
  ['alacritty', (d) => ['--working-directory', d]],
  ['kitty', (d) => ['--directory', d]],
  ['wezterm', (d) => ['start', '--cwd', d]],
  ['foot', (d) => [`--working-directory=${d}`]],
  ['xterm', () => []],
];

function openTerminal(dir) {
  const preferred = process.env.TERMINAL ? [[process.env.TERMINAL, () => []]] : [];
  for (const [bin, args] of [...preferred, ...TERMINALS]) {
    if (spawnSync('which', [bin]).status !== 0) continue;
    spawn(bin, args(dir), { cwd: dir, detached: true, stdio: 'ignore' }).unref();
    return bin;
  }
  throw new Error('No terminal emulator found. Set the TERMINAL environment variable.');
}

async function openRepo(dir) {
  const top = await git.toplevel(dir);
  openRepos.add(top);
  recent.add(top);
  watchGitDir(await git.gitDir(top));
  win?.setTitle(`${path.basename(top)} — Git Octa`);
  return { path: top, name: path.basename(top) };
}

app.whenReady().then(async () => {
  git.setEnv(await askpass.start(() => win));

  handle('git', (op, repo, ...args) => {
    if (!Object.hasOwn(git.ops, op)) throw new Error(`Unknown operation: ${op}`);
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    return git.ops[op](repo, ...args);
  });
  handle('repo:pickDir', async (title) => {
    const r = await dialog.showOpenDialog(win, { title, properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('repo:open', (dir) => openRepo(dir));
  handle('repo:init', async (dir) => {
    await git.init(dir);
    return openRepo(dir);
  });
  handle('repo:clone', async (url, dest, opts) => {
    await git.clone(url, dest, {
      depth: opts?.depth, submodules: !!opts?.submodules, sparse: Array.isArray(opts?.sparse) ? opts.sparse : null,
      sparseCone: opts?.sparseCone !== false, blobless: !!opts?.blobless,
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
  handle('app:openFile', async (repo, file) => {
    if (!openRepos.has(repo)) throw new Error('That repository is not open');
    const full = path.resolve(repo, String(file));
    if (!full.startsWith(repo + path.sep)) throw new Error('Path is outside the repository');
    const err = await shell.openPath(full);
    if (err) throw new Error(err);
  });
  handle('recent:list', () => recent.list());
  handle('recent:remove', (p) => recent.remove(p));
  handle('app:home', () => os.homedir());
  handle('app:copy', (text) => clipboard.writeText(String(text)));
  ipcMain.on('askpass:reply', (_e, id, value) => askpass.reply(id, value));

  createWindow();
});

app.on('window-all-closed', () => app.quit());
