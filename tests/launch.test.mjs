// Opening repositories from the command line and from git-octa:// links.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';

const APP = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const { fromArgv, fromUrl, outdatedLauncher } = require(APP + '/electron/launch.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'octa-launch-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('fromUrl', () => {
  test('a repository, with a commit and a branch', () => {
    assert.deepEqual(fromUrl('git-octa://open?path=%2Fsrc%2Fdemo&commit=ABC1234&branch=feature%2Flogin'), {
      path: path.normalize('/src/demo'),
      link: true,
      commit: 'ABC1234',
      branch: 'feature/login',
    });
  });
  test('drops a commit that is not a sha and a branch that looks like an option', () => {
    assert.deepEqual(fromUrl('git-octa://open?path=/src/demo&commit=HEAD~1&branch=--upload-pack=x'), {
      path: path.normalize('/src/demo'),
      link: true,
    });
    assert.equal(fromUrl('git-octa://open?path=/src/demo&branch=a%0Ab').branch, undefined);
  });
  test('refuses network shares, on Windows and elsewhere', () => {
    for (const share of [
      '//server/share/repo',
      '%5C%5Cserver%5Cshare',
      '%2F%5Cserver%5Cshare',
      '%5C%5C%3F%5CUNC%5Cserver%5Cs',
    ])
      for (const p of [path.posix, path.win32])
        assert.equal(
          fromUrl(`git-octa://open?path=${share}`, p),
          null,
          `${share} (${p === path.win32 ? 'win32' : 'posix'})`,
        );
    assert.deepEqual(fromUrl('git-octa://open?path=C%3A%5Csrc%5Cdemo', path.win32), {
      path: 'C:\\src\\demo',
      link: true,
    });
  });
  test('refuses other actions, schemes and relative paths', () => {
    assert.equal(fromUrl('git-octa://delete?path=/src/demo'), null);
    assert.equal(fromUrl('https://open?path=/src/demo'), null);
    assert.equal(fromUrl('git-octa://open?path=demo'), null);
    assert.equal(fromUrl('git-octa://open'), null);
    assert.equal(fromUrl('not a url'), null);
  });
});

describe('fromArgv', () => {
  test('an outdated launcher passing git-octa --json opens nothing', () => {
    const argv = ['/bin/electron', '/app', '--json', 'log', '--limit', '20'];
    assert.deepEqual(fromArgv(argv, tmp, 2), []);
    assert.equal(outdatedLauncher(argv), true);
    assert.equal(outdatedLauncher(['/bin/electron', '/app', '.']), false);
  });

  test('skips the executable and options, resolves paths against the folder it ran in', () => {
    fs.mkdirSync(path.join(tmp, 'repo'));
    assert.deepEqual(fromArgv(['/bin/electron', '/app', '--inspect', '.', 'repo'], tmp, 2), [
      { path: tmp, link: false },
      { path: path.join(tmp, 'repo'), link: false },
    ]);
  });
  test("Chromium's switches before the app's folder (a second instance) don't shift it", () => {
    assert.deepEqual(fromArgv(['/bin/electron', '--allow-file-access-from-files', '/app', '.'], tmp, 2), [
      { path: tmp, link: false },
    ]);
    assert.deepEqual(fromArgv(['C:\\Git Octa\\Git Octa.exe', '--original-process-start-time=1', 'repo'], tmp, 1), [
      { path: path.join(tmp, 'repo'), link: false },
    ]);
  });
  test('a file opens its folder; a missing path is kept for the error', () => {
    fs.writeFileSync(path.join(tmp, 'repo', 'a.txt'), '');
    assert.deepEqual(fromArgv(['git-octa', 'repo/a.txt', 'missing'], tmp, 1), [
      { path: path.join(tmp, 'repo'), link: false },
      { path: path.join(tmp, 'missing'), link: false },
    ]);
  });
  test('a link on the command line (Windows and Linux)', () => {
    assert.deepEqual(fromArgv(['git-octa', 'git-octa://open?path=/src/demo'], tmp, 1), [
      { path: path.normalize('/src/demo'), link: true },
    ]);
  });
});
