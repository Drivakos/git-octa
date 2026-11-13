// Each branch action undone, then redone: create a branch, check one out
// (local, remote and a commit), rename, fast-forward, and delete one or
// several branches.
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor } = h;
const x = actionHelpers(h);
let demo;
const current = () => gitc(demo, 'branch', '--show-current');
const exists = (b) => gitc(demo, 'branch', '--list', b) !== '';
// Undo `label`, wait for `undone`; Redo it, wait for `redone`.
const undoRedo = async (label, undone, redone) => {
  await h.undo(label);
  await h.until(undone, `undo ${label}`);
  await x.redo(label);
  await h.until(redone, `redo ${label}`);
};
const confirm = async (title, button) => {
  await waitFor(`$t('.modal h3', ${JSON.stringify(title)})`, `${title} dialog`);
  await run(`$click('.modal button', ${JSON.stringify(button)})`);
};
const inline = async (name) => {
  await waitFor(`document.querySelector('.ref-input')`, 'name box');
  await run(
    `const i = document.querySelector('.ref-input'); $type(i, ${JSON.stringify(name)}); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`,
  );
};
const dbl = (target) => run(`${target}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);

test.beforeAll(async () => {
  ({ demo } = h);
  x.cleanWorkingCopy();
  x.addRemote('origin');
  gitc(demo, 'push', '-q', 'origin', 'experiment:from-remote');
  gitc(demo, 'fetch', '-q', 'origin');
  await h.refreshNow();
  await waitFor(x.item('origin/from-remote'), 'remote branch read');
});

test('create a branch, check out local and remote branches and a commit: each undone and redone', async () => {
  await x.menu(x.row('Commit number 3'), 'Create branch here');
  await inline('made-here');
  await h.until(() => exists('made-here'), 'created');
  await undoRedo(
    'create branch made-here',
    () => !exists('made-here'),
    () => exists('made-here'),
  );
  gitc(demo, 'switch', '-q', h.main);
  await h.refreshNow();

  await dbl(`${x.item('experiment')}.querySelector('.item-name')`);
  await h.until(() => current() === 'experiment', 'checked out');
  await undoRedo(
    'checkout experiment',
    () => current() === h.main,
    () => current() === 'experiment',
  );
  gitc(demo, 'switch', '-q', h.main);
  await h.refreshNow();

  await dbl(x.item('origin/from-remote'));
  await h.until(() => current() === 'from-remote', 'remote checked out');
  await undoRedo(
    'checkout from-remote',
    () => current() === h.main,
    () => current() === 'from-remote',
  );
  gitc(demo, 'switch', '-q', h.main);
  await h.refreshNow();

  await x.menu(x.row('Commit number 2'), 'Checkout this commit');
  await confirm('Check out commit', 'Check out');
  await h.until(() => current() === '', 'detached');
  const at = x.short('HEAD');
  await undoRedo(
    `checkout ${at}`,
    () => current() === h.main,
    () => current() === '',
  );
  gitc(demo, 'switch', '-q', h.main);
  await h.refreshNow();
});

test('rename, fast-forward and delete one or several branches: each undone and redone', async () => {
  await x.menu(x.item('made-here'), 'Rename made-here');
  await inline('renamed-here');
  await h.until(() => exists('renamed-here'), 'renamed');
  await undoRedo(
    'rename made-here',
    () => exists('made-here'),
    () => exists('renamed-here'),
  );

  gitc(demo, 'branch', 'ff-target', 'HEAD');
  x.commitFiles('Ahead for ff');
  gitc(demo, 'branch', '-f', 'ff-target', 'HEAD');
  gitc(demo, 'reset', '-q', '--hard', 'HEAD~1');
  const before = x.sha('HEAD');
  await h.refreshNow();
  await x.menu(x.item('ff-target'), `Fast-forward ${h.main} to ff-target`).catch(async () => {
    await x.menu(x.item('ff-target'), 'Merge ff-target into ' + h.main);
  });
  await h.until(() => x.sha('HEAD') === x.sha('ff-target'), 'fast-forwarded');
  // The app adds the fast-forward to its history just after git is done: until
  // then Undo still names the rename.
  await waitFor(
    `!$tool('Undo').querySelector('button').title.startsWith('Undo rename made-here')`,
    'fast-forward in the history',
  );
  const label = await run(
    `return $tool('Undo').querySelector('button').title.replace(/^Undo /, '').replace(/ \\(.*\\)$/, '')`,
  );
  await undoRedo(
    label,
    () => x.sha('HEAD') === before,
    () => x.sha('HEAD') === x.sha('ff-target'),
  );

  await x.menu(x.item('renamed-here'), 'Delete renamed-here');
  await confirm('Delete branch', 'Delete');
  await h.until(() => !exists('renamed-here'), 'deleted');
  await undoRedo(
    'delete renamed-here',
    () => exists('renamed-here'),
    () => !exists('renamed-here'),
  );

  for (const b of ['two/a', 'two/b']) gitc(demo, 'branch', b, h.main);
  await h.refreshNow();
  const folder = `$all('.side-item').find((e) => e.textContent.trim().startsWith('two'))`;
  await waitFor(folder, 'folder');
  await x.menu(folder, 'Delete 2 branches in folder "two"');
  await confirm('Delete branches', 'Delete');
  await h.until(() => !exists('two/a') && !exists('two/b'), 'both deleted');
  await undoRedo(
    'delete 2 branches',
    () => exists('two/a') && exists('two/b'),
    () => !exists('two/a') && !exists('two/b'),
  );
});
