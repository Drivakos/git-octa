// Starts Git Octa from this checkout on macOS, Windows and Linux, rebuilding
// the interface first if anything it's built from is newer than dist/.
// bin/git-octa (macOS, Linux) and bin\git-octa.cmd (Windows) run it.
// Arguments open repositories: `git-octa .`, `git-octa <path>`, or a
// git-octa:// link. Electron runs in the caller's folder, so relative paths
// resolve there. `git-octa mcp` runs the MCP server for coding agents
// (electron/mcp.js) in this node instead, on this process's stdin and stdout,
// and `git-octa --json <tool>` one of its tools.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const APP = path.resolve(__dirname, '..');
const SOURCES = ['src', 'index.html', 'vite.config.js'];

const mtime = (p) => fs.statSync(p, { throwIfNoEntry: false })?.mtimeMs ?? 0;
// Whether `p` (a file, or a folder and everything in it) changed after `time`.
function newer(p, time) {
  const stat = fs.statSync(p, { throwIfNoEntry: false });
  if (!stat) return false;
  if (stat.mtimeMs > time) return true;
  return stat.isDirectory() && fs.readdirSync(p).some((name) => newer(path.join(p, name), time));
}

function launchApp() {
  const builtAt = mtime(path.join(APP, 'dist', 'index.html'));
  if (!builtAt || SOURCES.some((p) => newer(path.join(APP, p), builtAt))) {
    const vite = path.join(APP, 'node_modules', 'vite', 'bin', 'vite.js');
    const build = spawnSync(process.execPath, [vite, 'build', '--logLevel', 'error'], { cwd: APP, stdio: 'inherit' });
    if (build.status !== 0) process.exit(build.status ?? 1);
  }

  // The electron package exports its binary's path for this platform
  // (Electron.app on macOS, electron.exe on Windows).
  let electron;
  try {
    electron = require(path.join(APP, 'node_modules', 'electron'));
  } catch (e) {
    console.error(`${e.message}\nRun npm install in ${APP}`);
    process.exit(1);
  }
  const child = spawn(electron, [APP, ...process.argv.slice(2)], { stdio: 'inherit' });
  child.on('error', (e) => {
    console.error(e.message);
    process.exit(1);
  });
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}

if (process.argv[2] === 'mcp' || process.argv[2] === '--json') require(path.join(APP, 'electron', 'mcp.js')).start();
else launchApp();
