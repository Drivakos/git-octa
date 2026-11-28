// The update check's parts that need no app: comparing versions and telling
// which installed formats can update themselves.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, describe, test } from 'node:test';

const APP = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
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

describe('checkForUpdates', () => {
  test('asks again with the ETag and reuses the release on a 304', async () => {
    const seen = [];
    const server = http.createServer((req, res) => {
      seen.push(req.headers['if-none-match'] ?? null);
      if (req.headers['if-none-match'] === '"v1"') return res.writeHead(304).end();
      res.writeHead(200, { 'Content-Type': 'application/json', ETag: '"v1"' });
      res.end(JSON.stringify({ tag_name: 'v9.0.0', html_url: 'https://github.com/x/y/releases/tag/v9.0.0' }));
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    after(() => server.close());
    // API is read when the module loads, so load a fresh copy for this server.
    process.env.GITOCTA_GITHUB_API = `http://127.0.0.1:${server.address().port}`;
    delete require.cache[require.resolve(APP + '/electron/updates.js')];
    const { checkForUpdates } = require(APP + '/electron/updates.js');
    const first = await checkForUpdates('1.0.0');
    const second = await checkForUpdates('1.0.0');
    // One request per repository, each with its own ETag the second time.
    assert.deepEqual(seen, [null, null, '"v1"', '"v1"']);
    assert.equal(first.latest, '9.0.0');
    assert.deepEqual(second, first);
  });
});

describe('both release repositories', () => {
  const SOURCE = '/repos/Drivakos/git-octa/releases/latest';
  const RELEASES = '/repos/Drivakos/git-octa-releases/releases/latest';
  // Serves { [path]: status | tag } and loads a fresh updates.js against it.
  const serve = async (routes) => {
    const seen = [];
    const server = http.createServer((req, res) => {
      seen.push({ url: req.url, auth: req.headers.authorization });
      const r = routes[req.url];
      if (typeof r === 'number') return res.writeHead(r, { 'Content-Type': 'application/json' }).end('{}');
      if (!r) return res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"message":"Not Found"}');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          tag_name: r,
          html_url: `https://github.com${req.url.replace('/repos', '').replace('/releases/latest', '')}/releases/tag/${r}`,
        }),
      );
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    after(() => server.close());
    process.env.GITOCTA_GITHUB_API = `http://127.0.0.1:${server.address().port}`;
    delete require.cache[require.resolve(APP + '/electron/updates.js')];
    return { updates: require(APP + '/electron/updates.js'), seen };
  };

  test('asks both anonymously and offers the higher version, from whichever repository has it', async () => {
    const { updates, seen } = await serve({ [SOURCE]: 'v0.13.0', [RELEASES]: 'v0.12.0' });
    const r = await updates.checkForUpdates('0.11.0');
    assert.deepEqual(r, {
      current: '0.11.0',
      latest: '0.13.0',
      url: 'https://github.com/Drivakos/git-octa/releases/tag/v0.13.0',
      available: true,
    });
    assert.deepEqual(seen.map((s) => s.url).sort(), [RELEASES, SOURCE].sort());
    assert.ok(seen.every((s) => s.auth === undefined));
    assert.equal((await updates.newestRelease()).repo, 'Drivakos/git-octa');
  });

  test('the releases-only repository wins when it is ahead', async () => {
    const { updates } = await serve({ [SOURCE]: 'v0.12.0', [RELEASES]: 'v0.12.1' });
    assert.equal((await updates.newestRelease()).repo, 'Drivakos/git-octa-releases');
  });

  test('the source repository wins a tie', async () => {
    const { updates } = await serve({ [SOURCE]: 'v0.12.0', [RELEASES]: 'v0.12.0' });
    assert.equal((await updates.newestRelease()).repo, 'Drivakos/git-octa');
  });

  test('a repository that is private or has no release is ignored while the other answers', async () => {
    const { updates } = await serve({ [RELEASES]: 'v0.12.0' });
    const r = await updates.checkForUpdates('0.11.0');
    assert.equal(r.latest, '0.12.0');
    assert.equal((await updates.newestRelease()).repo, 'Drivakos/git-octa-releases');
    // The reverse: the releases-only repository is gone one day.
    const only = await serve({ [SOURCE]: 'v0.12.0' });
    assert.equal((await only.updates.newestRelease()).repo, 'Drivakos/git-octa');
  });

  test('a server error on one repository does not hide the other', async () => {
    const { updates } = await serve({ [SOURCE]: 500, [RELEASES]: 'v0.12.0' });
    assert.equal((await updates.checkForUpdates('0.11.0')).latest, '0.12.0');
  });

  test('an answer without a release tag counts as no release', async () => {
    // 200 with `{}`: GitHub answered, but there is no release in it.
    const { updates } = await serve({ [SOURCE]: 200, [RELEASES]: 'v0.12.0' });
    assert.equal((await updates.checkForUpdates('0.11.0')).latest, '0.12.0');
    assert.equal((await updates.newestRelease()).repo, 'Drivakos/git-octa-releases');
    const both = await serve({ [SOURCE]: 200, [RELEASES]: 200 });
    // Neither has a release: the same "not found" as two 404s, not a server error.
    await assert.rejects(
      both.updates.checkForUpdates('0.11.0'),
      /^Error: No published release found at https:\/\/github\.com\/Drivakos\/git-octa-releases\/releases$/,
    );
    // A server error says more than "no release", so it is the one reported.
    const mixed = await serve({ [SOURCE]: 200, [RELEASES]: 500 });
    await assert.rejects(mixed.updates.checkForUpdates('0.11.0'), /GitHub answered 500/);
  });

  test('it is an error only when neither repository answers', async () => {
    const none = await serve({});
    await assert.rejects(none.updates.checkForUpdates('0.11.0'), /No published release found at .*git-octa-releases/);
    const broken = await serve({ [SOURCE]: 500, [RELEASES]: 502 });
    await assert.rejects(broken.updates.checkForUpdates('0.11.0'), /GitHub answered 50[02]/);
    const mixed = await serve({ [RELEASES]: 500 });
    await assert.rejects(mixed.updates.checkForUpdates('0.11.0'), /GitHub answered 500/);
  });
});

test('installable: a system without an updater never installs', () => {
  assert.equal(installable({ packaged: true, platform: 'aix', exeDir: '/x', resources: '/x' }), false);
});
