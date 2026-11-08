// Git LFS, performed: Stop tracking a pattern, then (with git-lfs) setting LFS
// up, pushing, pulling, checking out and pruning LFS objects against a remote
// on disk.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const APP = path.resolve(import.meta.dirname, '..', '..');
const win = process.platform === 'win32';

// git-lfs: the system git's, or the one in the bundled git (scripts/fetch-git.mjs),
// which the app runs by default. The tests' own git needs it on PATH too.
function findLfs() {
  try {
    execFileSync('git', ['lfs', 'version'], { stdio: 'ignore' });
    return { dir: null };
  } catch {
    const bundled = path.join(APP, 'vendor', 'git', `${process.platform}-${process.arch}`);
    const bin = ['libexec/git-core', 'mingw64/libexec/git-core', 'clangarm64/libexec/git-core']
      .map((d) => path.join(bundled, d, win ? 'git-lfs.exe' : 'git-lfs'))
      .find((f) => fs.existsSync(f));
    if (!bin) return null;
    const dir = path.join(APP, 'tests', '.out', 'lfs-bin');
    fs.mkdirSync(dir, { recursive: true });
    const link = path.join(dir, path.basename(bin));
    fs.rmSync(link, { force: true });
    if (win) fs.copyFileSync(bin, link);
    else fs.symlinkSync(bin, link);
    return { dir };
  }
}
const lfs = findLfs();
const NO_LFS = 'git-lfs is not installed (neither `git lfs` nor the bundled git from scripts/fetch-git.mjs has it)';
const savedPath = process.env.PATH;
// Before the app starts (useApp's own beforeAll), so the app gets it too.
test.beforeAll(() => {
  if (lfs?.dir) process.env.PATH = `${lfs.dir}${path.delimiter}${process.env.PATH}`;
});
const h = useApp();
test.afterAll(() => {
  process.env.PATH = savedPath;
});
const { run, waitFor, clickMenu } = h;
let demo, fixture, remote;

const read = (f) => fs.readFileSync(path.join(demo, f), 'utf8');
const write = (f, text) => fs.writeFileSync(path.join(demo, f), text);
const toast = (text) => waitFor(`$t('.toast, .sb-note', ${JSON.stringify(text)})`, `toast ${text}`);
const lfsHead = `$all('.side-head').find((h) => h.querySelector('.side-title')?.textContent === 'LFS')`;
const pattern = (p) => `$all('.side-item').find((e) => e.title === ${JSON.stringify(`${p} is stored in Git LFS`)})`;
const lfsMenu = async (item, on = lfsHead) => {
  await waitFor(on, `LFS menu for ${item}`);
  await run(`$ctx(${on})`);
  await clickMenu(item);
};
// Where git-lfs keeps an object, under .git/lfs/objects or a remote's lfs/objects.
const objectPath = (root, oid) => path.join(root, 'lfs', 'objects', oid.slice(0, 2), oid.slice(2, 4), oid);
const oidOf = (rev) => /oid sha256:(\w+)/.exec(gitc(demo, 'show', `${rev}:asset.bin`))[1];
// The file as git stores it: an LFS pointer, not its contents.
const writePointer = () => write('asset.bin', gitc(demo, 'cat-file', 'blob', 'HEAD:asset.bin') + '\n');

test.beforeAll(() => {
  ({ demo, fixture } = h);
  remote = path.join(fixture, 'lfs-remote.git');
});

test('Stop tracking a pattern from its menu in the LFS section', async () => {
  write('.gitattributes', '*.bin filter=lfs diff=lfs merge=lfs -text\n*.psd filter=lfs diff=lfs merge=lfs -text\n');
  await h.refreshNow();
  await lfsMenu('Stop tracking *.psd', pattern('*.psd'));
  await waitFor(`$t('.modal .dialog-msg', 'Remove *.psd from Git LFS tracking')`, 'stop tracking dialog');
  await run(`$click('.modal .dialog-actions button', 'Untrack')`);
  await toast('Git LFS no longer tracks *.psd');
  if (read('.gitattributes').includes('*.psd')) throw new Error('*.psd still tracked: ' + read('.gitattributes'));
  if (!read('.gitattributes').includes('*.bin filter=lfs')) throw new Error('*.bin lost');
  await waitFor(`!${pattern('*.psd')} && ${pattern('*.bin')}`, 'only *.bin listed');
});

