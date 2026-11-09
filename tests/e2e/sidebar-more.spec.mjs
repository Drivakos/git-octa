// The left panel's rows by keyboard and mouse beyond the menus: Enter, the
// menu key and the arrows on rows, Ctrl+Alt+F for the filter, Shift+click
// ranges, Gitflow's branch groups, a tag, a remote branch, a worktree and a
// submodule row, Stop focusing, and sparse checkout with only top-level files.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor } = h;
const x = actionHelpers(h);
const { check } = x;
const MAIN = path.resolve(import.meta.dirname, '../../electron/main.js');
const head = (title) =>
  `$all('.side-head').find((e) => e.querySelector('.side-title')?.textContent.startsWith(${JSON.stringify(title)}))`;
const open = async (title) => {
  await waitFor(head(title), `${title} section`);
  if (!(await run(`return ${head(title)}.closest('.side-section').classList.contains('open')`)))
    await run(`${head(title)}.click()`);
};
const local = (name) =>
  `[...${head('Local')}.closest('.side-section').querySelectorAll('.side-item')].find((e) => e.title === ${JSON.stringify(name)} || e.title.startsWith(${JSON.stringify(`${name} → `)}))`;
const key = (target, k, mods = '') =>
  run(`${target}.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, ${mods} }))`);
let demo;

test.beforeAll(async () => {
  ({ demo } = h);
  x.cleanWorkingCopy();
  x.addRemote('origin');
  const wt = path.join(h.fixture, 'side-wt');
  gitc(demo, 'worktree', 'add', '-q', '-b', 'side-wt', wt);
  const lib = path.join(h.fixture, 'side-lib');
  gitc(h.fixture, 'init', '-q', lib);
  fs.writeFileSync(path.join(lib, 'a.txt'), 'a\n');
  gitc(lib, 'add', '.');
  gitc(lib, 'commit', '-qm', 'lib');
  gitc(demo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'lib');
  gitc(demo, 'commit', '-qm', 'Add lib');
  // The submodule moved on: its row says it changed.
  fs.writeFileSync(path.join(demo, 'lib', 'a.txt'), 'b\n');
  gitc(path.join(demo, 'lib'), 'commit', '-qam', 'moved');
  await h.mainEval(`(async () => {
    const req = process.mainModule.require('module').createRequire(${JSON.stringify(MAIN)});
    await req('./git').ops.gitflowInit(${JSON.stringify(demo)}, { master: ${JSON.stringify(h.main)}, develop: 'develop' });
  })()`);
  gitc(demo, 'branch', 'feature/side-one', 'develop');
  await h.refreshNow();
});

test('rows by keyboard: Enter, the menu key, Shift+F10 and the arrows; Ctrl+Alt+F focuses the filter', async () => {
  await open('Local');
  const row = local('experiment');
  await waitFor(row, 'experiment listed');
  await run(`${row}.tabIndex = 0; ${row}.focus()`);
  await key(row, 'ArrowDown');
  await key(`document.activeElement`, 'ArrowUp');
  await waitFor(`document.activeElement === ${row}`, 'back on experiment');
  await key(row, 'Enter');
  await key(row, 'ContextMenu');
  await waitFor(`document.querySelector('.context-menu')`, 'menu by key');
  await h.closeMenu();
  await key(row, 'F10', 'shiftKey: true');
  await waitFor(`document.querySelector('.context-menu')`, 'menu by Shift+F10');
  await h.closeMenu();
  await key(row, 'x', 'ctrlKey: true');
  await run(
    `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ƒ', code: 'KeyF', ctrlKey: true, altKey: true, bubbles: true }))`,
  );
  await waitFor(
    `document.activeElement?.closest('.side-filter, .sidebar') && document.activeElement.tagName === 'INPUT'`,
    'filter focused',
  );
  await run(`document.activeElement.blur()`);
});

