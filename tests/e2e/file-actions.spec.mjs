// The working copy's file and folder menus, performed: discard (a hunk, all,
// selected files, a folder), unstage all, ignore, LFS tracking, opening and
// copying, patches and new files, and restoring files from a commit.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, clickMenu, prompt } = h;
let demo, fixture;
let srcCommit;
const ORIGINAL = {
  'src/main.js': 'export const main = 1;\n',
  'src/util.js': 'export const util = 1;\n',
  'docs/guide.md': '# Guide\n',
};

// null while the file is missing, e.g. while Undo is still putting it back.
const read = (f) => (fs.existsSync(path.join(demo, f)) ? fs.readFileSync(path.join(demo, f), 'utf8') : null);
const write = (f, text) => fs.writeFileSync(path.join(demo, f), text);
const exists = (f) => fs.existsSync(path.join(demo, f));
const clipboard = () => h.app.evaluate(({ clipboard: c }) => c.readText());
const toast = (text) => waitFor(`$t('.toast, .sb-note', ${JSON.stringify(text)})`, `toast ${text}`);
// A file row in the working copy's Unstaged or Staged group, or the commit panel.
const group = (name) =>
  `$all('.wip-panel .file-group').find((g) => g.querySelector('.group-head')?.textContent.includes(${JSON.stringify(`${name} (`)}))`;
const wipRow = (p, g = 'Unstaged') => `${group(g)}?.querySelector('.file-row[title=${JSON.stringify(p)}]')`;
const wipDir = (p) => `${group('Unstaged')}?.querySelector('.file-row.dir[title=${JSON.stringify(p)}]')`;
const commitRow = (p) => `document.querySelector('.commit-panel .file-row:not(.dir)[title=${JSON.stringify(p)}]')`;
const commitDir = (p) => `document.querySelector('.commit-panel .file-row.dir[title=${JSON.stringify(p)}]')`;
const ctrlClick = (row) => run(`${row}.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`);
const button = async (label) => {
  const b = `$all('.modal .dialog-actions button').find((b) => b.textContent === ${JSON.stringify(label)})`;
  await waitFor(b, `dialog button ${label}`);
  await run(`${b}.click()`);
};
const ignoreFile = () => (exists('.gitignore') ? read('.gitignore').split('\n').filter(Boolean) : []);
const view = (mode) => run(`document.querySelector('.wip-tools button[title="${mode} view"]').click()`);

test.beforeAll(async () => {
  ({ demo, fixture } = h);
  fs.mkdirSync(path.join(demo, 'src'));
  fs.mkdirSync(path.join(demo, 'docs'));
  for (const [f, text] of Object.entries(ORIGINAL)) write(f, text);
  gitc(demo, 'add', 'src', 'docs');
  gitc(demo, 'commit', '-qm', 'Add src and docs');
  srcCommit = gitc(demo, 'rev-parse', 'HEAD');
  await h.refreshNow();
  await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'Add src and docs'`, 'src commit in the graph');
});

test('Discard Hunk takes only that hunk out of the working copy; Undo puts it back', async () => {
  await run(`$click('.graph-row.wip')`);
  await h.clickUntil(`$click('.file-row', 'app.txt')`, `$all('.hunk').length === 2`, 'two hunks');
  await run(
    `[...$all('.hunk-actions')[0].querySelectorAll('button')].find((b) => b.textContent === 'Discard Hunk').click()`,
  );
  await waitFor(`$t('.modal .dialog-msg', 'Discard this hunk from the working copy?')`, 'discard hunk dialog');
  await button('Discard');
  await h.until(() => read('app.txt')?.includes('line 3 EDITED') === false, 'first hunk discarded');
  if (!read('app.txt').includes('line 27 EDITED')) throw new Error('the second hunk was discarded too');
  await h.undo('discard this hunk');
  await h.until(() => read('app.txt')?.includes('line 3 EDITED'), 'hunk back after Undo');
  await h.key('Escape');
});

test('Discard all changes from the WIP row keeps staged changes and deletes untracked files; Undo restores; Unstage Everything', async () => {
  write('README.md', 'staged readme\n');
  gitc(demo, 'add', 'README.md');
  const edited = read('app.txt');
  await h.refreshNow();
  await waitFor(`$t('.group-head', 'Staged (1)') && $t('.file-row', 'notes.txt')`, 'staged README and untracked notes');
  await run(`$ctx(document.querySelector('.graph-row.wip'))`);
  await clickMenu('Discard all changes');
  await waitFor(`$t('.modal .dialog-msg', 'This reverts every unstaged change')`, 'discard all dialog');
  await button('Discard all');
  await toast('Discarded unstaged changes');
  if (read('app.txt') !== gitc(demo, 'show', 'HEAD:app.txt') + '\n') throw new Error('app.txt not reverted');
  if (exists('notes.txt')) throw new Error('untracked notes.txt not deleted');
  if (gitc(demo, 'diff', '--cached', '--name-only') !== 'README.md') throw new Error('staged README.md lost');
  await h.undo('discard all changes');
  await h.until(() => exists('notes.txt') && read('app.txt') === edited, 'Undo brings the changes back');

  await waitFor(`$t('.btn-outline', 'Unstage Everything')`, 'Unstage Everything');
  await run(`$click('.btn-outline', 'Unstage Everything')`);
  await waitFor(`$t('.group-head', 'Staged (0)')`, 'nothing staged');
  if (gitc(demo, 'diff', '--cached', '--name-only')) throw new Error('Unstage Everything left staged files');
  gitc(demo, 'checkout', '--', 'README.md');
});

test('several selected files: Copy file paths, Stage 2 files, Discard changes to 2 files, Ignore 2 files', async () => {
  write('src/main.js', 'changed main\n');
  write('src/util.js', 'changed util\n');
  await h.refreshNow();
  await waitFor(`${wipRow('src/main.js')} && ${wipRow('src/util.js')}`, 'two changed files');
  const pick = async (a, b) => {
    // A plain click selects only the first; Ctrl+click adds the second.
    await run(`${wipRow(a)}.click()`);
    await ctrlClick(wipRow(b));
    await waitFor(`$t('.selection-bar', '2 files selected')`, 'two files selected');
    await run(`$ctx(${wipRow(b)})`);
  };
  await pick('src/main.js', 'src/util.js');
  await clickMenu('Copy file paths');
  await h.until(async () => (await clipboard()) === 'src/main.js\nsrc/util.js', 'both paths on the clipboard');

  await pick('src/main.js', 'src/util.js');
  await clickMenu('Stage 2 files');
  await waitFor(`$t('.group-head', 'Staged (2)')`, 'two staged');
  if (gitc(demo, 'diff', '--cached', '--name-only') !== 'src/main.js\nsrc/util.js')
    throw new Error('wrong files staged');
  gitc(demo, 'reset', '-q');
  await h.refreshNow();
  await waitFor(`$t('.group-head', 'Staged (0)') && ${wipRow('src/util.js')}`, 'unstaged again');

  await pick('src/main.js', 'src/util.js');
  await clickMenu('Discard changes to 2 files');
  await waitFor(`$t('.modal .dialog-msg', 'Discard unstaged changes to the 2 selected files?')`, 'discard 2 dialog');
  await button('Discard');
  await toast('Discarded changes to 2 files');
  if (read('src/main.js') !== ORIGINAL['src/main.js'] || read('src/util.js') !== ORIGINAL['src/util.js'])
    throw new Error('selected files not discarded');

  write('tmp1.log', 'one\n');
  write('tmp2.log', 'two\n');
  await h.refreshNow();
  await waitFor(`${wipRow('tmp1.log')} && ${wipRow('tmp2.log')}`, 'two untracked logs');
  await pick('tmp1.log', 'tmp2.log');
  await clickMenu('Ignore 2 files');
  await waitFor(`$t('.modal .dialog-msg', 'Add 2 entries to .gitignore?')`, 'ignore 2 dialog');
  await button('Ignore');
  await toast('Added 2 files to .gitignore');
  const ignored = ignoreFile();
  if (!ignored.includes('/tmp1.log') || !ignored.includes('/tmp2.log')) throw new Error('.gitignore: ' + ignored);
  await waitFor(`!${wipRow('tmp1.log')} && !${wipRow('tmp2.log')}`, 'ignored files gone from the list');
  for (const f of ['.gitignore', 'tmp1.log', 'tmp2.log']) fs.rmSync(path.join(demo, f));
});

test("Ignore submenu: Ignore '<file>', all .ext files, all files in a folder, and Untrack and Ignore a tracked file", async () => {
  const ignoreVia = async (row, item, choice, expected) => {
    await h.refreshNow();
    await waitFor(row, `row for ${item}`);
    await run(`$ctx(${row})`);
    await clickMenu('Ignore');
    await clickMenu(item);
    await button(choice);
    await toast(`Added ${expected} to .gitignore`);
    if (!ignoreFile().includes(expected)) throw new Error(`.gitignore lacks ${expected}: ${ignoreFile()}`);
    fs.rmSync(path.join(demo, '.gitignore'));
  };
  write('scratch.log', 'scratch\n');
  await ignoreVia(wipRow('scratch.log'), "Ignore 'scratch.log'", 'Ignore', '/scratch.log');
  fs.rmSync(path.join(demo, 'scratch.log'));

  write('src/debug.tmp', 'debug\n');
  await ignoreVia(wipRow('src/debug.tmp'), 'Ignore all .tmp files', 'Ignore', '*.tmp');
  await ignoreVia(wipRow('src/debug.tmp'), "Ignore all files in 'src/'", 'Ignore', '/src/');
  fs.rmSync(path.join(demo, 'src/debug.tmp'));

  // A tracked file: Untrack and Ignore removes it from the repository, not the disk.
  write('docs/guide.md', '# Guide, local notes\n');
  await ignoreVia(wipRow('docs/guide.md'), "Ignore 'docs/guide.md'", 'Untrack and Ignore', '/docs/guide.md');
  if (gitc(demo, 'ls-files', 'docs/guide.md')) throw new Error('docs/guide.md still tracked');
  if (!gitc(demo, 'diff', '--cached', '--name-status').includes('D\tdocs/guide.md'))
    throw new Error('untracking was not staged');
  if (read('docs/guide.md') !== '# Guide, local notes\n') throw new Error('Untrack removed the file from disk');
  gitc(demo, 'reset', '-q');
  gitc(demo, 'checkout', '--', 'docs/guide.md');
  await h.refreshNow();
  await waitFor(`!${wipRow('docs/guide.md')} && $t('.group-head', 'Staged (0)')`, 'guide restored');
});

test("Track with Git LFS submenu: Track '<file>' and Track all .ext files write .gitattributes", async () => {
  write('src/main.js', 'lfs main\n');
  await h.refreshNow();
  for (const [item, pattern] of [
    ["Track 'src/main.js'", 'src/main.js'],
    ['Track all .js files', '*.js'],
  ]) {
    await waitFor(wipRow('src/main.js'), 'src/main.js listed');
    await run(`$ctx(${wipRow('src/main.js')})`);
    await clickMenu('Track with Git LFS');
    await clickMenu(item);
    await toast(`Git LFS now tracks ${pattern}`);
    if (!read('.gitattributes').includes(`${pattern} filter=lfs diff=lfs merge=lfs -text`))
      throw new Error(`.gitattributes lacks ${pattern}: ${read('.gitattributes')}`);
  }
  fs.rmSync(path.join(demo, '.gitattributes'));
  write('src/main.js', ORIGINAL['src/main.js']);
});

test('a file: Open file, Show in folder and Edit file; Copy file path and Copy file contents', async () => {
  await h.refreshNow();
  await waitFor(wipRow('app.txt'), 'app.txt listed');
  const full = path.join(demo, 'app.txt');
  const opened = async (what) => (await h.opened()).filter((p) => p === full).length >= what;
  const before = (await h.opened()).filter((p) => p === full).length;
  await run(`$ctx(${wipRow('app.txt')})`);
  await clickMenu('Open file');
  await h.until(() => opened(before + 1), 'Open file asked the system to open app.txt');
  await run(`$ctx(${wipRow('app.txt')})`);
  await clickMenu('Show in folder');
  await h.until(() => opened(before + 2), 'Show in folder showed app.txt');

  await run(`$ctx(${wipRow('app.txt')})`);
  await clickMenu('Edit file');
  await waitFor(
    `document.querySelector('[data-test=file-editor]')?.value.includes('line 27 EDITED')`,
    'app.txt in the editor',
  );
  await h.key('Escape');

  await run(`$ctx(${wipRow('app.txt')})`);
  await clickMenu('Copy file path');
  await h.until(async () => (await clipboard()) === 'app.txt', 'path on the clipboard');
  await run(`$ctx(${wipRow('app.txt')})`);
  await clickMenu('Copy file contents');
  await toast('Copied file contents to clipboard');
  await h.until(async () => (await clipboard()) === read('app.txt'), 'contents on the clipboard');
});

test('a folder in Tree view: Copy folder path, Open folder, Save folder changes as a patch, New file here, Ignore all files in it, Discard changes in it', async () => {
  write('src/main.js', 'folder main\n');
  await h.refreshNow();
  await view('Tree');
  await waitFor(wipDir('src'), 'src folder row');
  const folderMenu = async (item) => {
    await waitFor(wipDir('src'), 'src folder row');
    await run(`$ctx(${wipDir('src')})`);
    await clickMenu(item);
  };
  await folderMenu('Copy folder path');
  await h.until(async () => (await clipboard()) === 'src', 'folder path on the clipboard');
  await folderMenu('Open folder');
  await h.until(async () => (await h.opened()).includes(path.join(demo, 'src')), 'Open folder opened src');

  const patchFile = path.join(fixture, 'src-folder.patch');
  await h.mainEval(`(() => {
    const { dialog } = process.mainModule.require('electron');
    const real = dialog.showSaveDialog;
    dialog.showSaveDialog = async (...a) => {
      dialog.showSaveDialog = real;
      globalThis.__savedAs = (a.length > 1 ? a[1] : a[0]).defaultPath;
      return { canceled: false, filePath: ${JSON.stringify(patchFile)} };
    };
  })()`);
  await folderMenu('Save folder changes as a patch');
  await toast(`Saved patch to ${patchFile}`);
  const patch = fs.readFileSync(patchFile, 'utf8');
  if (!patch.includes('+++ b/src/main.js') || !patch.includes('+folder main')) throw new Error('patch: ' + patch);
  if (!(await h.mainEval('globalThis.__savedAs')).endsWith('src.patch')) throw new Error('suggested patch name');

  await folderMenu('New file here');
  await waitFor(`document.querySelector('.modal form input')?.value === 'src/'`, 'name starts in src/');
  await prompt(['src/created.txt']);
  await toast('Created src/created.txt');
  if (!exists('src/created.txt')) throw new Error('New file here did not create the file');
  await h.key('Escape');

  await folderMenu("Ignore all files in 'src/'");
  await button('Ignore');
  await toast('Added /src/ to .gitignore');
  if (!ignoreFile().includes('/src/')) throw new Error('.gitignore lacks /src/');
  fs.rmSync(path.join(demo, '.gitignore'));
  await h.refreshNow();
  await waitFor(`${wipRow('src/created.txt')}`, 'created file listed again');

  await folderMenu('Discard changes in this folder');
  await waitFor(
    `$t('.modal .dialog-msg', 'Discard unstaged changes to the 2 selected files and delete the untracked ones?')`,
    'discard folder dialog',
  );
  await button('Discard');
  await toast('Discarded changes to 2 files');
  if (read('src/main.js') !== ORIGINAL['src/main.js'] || exists('src/created.txt'))
    throw new Error('folder not discarded');
  await view('Path');
});

test("a commit's files: Restore this version, Compare with working copy, Copy file contents, Restore selected files, Restore folder", async () => {
  const short = srcCommit.slice(0, 7);
  for (const f of Object.keys(ORIGINAL)) write(f, `local ${f}\n`);
  await h.refreshNow();
  await h.clickUntil(`$click('.graph-row', 'Add src and docs')`, commitRow('src/main.js'), 'commit files listed');
  const menuOn = async (row, item) => {
    await waitFor(row, `row for ${item}`);
    await run(`$ctx(${row})`);
    await clickMenu(item);
  };

  await menuOn(commitRow('src/main.js'), 'Restore this version of the file');
  await waitFor(`$t('.modal .dialog-msg', 'This will overwrite your local changes to it.')`, 'restore dialog');
  await button('Restore');
  await toast(`Restored src/main.js from ${short}`);
  if (read('src/main.js') !== ORIGINAL['src/main.js']) throw new Error('src/main.js not restored');

  await menuOn(commitRow('docs/guide.md'), 'Compare with working copy');
  await waitFor(
    `$t('.diff-head .pill', '${short} ↔ working copy') && $t('.hunk', 'local docs/guide.md')`,
    'commit compared with the working copy',
  );
  await menuOn(commitRow('docs/guide.md'), 'Copy file contents');
  await toast('Copied file contents to clipboard');
  await h.until(async () => (await clipboard()) === ORIGINAL['docs/guide.md'], 'commit contents on the clipboard');

  await run(`document.querySelector('.selection-bar [title="Clear selection"]')?.click()`);
  await ctrlClick(commitRow('src/util.js'));
  await ctrlClick(commitRow('docs/guide.md'));
  await waitFor(`$t('.commit-panel', '2 files selected')`, 'two commit files selected');
  await menuOn(commitRow('docs/guide.md'), 'Restore selected files to this version');
  await waitFor(`$t('.modal .dialog-msg', 'Restore 2 selected files')`, 'restore 2 dialog');
  await button('Restore');
  await toast(`Restored 2 files from ${short}`);
  if (read('src/util.js') !== ORIGINAL['src/util.js'] || read('docs/guide.md') !== ORIGINAL['docs/guide.md'])
    throw new Error('selected files not restored');

  write('src/main.js', 'local again\n');
  write('src/util.js', 'local again\n');
  await run(`document.querySelector('.commit-panel button[title="Tree view"]').click()`);
  await menuOn(commitDir('src'), 'Restore folder from this commit');
  await waitFor(`$t('.modal .dialog-msg', 'Restore 2 selected files')`, 'restore folder dialog');
  await button('Restore');
  await toast(`Restored 2 files from ${short}`);
  if (read('src/main.js') !== ORIGINAL['src/main.js'] || read('src/util.js') !== ORIGINAL['src/util.js'])
    throw new Error('folder not restored');
  await run(`document.querySelector('.commit-panel button[title="Path view"]').click()`);
});
