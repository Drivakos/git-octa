// @ts-check
// The `git-octa` terminal command for installed builds: `git-octa .` opens the
// repository the terminal is in, `git-octa <path>` any other, in the running
// Git Octa if there is one (launch.js reads the arguments). `git-octa mcp`
// runs the MCP server for coding agents (mcp.js) in the foreground instead,
// and `git-octa --json <tool>` one of its tools, printing JSON.
//
// "Install Command Line Tool…" writes a small launcher with this app's path in
// it, so it keeps working for an AppImage and for a development checkout:
//   macOS    /usr/local/bin/git-octa (asks for an administrator password when
//            the folder isn't writable)
//   Linux    ~/.local/bin/git-octa
//   Windows  %LOCALAPPDATA%\git-octa\bin\git-octa.cmd, added to the user's PATH
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileP = promisify(execFile);
const shellQuote = (/** @type {string} */ s) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * The command that starts this app: the executable (the AppImage file, not
 * its temporary mount) and, in development, the app's folder.
 * @param {{ execPath: string, env: NodeJS.ProcessEnv, defaultApp?: boolean }} proc @param {string} appPath
 * @returns {string[]}
 */
function appCommand(proc, appPath) {
  return [proc.env.APPIMAGE || proc.execPath, ...(proc.defaultApp ? [appPath] : [])];
}

// A packaged build's MCP server, found from the running binary: an AppImage
// mounts somewhere new on every run, so the launcher can't name the file.
const MCP_ENTRY = 'require(process.resourcesPath+`/app.asar/electron/mcp.js`).start()';

/**
 * The command that runs the MCP server, with ELECTRON_RUN_AS_NODE set: the
 * app's binary and the server's script (in development, the file itself).
 * @param {{ execPath: string, env: NodeJS.ProcessEnv, defaultApp?: boolean }} proc @param {string} appPath
 * @returns {string[]}
 */
function mcpCommand(proc, appPath) {
  const exe = proc.env.APPIMAGE || proc.execPath;
  return proc.defaultApp ? [exe, path.join(appPath, 'electron', 'mcp.js')] : [exe, '-e', MCP_ENTRY];
}

/**
 * The launcher's text. It starts the app in the background, detached from the
 * terminal; a running Git Octa takes the arguments and the second one quits.
 * `git-octa mcp` and `git-octa --json …` run `mcp` (see mcpCommand) in the
 * foreground, on the caller's stdin and stdout, with the arguments.
 * @param {NodeJS.Platform} platform @param {string[]} command @param {string[]} mcp @returns {string}
 */
function launcher(platform, command, mcp) {
  if (platform === 'win32') {
    // `start` returns at once. Windows paths can't hold quotes; % is doubled.
    const quote = (/** @type {string[]} */ words) => words.map((s) => `"${s.replace(/%/g, '%%')}"`).join(' ');
    return [
      '@echo off',
      'rem Opens repositories in Git Octa: git-octa . or git-octa C:\\path\\to\\repo',
      'rem Coding agents run git-octa mcp, the MCP server, which talks over stdin and stdout,',
      'rem or git-octa --json status (git-octa --json lists the tools).',
      'rem Written by Git Octa (Install Command Line Tool); run that again if the app moves.',
      'if /i "%~1"=="mcp" goto mcp',
      'if /i "%~1"=="--json" goto mcp',
      `start "" ${quote(command)} %*`,
      'exit /b',
      ':mcp',
      'setlocal',
      'set ELECTRON_RUN_AS_NODE=1',
      // -- ends the binary's own options, so --json reaches the script.
      `${quote(mcp)} -- %*`,
      '',
    ].join('\r\n');
  }
  return [
    '#!/bin/sh',
    '# Opens repositories in Git Octa: git-octa . or git-octa <path>',
    '# Coding agents run `git-octa mcp`, the MCP server, which talks over stdin and stdout,',
    '# or `git-octa --json status` (`git-octa --json` lists the tools).',
    '# Written by Git Octa (Install Command Line Tool); run that again if the app moves.',
    'if [ "$1" = mcp ] || [ "$1" = --json ]; then',
    // -- ends the binary's own options, so --json reaches the script.
    `  ELECTRON_RUN_AS_NODE=1 exec ${mcp.map(shellQuote).join(' ')} -- "$@"`,
    'fi',
    `nohup ${command.map(shellQuote).join(' ')} "$@" </dev/null >/dev/null 2>&1 &`,
    '',
  ].join('\n');
}

