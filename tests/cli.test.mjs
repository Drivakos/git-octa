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
const { appCommand, launcher, target } = require(APP + '/electron/cli.js');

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
    const text = launcher('win32', ['C:\\Program Files\\Git Octa 100%\\Git Octa.exe']);
    assert.match(text, /\r\nstart "" "C:\\Program Files\\Git Octa 100%%\\Git Octa\.exe" %\*\r\n$/);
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
      fs.writeFileSync(cmd, launcher('linux', [app, '/app dir']), { mode: 0o755 });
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
});
