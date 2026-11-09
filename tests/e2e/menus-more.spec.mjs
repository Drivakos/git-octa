// Menu items no other spec clicks, and menus by keyboard: a worktree at a
// commit or from a branch, rebasing onto a commit, a branch's commit SHA,
// marking commits during a bisect, pushing a branch by dropping it on a
// remote one, and ↑ ↓ Home End → ← and the pointer in a menu with a submenu.
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor } = h;
const x = actionHelpers(h);
const { check } = x;
let demo, origin;
const cancel = () => run(`$all('.modal button').find((b) => /^Cancel$/.test(b.textContent.trim()))?.click()`);
const key = (k) =>
  run(
    `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true }))`,
  );

test.beforeAll(async () => {
  ({ demo } = h);
  x.cleanWorkingCopy();
  origin = x.addRemote('origin');
  await x.recordClipboard();
  await h.refreshNow();
  await waitFor(x.item('origin/experiment'), 'remote read');
});

test('a worktree at a commit or from a branch, rebasing onto a commit, a branch’s commit SHA', async () => {
  await x.menu(x.row('Commit number 3'), 'New worktree at this commit');
  await waitFor(`$t('.modal h3', 'worktree') || document.querySelector('.modal')`, 'worktree dialog');
  await cancel();
  await x.menu(x.item('experiment'), 'Create worktree from experiment');
  await waitFor(`document.querySelector('.modal')`, 'worktree from a branch');
  await cancel();
  await x.menu(x.row('Experiment'), `Rebase ${h.main} onto this commit`);
  await waitFor(`document.querySelector('.modal')`, 'rebase dialog');
  await cancel();
  await run(`$ctx(${x.item('experiment')})`);
  check((await x.copyFromMenu('Copy commit SHA')) === x.sha('experiment'), 'branch commit copied');
});

test('during a bisect, commits are marked good or bad from their menu', async () => {
  gitc(demo, 'bisect', 'start');
  gitc(demo, 'bisect', 'bad', 'HEAD');
  gitc(demo, 'bisect', 'good', 'HEAD~3');
  await h.refreshNow();
  await x.menu(x.row('Commit number 3'), 'Bisect: mark as good');
  await h.until(() => gitc(demo, 'bisect', 'log').includes('good:'), 'marked good');
  const next = x.subjects(1, 'HEAD');
  await x.hasRow(next);
  await x.menu(x.row(next), 'Bisect: mark as bad');
  await h.until(
    () =>
      gitc(demo, 'bisect', 'log')
        .split('\n')
        .filter((l) => l.startsWith('# bad')).length >= 2,
    'marked bad',
  );
  gitc(demo, 'bisect', 'reset');
  await h.refreshNow();
});

test('a branch dropped on a remote branch pushes to it', async () => {
  await run(`window.$drag = (src, dst) => {
    const dt = new DataTransfer(); const r = dst.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 10, clientY: r.top + 10 };
    src.dispatchEvent(new DragEvent('dragstart', at));
    dst.dispatchEvent(new DragEvent('dragenter', at)); dst.dispatchEvent(new DragEvent('dragover', at));
    dst.dispatchEvent(new DragEvent('drop', at)); src.dispatchEvent(new DragEvent('dragend', at));
  }; return true`);
  await run(`$drag(${x.item('experiment')}, ${x.item('origin/feature/login')})`);
  await h.clickMenu('Push experiment to origin/feature/login');
  await waitFor(`document.querySelector('.modal') || $t('.toast, .sb-note', 'Pushed')`, 'pushed or asked');
  await run(`$all('.modal button').find((b) => /Force|Push/.test(b.textContent))?.click()`);
  await h.until(() => gitc(origin, 'rev-parse', 'feature/login') === x.sha('experiment'), 'pushed');
});

test('a menu by keyboard and pointer: ↑ ↓ Home End, → opens a submenu and ← closes it', async () => {
  await run(`$click('.side-head', 'Tags')`);
  await waitFor(x.named('v1.0'), 'tag listed');
  await run(`$ctx(${x.named('v1.0')})`);
  await waitFor(`document.querySelector('.context-menu .menu-item')`, 'menu open');
  await run(`document.querySelector('.context-menu .menu-item:not(:disabled)').focus()`);
  for (const k of ['ArrowDown', 'ArrowUp', 'End', 'Home']) await key(k);
  const sub = `$all('.context-menu .menu-item[aria-haspopup]').find((b) => b.textContent.includes('Delete tag from remote'))`;
  await waitFor(sub, 'submenu item');
  await run(`${sub}.focus()`);
  await key('ArrowRight');
  await waitFor(`document.querySelector('.context-menu.nested')`, 'submenu by key');
  await run(`document.querySelector('.context-menu.nested .menu-item')?.focus()`);
  await key('ArrowLeft');
  await waitFor(`!document.querySelector('.context-menu.nested')`, 'submenu closed by key');
  // The pointer: over the submenu item opens it, over another closes it.
  await run(`${sub}.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`);
  await run(
    `$all('.context-menu .menu-item').find((b) => !b.getAttribute('aria-haspopup'))?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`,
  );
  await h.closeMenu();
});
