// Stashing parts of the working copy (a file, several files, a folder),
// applying files back out of a stash, the stash menu (Apply, Pop, Rename,
// Delete) and Undo / Redo of a deleted stash.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, clickMenu, prompt } = h;
let demo;

const read = (f) => fs.readFileSync(path.join(demo, f), 'utf8');
const write = (f, text) => fs.writeFileSync(path.join(demo, f), text);
const exists = (f) => fs.existsSync(path.join(demo, f));
const head = (f) => gitc(demo, 'show', `HEAD:${f}`) + '\n';
const toast = (text) => waitFor(`$t('.toast, .sb-note', ${JSON.stringify(text)})`, `toast ${text}`);
const stashes = () => gitc(demo, 'stash', 'list', '--format=%gs').split('\n').filter(Boolean);
const stashFiles = (ref) => gitc(demo, 'stash', 'show', '--include-untracked', '--name-only', ref);
const unstaged = `$all('.wip-panel .file-group').find((g) => g.querySelector('.group-head')?.textContent.includes('Unstaged ('))`;
const wipRow = (p) => `${unstaged}?.querySelector('.file-row:not(.dir)[title=${JSON.stringify(p)}]')`;
const wipDir = (p) => `${unstaged}?.querySelector('.file-row.dir[title=${JSON.stringify(p)}]')`;
const commitRow = (p) => `document.querySelector('.commit-panel .file-row:not(.dir)[title=${JSON.stringify(p)}]')`;
const commitDir = (p) => `document.querySelector('.commit-panel .file-row.dir[title=${JSON.stringify(p)}]')`;
const stashItem = (name) =>
  `$all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === ${JSON.stringify(name)})`;
const ctrlClick = (row) => run(`${row}.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`);
const menuOn = async (row, item) => {
  await waitFor(row, `row for ${item}`);
  await run(`$ctx(${row})`);
  await clickMenu(item);
};
// An open diff folds the left panel to icons: close it first.
const selectStash = async (name, row) => {
  await h.key('Escape');
  await waitFor(stashItem(name), `stash ${name} listed`);
  await h.clickUntil(
    `${stashItem(name)}.click()`,
    `$t('.side-item.selected', ${JSON.stringify(name)}) && ${row}`,
    `stash ${name}`,
  );
};