test('Preferences > LFS: Set up LFS here installs its hooks and filter', async () => {
  test.skip(!lfs, NO_LFS);
  await h.openPrefs('LFS');
  await waitFor(`document.querySelector('[data-test=lfs-init]')`, 'Set up LFS here');
  await run(`document.querySelector('[data-test=lfs-init]').click()`);
  await toast('Git LFS is set up for this repository');
  if (!fs.readFileSync(path.join(demo, '.git', 'hooks', 'pre-push'), 'utf8').includes('git lfs'))
    throw new Error('no git-lfs pre-push hook');
  if (!gitc(demo, 'config', '--local', 'filter.lfs.process').includes('git-lfs')) throw new Error('no LFS filter');
  await waitFor(`$t('.pref-intro', 'LFS is initialized on demo')`, 'page says LFS is initialized');
  await run(`$click('.pref-exit')`);
});

test('Push LFS objects sends them to the remote', async () => {
  test.skip(!lfs, NO_LFS);
  write('asset.bin', 'payload v1\n');
  gitc(demo, 'add', '.gitattributes', 'asset.bin');
  gitc(demo, 'commit', '-qm', 'Add an LFS asset');
  if (!gitc(demo, 'cat-file', 'blob', 'HEAD:asset.bin').startsWith('version https://git-lfs'))
    throw new Error('asset.bin was not committed as an LFS pointer');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  gitc(demo, 'remote', 'add', 'origin', remote);
  await h.refreshNow();
  await lfsMenu('Push LFS objects');
  await toast('LFS objects pushed');
  if (!fs.existsSync(objectPath(remote, oidOf('HEAD')))) throw new Error('object not on the remote');
});

test('Pull LFS objects (section menu) and Pull LFS files (Preferences) download the files', async () => {
  test.skip(!lfs, NO_LFS);
  for (const pull of [
    () => lfsMenu('Pull LFS objects'),
    async () => {
      await h.openPrefs('LFS');
      await waitFor(`$t('.lfs-add button', 'Pull LFS files')`, 'Pull LFS files');
      await run(`$click('.lfs-add button', 'Pull LFS files')`);
    },
  ]) {
    fs.rmSync(path.join(demo, '.git', 'lfs', 'objects'), { recursive: true, force: true });
    writePointer();
    await pull();
    await toast('LFS files downloaded');
    await h.until(() => read('asset.bin') === 'payload v1\n', 'asset.bin downloaded');
    if (!fs.existsSync(objectPath(path.join(demo, '.git'), oidOf('HEAD')))) throw new Error('object not stored');
    await run(`document.querySelector('.pref-exit')?.click()`);
  }
});

test('Check out LFS files replaces pointers with the downloaded files', async () => {
  test.skip(!lfs, NO_LFS);
  writePointer();
  if (!read('asset.bin').startsWith('version https://git-lfs')) throw new Error('fixture: no pointer');
  await lfsMenu('Check out LFS files');
  await toast('LFS files checked out');
  await h.until(() => read('asset.bin') === 'payload v1\n', 'asset.bin checked out');
});

test('Prune old LFS objects deletes the pushed copies no checkout needs', async () => {
  test.skip(!lfs, NO_LFS);
  const v1 = oidOf('HEAD');
  write('asset.bin', 'payload v2\n');
  gitc(demo, 'commit', '-qam', 'Update the LFS asset');
  const v2 = oidOf('HEAD');
  gitc(demo, 'push', '-q', 'origin', `HEAD:${h.main}`);
  // Keep nothing for being recent: only what HEAD needs stays.
  for (const [k, v] of [
    ['lfs.fetchrecentrefsdays', '0'],
    ['lfs.fetchrecentcommitsdays', '0'],
    ['lfs.pruneoffsetdays', '0'],
    ['lfs.fetchrecentremoterefs', 'false'],
  ])
    gitc(demo, 'config', k, v);
  const local = path.join(demo, '.git');
  if (!fs.existsSync(objectPath(local, v1))) throw new Error('fixture: no old object to prune');
  await h.refreshNow();
  await lfsMenu('Prune old LFS objects');
  await toast('Old LFS objects pruned');
  if (fs.existsSync(objectPath(local, v1))) throw new Error('the old object was kept');
  if (!fs.existsSync(objectPath(local, v2))) throw new Error('the current object was pruned');
});
