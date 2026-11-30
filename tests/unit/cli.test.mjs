// The git-octa terminal command that "Install Command Line Tool…" writes, and
// the scripts New Agent Task runs, as text.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';

const APP = path.resolve(import.meta.dirname, '..', '..');
const require = createRequire(import.meta.url);
const { appCommand, mcpCommand, launcher, target } = require(APP + '/electron/cli.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'octa-cli-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('appCommand', () => {
  test('the installed executable', () => {
    assert.deepEqual(appCommand({ execPath: '/opt/Git Octa/git-octa', env: {} }, '/x'), ['/opt/Git Octa/git-octa']);
  });
  test('the AppImage file, not its mount', () => {
    const proc = { execPath: '/tmp/.mount_x/git-octa', env: { APPIMAGE: '/home/me/Git Octa.AppImage' } };
    assert.deepEqual(appCommand(proc, '/x'), ['/home/me/Git Octa.AppImage']);
  });
  test('electron and the app folder in development', () => {
    assert.deepEqual(appCommand({ execPath: '/e/electron', env: {}, defaultApp: true }, '/src/git-octa'), [
      '/e/electron',
      '/src/git-octa',
    ]);
  });
});

describe('mcpCommand', () => {
  test('a packaged build finds the server from the running binary', () => {
    const [exe, flag, code] = mcpCommand({ execPath: '/opt/Git Octa/git-octa', env: {} }, '/opt/x/app.asar');
    assert.equal(exe, '/opt/Git Octa/git-octa');
    assert.equal(flag, '-e');
    assert.match(code, /process\.resourcesPath/);
    assert.match(code, /app\.asar\/electron\/mcp\.js/);
    // No quotes: the same text goes in a .cmd file and a shell script.
    assert.doesNotMatch(code, /["']/);
  });
  test('the AppImage file, not its mount', () => {
    const proc = { execPath: '/tmp/.mount_x/git-octa', env: { APPIMAGE: '/home/me/Git Octa.AppImage' } };
    assert.equal(mcpCommand(proc, '/x')[0], '/home/me/Git Octa.AppImage');
  });
  test('the script itself in development', () => {
    assert.deepEqual(mcpCommand({ execPath: '/e/electron', env: {}, defaultApp: true }, '/src/git-octa'), [
      '/e/electron',
      path.join('/src/git-octa', 'electron', 'mcp.js'),
    ]);
  });
});

describe('target', () => {
  test('per platform', () => {
    assert.equal(target('darwin', {}), '/usr/local/bin/git-octa');
    assert.equal(target('linux', {}), path.join(os.homedir(), '.local', 'bin', 'git-octa'));
    assert.equal(
      target('win32', { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }),
      path.join('C:\\Users\\me\\AppData\\Local', 'git-octa', 'bin', 'git-octa.cmd'),
    );
  });
});

describe('launcher', () => {
  test('Windows: start with the arguments, % doubled', () => {
    const exe = 'C:\\Program Files\\Git Octa 100%\\Git Octa.exe';
    const text = launcher('win32', [exe], [exe, '-e', 'x()']);
    assert.match(text, /\r\nstart "" "C:\\Program Files\\Git Octa 100%%\\Git Octa\.exe" %\*\r\nexit \/b\r\n/);
  });

  test('Windows: mcp and --json run the server in node mode, in the foreground', () => {
    const exe = 'C:\\Git Octa\\Git Octa.exe';
    const text = launcher('win32', [exe], [exe, '-e', 'x()']);
    assert.match(text, /\r\nif \/i "%~1"=="mcp" goto mcp\r\nif \/i "%~1"=="--json" goto mcp\r\n/);
    // setlocal: node mode must not stay set in the terminal it ran from.
    assert.match(
      text,
      /\r\n:mcp\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"C:\\Git Octa\\Git Octa\.exe" "-e" "x\(\)" -- %\*\r\n$/,
    );
  });
});

// New Agent Task: the script the terminal runs, and which terminal.
describe('agent tasks', () => {
  const tasks = require(APP + '/electron/agent-tasks.js');

  test('macOS and Linux: a shell script that reads the task from a file, removes its folder and goes to the worktree', () => {
    const s = tasks.script('darwin', { dir: "/w/it's", bin: '/bin/claude', promptFile: '/t/task.txt', folder: '/t' });
    assert.equal(s.ext, '.command');
    assert.ok(
      s.text.startsWith(
        `#!/bin/sh\ntask="$(cat '/t/task.txt')"\nrm -rf '/t'\ncd '/w/it'\\''s' || exit 1\n'/bin/claude' "$task"\n`,
      ),
      s.text,
    );
    assert.equal(tasks.script('linux', { dir: '/w', bin: '/b', promptFile: '/p', folder: '/t' }).ext, '.sh');
  });

  test('Windows: a PowerShell script with single quotes doubled', () => {
    const s = tasks.script('win32', {
      dir: "C:\\it's",
      bin: 'C:\\npm\\claude.cmd',
      promptFile: 'C:\\t\\task.txt',
      folder: 'C:\\t',
    });
    assert.equal(s.ext, '.ps1');
    assert.equal(
      s.text,
      [
        "$task = Get-Content -Raw -LiteralPath 'C:\\t\\task.txt'",
        "Remove-Item -LiteralPath 'C:\\t' -Recurse -Force -ErrorAction SilentlyContinue",
        "Set-Location -LiteralPath 'C:\\it''s'",
        "& 'C:\\npm\\claude.cmd' $task",
        '',
      ].join('\r\n'),
    );
  });

  test('which terminal runs it on each system', async () => {
    const only =
      (...names) =>
      async (bin) =>
        names.includes(bin) ? `/usr/bin/${bin}` : null;
    assert.deepEqual(await tasks.terminalCommand('darwin', '/w', '/t/s.command', only(), {}), ['open', '/t/s.command']);
    assert.deepEqual(await tasks.terminalCommand('linux', '/w', '/t/s.sh', only('kitty', 'xterm'), {}), [
      'kitty',
      '--directory',
      '/w',
      'sh',
      '/t/s.sh',
    ]);
    assert.deepEqual(await tasks.terminalCommand('linux', '/w', '/t/s.sh', only('foot'), { TERMINAL: 'foot' }), [
      'foot',
      '-e',
      'sh',
      '/t/s.sh',
    ]);
    assert.equal(await tasks.terminalCommand('linux', '/w', '/t/s.sh', only(), {}), null);
    const ps = ['powershell.exe', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', 'C:\\t\\s.ps1'];
    assert.deepEqual(await tasks.terminalCommand('win32', 'C:\\w', 'C:\\t\\s.ps1', only('wt'), {}), [
      'wt',
      '-d',
      'C:\\w',
      ...ps,
    ]);
    assert.deepEqual(await tasks.terminalCommand('win32', 'C:\\w', 'C:\\t\\s.ps1', only(), {}), ps);
    assert.deepEqual(
      await tasks.terminalCommand('linux', '/w', '/t/s.sh', only(), { GITOCTA_AGENT_TERMINAL: '/bin/sh' }),
      ['/bin/sh', '/t/s.sh'],
    );
  });
});

test(
  'an install that fails for another reason is an error',
  { skip: process.platform === 'win32' && 'posix paths' },
  async () => {
    const { install } = require(APP + '/electron/cli.js');
    const file = path.join(tmp, 'a-file');
    fs.writeFileSync(file, '');
    const saved = process.env.GITOCTA_CLI_TARGET;
    process.env.GITOCTA_CLI_TARGET = path.join(file, 'git-octa');
    try {
      await assert.rejects(install(['/x'], ['x', 'mcp']), { code: 'EEXIST' });
    } finally {
      if (saved === undefined) delete process.env.GITOCTA_CLI_TARGET;
      else process.env.GITOCTA_CLI_TARGET = saved;
    }
  },
);

test('the terminals each system offers open in the folder', () => {
  const { TERMINALS_BY_PLATFORM } = require(APP + '/electron/external-tools.js');
  for (const [platform, list] of Object.entries(TERMINALS_BY_PLATFORM))
    for (const [id, label, argv] of list) {
      const args = argv('/w');
      assert.ok(label && args[0], `${platform} ${id}`);
      // A few start in the current folder: the caller runs them there.
      if (!['xterm', 'pwsh', 'powershell', 'cmd'].includes(id))
        assert.ok(
          args.some((a) => a.includes('/w')),
          id,
        );
    }
});

test('agent tasks: each Linux terminal runs the script in the worktree', async () => {
  const tasks = require(APP + '/electron/agent-tasks.js');
  const ids = ['konsole', 'gnome-terminal', 'xfce4-terminal', 'alacritty', 'kitty', 'wezterm', 'foot', 'xterm'];
  for (const id of ids) {
    const argv = await tasks.terminalCommand(
      'linux',
      '/w',
      '/t/s.sh',
      async (b) => (b === id ? `/usr/bin/${b}` : null),
      {},
    );
    assert.equal(argv[0], id);
    assert.equal(argv.at(-1), '/t/s.sh');
    if (id !== 'xterm')
      assert.ok(
        argv.some((a) => a.includes('/w')),
        id,
      );
  }
});