test.beforeAll(async () => {
  ({ demo } = h);
  fs.mkdirSync(path.join(demo, 'src'));
  write('src/a.js', 'a\n');
  gitc(demo, 'add', 'src');
  gitc(demo, 'commit', '-qm', 'Add src');
  await h.refreshNow();
  await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'Add src'`, 'src commit in the graph');
  await run(`$click('.graph-row.wip')`);
});

test('Stash file stashes only that file, with the message typed', async () => {
  write('README.md', 'readme work\n');
  await h.refreshNow();
  await menuOn(wipRow('README.md'), 'Stash file');
  await waitFor(`$t('.modal h3', 'Stash README.md')`, 'stash file prompt');
  await prompt(['readme only']);
  await toast('Stashed README.md');
  if (!stashes()[0].endsWith(': readme only')) throw new Error('stash list ' + stashes());
  if (stashFiles('stash@{0}') !== 'README.md') throw new Error('stashed ' + stashFiles('stash@{0}'));
  if (read('README.md') !== head('README.md')) throw new Error('README.md still changed');
  if (!read('app.txt').includes('line 27 EDITED')) throw new Error('app.txt was stashed too');
});

test('Stash 2 files from the menu of a selection', async () => {
  write('login.txt', 'login work\n');
  await h.refreshNow();
  await waitFor(`${wipRow('app.txt')} && ${wipRow('login.txt')}`, 'two changed files');
  await run(`${wipRow('app.txt')}.click()`);
  await ctrlClick(wipRow('login.txt'));
  await waitFor(`$t('.selection-bar', '2 files selected')`, 'two files selected');
  await menuOn(wipRow('login.txt'), 'Stash 2 files');
  await waitFor(`$t('.modal h3', 'Stash 2 files')`, 'stash 2 files prompt');
  await prompt(['two files']);
  await toast('Stashed 2 files');
  if (stashFiles('stash@{0}') !== 'app.txt\nlogin.txt') throw new Error('stashed ' + stashFiles('stash@{0}'));
  if (read('app.txt') !== head('app.txt') || read('login.txt') !== head('login.txt'))
    throw new Error('stashed files still changed');
  if (!exists('notes.txt')) throw new Error('the untracked notes.txt was stashed too');
  await h.key('Escape');
});

test('Stash folder stashes its changed and untracked files', async () => {
  write('src/a.js', 'a changed\n');
  write('src/b.js', 'b new\n');
  await h.refreshNow();
  await run(`document.querySelector('.wip-tools button[title="Tree view"]').click()`);
  await menuOn(wipDir('src'), 'Stash folder');
  await prompt(['folder work']);
  await toast('Stashed 2 files');
  if (stashFiles('stash@{0}') !== 'src/a.js\nsrc/b.js') throw new Error('stashed ' + stashFiles('stash@{0}'));
  if (read('src/a.js') !== 'a\n' || exists('src/b.js')) throw new Error('src/ still changed');
  if (!exists('notes.txt')) throw new Error('notes.txt was stashed too');
  await run(`document.querySelector('.wip-tools button[title="Path view"]').click()`);
  await waitFor(
    `${stashItem('folder work')} && ${stashItem('two files')} && ${stashItem('readme only')}`,
    'three stashes',
  );
});

test("a stash's files: Apply this file, Apply 2 stashed files, Apply this folder", async () => {
  await selectStash('two files', commitRow('login.txt'));
  await menuOn(commitRow('app.txt'), 'Apply this file from the stash');
  await toast('Applied app.txt from stash@{1}');
  if (!read('app.txt').includes('line 27 EDITED')) throw new Error('app.txt not applied');
  if (read('login.txt') !== head('login.txt')) throw new Error('login.txt applied too');
  gitc(demo, 'checkout', '--', 'app.txt');

  await run(`${commitRow('app.txt')}.click()`);
  await ctrlClick(commitRow('login.txt'));
  await waitFor(`$t('.commit-panel', '2 files selected')`, 'two stash files selected');
  await menuOn(commitRow('login.txt'), 'Apply 2 stashed files');
  await toast('Applied 2 files from stash@{1}');
  if (!read('app.txt').includes('line 27 EDITED') || read('login.txt') !== 'login work\n')
    throw new Error('stashed files not applied');
  gitc(demo, 'checkout', '--', 'app.txt', 'login.txt');

  await selectStash('folder work', commitRow('src/a.js'));
  await run(`document.querySelector('.commit-panel button[title="Tree view"]').click()`);
  await menuOn(commitDir('src'), 'Apply this folder from the stash');
  await toast('Applied src/ from stash@{0}');
  if (read('src/a.js') !== 'a changed\n') throw new Error('src/a.js not applied');
  await run(`document.querySelector('.commit-panel button[title="Path view"]').click()`);
  gitc(demo, 'checkout', '--', 'src/a.js');
  fs.rmSync(path.join(demo, 'src/b.js'), { force: true });
  if (stashes().length !== 3) throw new Error('applying files dropped a stash');
});

test('stash menu: Apply stash keeps it, Rename stash, Pop stash removes it', async () => {
  await h.refreshNow();
  await menuOn(stashItem('readme only'), 'Apply stash');
  await toast('Stash applied');
  if (read('README.md') !== 'readme work\n') throw new Error('stash not applied');
  if (stashes().length !== 3) throw new Error('Apply removed the stash');
  gitc(demo, 'checkout', '--', 'README.md');

  await menuOn(stashItem('readme only'), 'Rename stash');
  await waitFor(`document.querySelector('.modal form input')?.value === 'readme only'`, 'rename prompt');
  await prompt(['readme, renamed']);
  await toast('Stash message updated');
  if (!stashes()[2].endsWith(': readme, renamed')) throw new Error('stash list ' + stashes());
  await waitFor(stashItem('readme, renamed'), 'renamed stash listed');

  await h.refreshNow();
  await menuOn(stashItem('two files'), 'Pop stash');
  await toast('Stash popped');
  if (read('login.txt') !== 'login work\n' || !read('app.txt').includes('line 27 EDITED'))
    throw new Error('stash not popped');
  if (stashes().some((s) => s.endsWith(': two files'))) throw new Error('Pop kept the stash');
  await waitFor(`!${stashItem('two files')}`, 'popped stash gone from the list');
  gitc(demo, 'checkout', '--', 'login.txt');
});

test('Delete stash, Undo brings it back, Redo deletes it again', async () => {
  await menuOn(stashItem('folder work'), 'Delete stash');
  await waitFor(`$t('.modal .dialog-msg', 'Delete "')`, 'delete stash dialog');
  await run(`$click('.modal .dialog-actions button.danger', 'Delete')`);
  await toast('Stash deleted');
  if (stashes().some((s) => s.endsWith(': folder work'))) throw new Error('stash not deleted');
  await h.undo('delete stash');
  await toast('Undid delete stash');
  await h.until(() => stashes().some((s) => s.endsWith(': folder work')), 'stash back after Undo');
  await waitFor(stashItem('folder work'), 'stash listed again');
  await waitFor(`!$tool('Redo').querySelector('button').disabled`, 'Redo offered');
  await run(`$tool('Redo').querySelector('button').click()`);
  await toast('Redid delete stash');
  if (stashes().some((s) => s.endsWith(': folder work'))) throw new Error('Redo did not delete the stash');
  if (stashes().length !== 1) throw new Error('stash list ' + stashes());
});
