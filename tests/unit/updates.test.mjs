// The update check's parts that need no app: comparing versions and telling
// which installed formats can update themselves.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';

const APP = path.resolve(import.meta.dirname, '..', '..');
const require = createRequire(import.meta.url);
const { newer, installable, releaseNote } = require(APP + '/electron/updates.js');

describe('newer', () => {
  test('compares each part as a number', () => {
    assert.equal(newer('v1.10.0', '1.9.2'), true);
    assert.equal(newer('0.8.0', '0.7.0'), true);
    assert.equal(newer('0.7.0', '0.7.0'), false);
    assert.equal(newer('0.6.9', '0.7.0'), false);
    assert.equal(newer('1.0', '1.0.0'), false);
  });
  test('a pre-release counts as its release', () => {
    assert.equal(newer('1.0.0-beta.1', '0.9.0'), true);
    assert.equal(newer('1.0.0-beta.1', '1.0.0'), false);
  });
});

describe('releaseNote', () => {
  test('announces a new version with its entry on the changelog', () => {
    assert.deepEqual(releaseNote('0.8.1', '0.9.0'), {
      version: '0.9.0',
      url: 'https://gitocta.com/changelog#v0.9.0',
    });
  });
  test('says nothing on a first install, the same version or a downgrade', () => {
    assert.equal(releaseNote('', '0.9.0'), null);
    assert.equal(releaseNote('0.9.0', '0.9.0'), null);
    assert.equal(releaseNote('0.9.0', '0.8.1'), null);
  });
});

describe('installable', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'octa-updates-'));
  after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const dir = (name, files = []) => {
    const d = path.join(tmp, name);
    fs.mkdirSync(d, { recursive: true });
    for (const f of files) fs.writeFileSync(path.join(d, f), '');
    return d;
  };
  const at = (over) => ({ packaged: true, platform: 'linux', exeDir: dir('empty'), resources: dir('empty'), ...over });

  test('a development build never installs', () => {
    assert.equal(installable(at({ packaged: false, platform: 'darwin' })), false);
  });
  test('the macOS app installs', () => {
    assert.equal(installable(at({ platform: 'darwin' })), true);
  });
  test('the Windows installer installs, the zip does not', () => {
    assert.equal(installable(at({ platform: 'win32', exeDir: dir('nsis', ['Uninstall Git Octa.exe']) })), true);
    assert.equal(installable(at({ platform: 'win32', exeDir: dir('zip', ['Git Octa.exe']) })), false);
  });
  test('the AppImage, deb and rpm install, the tar.gz does not', () => {
    assert.equal(installable(at({ appImage: '/home/ada/Git Octa.AppImage' })), true);
    assert.equal(installable(at({ resources: dir('deb', ['package-type']) })), true);
    assert.equal(installable(at({ resources: dir('targz') })), false);
  });
});

test('installable: a system without an updater never installs', () => {
  assert.equal(installable({ packaged: true, platform: 'aix', exeDir: '/x', resources: '/x' }), false);
});
