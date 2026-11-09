// @ts-check
// Programs outside Git Octa: finding them on PATH, the terminals and editors
// Preferences > External Tools offers, and starting them detached.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const git = require('./git');
const { exists } = require('./paths');
const settings = require('./settings');

/**
 * Where a program runs from: an absolute path that exists, or the first match
 * on PATH (on Windows with PATHEXT's .exe / .cmd / ... added). Null if none.
 * @param {string} bin
 * @returns {Promise<string | null>}
 */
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
/** @param {string} bin */
const installed = async (bin) => (await which(bin)) !== null;

/**
 * Starts a program that outlives the app. Windows can only run .cmd / .bat
 * files (VS Code's `code`, for one) through cmd.exe; paths there can't
 * contain quotes, so quoting every word is enough.
 * @param {string} file @param {string[]} args @param {string} cwd
 */
function spawnDetached(file, args, cwd) {
  const child =
    process.platform === 'win32' && /\.(cmd|bat)$/i.test(file)
      ? /* c8 ignore start: Windows */ spawn(
          process.env.ComSpec || 'cmd.exe',
          ['/d', '/s', '/c', `"${[file, ...args].map((a) => `"${String(a).replace(/"/g, '')}"`).join(' ')}"`],
          { cwd, detached: true, stdio: 'ignore', windowsVerbatimArguments: true, windowsHide: true },
        ) /* c8 ignore stop */
      : spawn(file, args, { cwd, detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}

/** @typedef {[id: string, name: string, argv: (dir: string) => string[], available?: () => boolean | Promise<boolean>]} Terminal */

// Terminals tried in order on this platform: id, name, the command that opens
// one in a directory and, when that command is always there, how to tell
// whether the terminal itself is installed.
/** @param {string} name */
const macApp = (name) => () => exists(`/Applications/${name}.app`);
const gitBash = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'git-bash.exe');
/** @type {Record<string, Terminal[]>} */
const TERMINALS_BY_PLATFORM = {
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
};
const TERMINALS = TERMINALS_BY_PLATFORM[process.platform] ?? [];
/** @param {Terminal} terminal */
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

/** What Preferences > External Tools can offer on this machine. */
async function detect() {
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

/** A command from Preferences > External Tools, split like a shell would
 * (quotes group words). @param {string} cmd */
function splitCommand(cmd) {
  return (cmd.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^(["'])(.*)\1$/, '$2'));
}

/**
 * Runs a command from Preferences > External Tools; "%d" / "%f" become the
 * directory / file. A command without either gets the file at the end.
 * @param {string} cmd @param {{ d?: string, f?: string }} vars @param {string} cwd
 */
async function run(cmd, vars, cwd) {
  const [bin, ...args] = splitCommand(cmd);
  const file = bin && (await which(bin));
  if (!file) throw new Error(`Command not found: ${bin || cmd}. Check Preferences > External Tools.`);
  const filled = args.map((a) => a.replace(/%([df])/g, (_, /** @type {'d' | 'f'} */ k) => vars[k] ?? ''));
  if (!args.some((a) => /%[df]/.test(a)) && vars.f) filled.push(vars.f);
  spawnDetached(file, filled, cwd);
  return bin;
}

/** A terminal in `dir`: the one in Preferences, else $TERMINAL, else the first installed. @param {string} dir */
async function openTerminal(dir) {
  const custom = settings.get().tools.terminal.trim();
  if (custom) return run(custom, { d: dir }, dir);
  const env = process.env.TERMINAL;
  /** @type {Terminal[]} */
  const preferred = env ? [[env, env, () => [env]]] : [];
  for (const terminal of [...preferred, ...TERMINALS]) {
    if (!(await terminalInstalled(terminal))) continue;
    const [bin, ...args] = terminal[2](dir);
    const file = await which(bin);
    if (!file) continue;
    spawnDetached(file, args, dir);
    return terminal[0];
  }
  /* c8 ignore next: Linux; macOS always has Terminal */
  throw new Error('No terminal emulator found. Set the TERMINAL environment variable.');
}

/** A folder in the editor from Preferences > External Tools, else the file manager. @param {string} dir */
async function openFolderInEditor(dir) {
  const { shell } = require('electron');
  const cmd = settings.get().tools.editorRepo.trim();
  if (cmd) return run(cmd, { d: dir }, dir);
  const err = await shell.openPath(dir);
  if (err) throw new Error(err);
  return null;
}

module.exports = {
  which,
  spawnDetached,
  detect,
  splitCommand,
  run,
  openTerminal,
  openFolderInEditor,
  TERMINALS_BY_PLATFORM,
};