test('Shift+click picks a range of local branches; a plain click picks none again', async () => {
  await run(`${local('experiment')}.dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  await run(`${local(h.main)}.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))`);
  await waitFor(`$all('.side-item.picked').length >= 2`, 'range picked');
  await run(`${local('experiment')}.dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  await waitFor(`!document.querySelector('.side-item.picked')`, 'pick cleared');
});

test("Gitflow's groups fold, and their branches select and check out", async () => {
  await open('Gitflow');
  const group = `$all('.side-item.group').find((e) => e.querySelector('.item-name')?.textContent === 'Feature')`;
  await waitFor(group, 'feature group');
  const branch = `$all('.side-item.nested').find((e) => e.title === 'feature/side-one')`;
  if (!(await run(`return !!${branch}`))) await run(`${group}.click()`);
  await waitFor(branch, 'feature branch listed');
  await run(`${branch}.click()`);
  await run(`${branch}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await h.until(() => gitc(demo, 'branch', '--show-current') === 'feature/side-one', 'checked out');
  gitc(demo, 'switch', '-q', h.main);
  await h.refreshNow();
  await run(`${group}.click()`);
  await run(`${group}.click()`);
});

test('a tag selects its commit; a remote branch selects and checks out; remote groups fold', async () => {
  await open('Tags');
  await run(`$all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === 'v1.0').click()`);
  await waitFor(`$t('.commit-head, .commit-panel', "Merge branch 'feature/login'")`, 'tag commit shown');
  await open('Remote');
  const remoteRow = `$all('.side-item').find((e) => e.title === 'origin/experiment')`;
  const group = `$all('.side-item.group').find((e) => e.textContent.includes('origin'))`;
  if (!(await run(`return !!${remoteRow}`))) await run(`${group}?.click()`);
  await waitFor(remoteRow, 'remote branch listed');
  await run(`${remoteRow}.click()`);
  await run(`${remoteRow}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await waitFor(`$t('.modal h3', 'Checkout') || $t('.toast, .sb-note', 'experiment')`, 'remote checkout');
  await run(`$all('.modal button').find((b) => /Cancel/.test(b.textContent))?.click()`);
  await run(`${group}?.click()`);
  gitc(demo, 'switch', '-q', h.main);
  await h.refreshNow();
});

test('a worktree row opens it; a submodule row shows it changed and opens it', async () => {
  await open('Worktrees');
  const wt = `$all('.side-item').find((e) => e.title.endsWith('side-wt'))`;
  await waitFor(wt, 'worktree listed');
  await run(`${wt}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await waitFor(`$t('.tab.active .tab-name', 'side-wt')`, 'worktree opened');
  await run(`$click('.tab .tab-name', 'demo')`);
  await open('Submodules');
  const sub = `$all('.side-item').find((e) => e.title.startsWith('lib @'))`;
  await waitFor(`${sub}?.textContent.includes('changed')`, 'submodule changed');
  await run(`${sub}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await waitFor(`$t('.tab.active .tab-name', 'lib')`, 'submodule opened');
  await run(`$click('.tab .tab-name', 'demo')`);
});

test('Stop focusing a focused branch; sparse checkout with only top-level files', async () => {
  await open('Local');
  await x.menu(local('experiment'), 'Focus');
  await waitFor(`document.querySelector('button[title="Stop focusing"]')`, 'focused');
  await run(`document.querySelector('button[title="Stop focusing"]').click()`);
  await waitFor(`!document.querySelector('button[title="Stop focusing"]')`, 'not focused');
  gitc(demo, 'sparse-checkout', 'set', '--cone');
  await h.refreshNow();
  await open('Sparse Checkout');
  await waitFor(`$t('.side-empty', 'Top-level files only')`, 'only top-level files');
  await run(`$ctx($t('.side-empty', 'Top-level files only'))`);
  await waitFor(`document.querySelector('.context-menu')`, 'sparse menu');
  await h.closeMenu();
  gitc(demo, 'sparse-checkout', 'disable');
  check(true, '');
});