/** @param {NodeJS.Platform} platform @param {NodeJS.ProcessEnv} env @returns {string} */
function target(platform, env) {
  // The UI tests install it somewhere of their own.
  if (env.GITOCTA_CLI_TARGET) return env.GITOCTA_CLI_TARGET;
  if (platform === 'darwin') return '/usr/local/bin/git-octa';
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(local, 'git-octa', 'bin', 'git-octa.cmd');
  }
  return path.join(os.homedir(), '.local', 'bin', 'git-octa');
}

// Adds `dir` to the user's PATH (HKCU\Environment) unless it is there. The
// value is read unexpanded and written back as REG_EXPAND_SZ so entries like
// %USERPROFILE%\bin stay as they are. Setting a user variable through .NET
// tells open programs that the environment changed; new terminals see it.
const ADD_TO_PATH = `
$k = 'HKCU:\\Environment'; $d = $env:GITOCTA_BIN
$p = [string](Get-Item $k).GetValue('Path', '', 'DoNotExpandEnvironmentNames')
if (($p -split ';') -notcontains $d) {
  Set-ItemProperty $k -Name Path -Value ((@($p.TrimEnd(';'), $d) | Where-Object { $_ }) -join ';') -Type ExpandString
  [Environment]::SetEnvironmentVariable('GITOCTA_PATH_CHANGED', '1', 'User')
  [Environment]::SetEnvironmentVariable('GITOCTA_PATH_CHANGED', $null, 'User')
}`;

/* c8 ignore start: Windows */
/** @param {string} dir */
async function addToUserPath(dir) {
  await execFileP('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ADD_TO_PATH], {
    env: { ...process.env, GITOCTA_BIN: dir },
    windowsHide: true,
  });
}
/* c8 ignore stop */

/** @param {string} text @param {string} file */
async function writeAsAdmin(text, file) {
  const tmp = path.join(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'git-octa-')), 'git-octa');
  try {
    await fs.promises.writeFile(tmp, text);
    await execFileP('osascript', [
      '-e',
      'on run argv',
      '-e',
      'do shell script "mkdir -p " & quoted form of item 2 of argv & " && install -m 755 " & quoted form of item 1 of argv & " " & quoted form of item 3 of argv with administrator privileges',
      '-e',
      'end run',
      tmp,
      path.dirname(file),
      file,
    ]);
  } finally {
    await fs.promises.rm(path.dirname(tmp), { recursive: true, force: true });
  }
}

/**
 * Installs the command. Returns where, and whether its folder is on PATH, or
 * null when the user cancelled the password prompt.
 * @param {string[]} command @param {string[]} mcp @returns {Promise<{ file: string, onPath: boolean } | null>}
 */
async function install(command, mcp) {
  const file = target(process.platform, process.env);
  const text = launcher(process.platform, command, mcp);
  const dir = path.dirname(file);
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    // A symlink there (say, to a checkout's bin/git-octa) is replaced, not written through.
    await fs.promises.rm(file, { force: true });
    await fs.promises.writeFile(file, text, { mode: 0o755 });
    await fs.promises.chmod(file, 0o755);
  } catch (e) {
    const denied = ['EACCES', 'EPERM', 'EROFS'].includes(/** @type {any} */ (e).code);
    if (process.platform !== 'darwin' || !denied) throw e;
    try {
      await writeAsAdmin(text, file);
    } catch (err) {
      // osascript's "User canceled." (-128)
      if (/-128/.test(String(/** @type {any} */ (err).stderr))) return null;
      throw err;
    }
  }
  /* c8 ignore start: Windows */
  if (process.platform === 'win32') {
    await addToUserPath(dir);
    return { file, onPath: true };
  }
  /* c8 ignore stop */
  const onPath = (process.env.PATH ?? '').split(path.delimiter).includes(dir);
  return { file, onPath };
}

/**
 * Whether the installed command is this app's current launcher (an older one
 * may not know `mcp`, or point at an app that has moved).
 * @param {string[]} command @param {string[]} mcp @returns {boolean}
 */
function current(command, mcp) {
  try {
    return fs.readFileSync(target(process.platform, process.env), 'utf8') === launcher(process.platform, command, mcp);
  } catch {
    return false;
  }
}

/**
 * Installs the command unless the current launcher is already there. Returns
 * its path, or null when the user cancelled the password prompt.
 * @param {string[]} command @param {string[]} mcp @returns {Promise<string | null>}
 */
async function ensure(command, mcp) {
  if (current(command, mcp)) return target(process.platform, process.env);
  return (await install(command, mcp))?.file ?? null;
}

module.exports = { appCommand, mcpCommand, launcher, target, install, current, ensure };
