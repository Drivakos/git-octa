// The git-octa terminal command that "Install Command Line Tool…" writes.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';

const APP = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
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

  test('Windows: mcp runs the server in node mode, in the foreground', () => {
    const exe = 'C:\\Git Octa\\Git Octa.exe';
    const text = launcher('win32', [exe], [exe, '-e', 'x()']);
    assert.match(text, /\r\nif \/i "%~1"=="mcp" goto mcp\r\n/);
    // setlocal: node mode must not stay set in the terminal it ran from.
    assert.match(
      text,
      /\r\n:mcp\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"C:\\Git Octa\\Git Octa\.exe" "-e" "x\(\)"\r\n$/,
    );
  });

  test(
    'macOS and Linux: passes the arguments and the folder it ran in',
    { skip: process.platform === 'win32' },
    async () => {
      // A stand-in for the app with a quote and a space in its path.
      const app = path.join(tmp, "Git Octa's", 'app');
      const out = path.join(tmp, 'out.txt');
      fs.mkdirSync(path.dirname(app), { recursive: true });
      fs.writeFileSync(
        app,
        `#!/bin/sh\n{ pwd; for a in "$@"; do echo "$a"; done; } > '${out}.part' && mv '${out}.part' '${out}'\n`,
        {
          mode: 0o755,
        },
      );
      const cmd = path.join(tmp, 'git-octa');
      fs.writeFileSync(cmd, launcher('linux', [app, '/app dir'], [app, 'mcp.js']), { mode: 0o755 });
      const repo = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'repo-')));

      const started = Date.now();
      execFileSync(cmd, ['.', 'a b'], { cwd: repo });
      // It returns without waiting for the app, which runs in the background.
      while (!fs.existsSync(out)) {
        if (Date.now() - started > 5000) assert.fail('the app was not started');
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.deepEqual(fs.readFileSync(out, 'utf8').trim().split('\n'), [repo, '/app dir', '.', 'a b']);
    },
  );

  test(
    'macOS and Linux: mcp runs in the foreground in node mode, on the caller’s stdin and stdout',
    { skip: process.platform === 'win32' },
    () => {
      // A stand-in for the app binary: echoes its node-mode flag, arguments and input.
      const app = path.join(tmp, 'node-app');
      fs.writeFileSync(app, '#!/bin/sh\necho "node=$ELECTRON_RUN_AS_NODE $*"\ncat\n', { mode: 0o755 });
      const cmd = path.join(tmp, 'git-octa-mcp');
      fs.writeFileSync(cmd, launcher('linux', [app, '/app dir'], [app, '-e', 'x()']), { mode: 0o755 });
      const out = execFileSync(cmd, ['mcp'], { input: '{"jsonrpc":"2.0"}\n', encoding: 'utf8' });
      assert.equal(out, 'node=1 -e x()\n{"jsonrpc":"2.0"}\n');
    },
  );
});
