// Branch actions that stop part-way or are refused: merging into another
// branch that conflicts (back out, or stay to resolve), a rebase with nothing
// to move or that git can't list, deleting branches git won't delete, and
// fast-forwarding the checked-out branch from a dropped label.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor } = h;
const x = actionHelpers(h);
const { check, toast } = x;
let demo;
const confirm = async (title, button) => {
  await waitFor(`$t('.modal h3', ${JSON.stringify(title)})`, `${title} dialog`);
  await run(`$click('.modal button', ${JSON.stringify(button)})`);
};
const label = (n) =>
  `$all('.graph-row .ref-label').find((e) => e.querySelector('.ref-name')?.textContent === ${JSON.stringify(n)})`;
// A branch row in the Local section, which can be dragged like a label.
const row = (n) =>
  `$all('.side-section').find((s) => s.querySelector('.side-title')?.textContent === 'Local')?.querySelectorAll('.side-item').values().find((e) => e.title === ${JSON.stringify(n)} || e.title.startsWith(${JSON.stringify(`${n} → `)}))`;

test.beforeAll(async () => {
  ({ demo } = h);
  x.cleanWorkingCopy();
  // Two branches that change the same line.
  for (const b of ['conf-a', 'conf-b']) {
    gitc(demo, 'switch', '-qc', b, h.main);
    fs.writeFileSync(path.join(demo, 'README.md'), `${b}\n`);
    gitc(demo, 'commit', '-qam', `${b} readme`);
  }
  gitc(demo, 'switch', '-q', h.main);
  await h.refreshNow();
  await run(`window.$drag = (src, dst) => {
    const dt = new DataTransfer(); const r = dst.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 10, clientY: r.top + 10 };
    src.dispatchEvent(new DragEvent('dragstart', at));
    dst.dispatchEvent(new DragEvent('dragenter', at)); dst.dispatchEvent(new DragEvent('dragover', at));
    dst.dispatchEvent(new DragEvent('drop', at)); src.dispatchEvent(new DragEvent('dragend', at));
  }; return true`);
});

test('merging into another branch that conflicts: back out, or stay to resolve', async () => {
  const drop = async () => {
    await waitFor(`${label('conf-a')} && ${label('conf-b')}`, 'labels');
    await run(`$drag(${label('conf-a')}, ${label('conf-b')})`);
    await h.clickMenu('Merge conf-a into conf-b');
  };
  await drop();
  await confirm('Merge conflicts', 'Cancel');
  await toast('Merge of conf-a into conf-b cancelled', 'backed out');
  check(gitc(demo, 'branch', '--show-current') === h.main, 'back on main');
  await drop();
  await confirm('Merge conflicts', 'Yes');
  await h.until(() => gitc(demo, 'branch', '--show-current') === 'conf-b', 'stayed on conf-b');
  gitc(demo, 'merge', '--abort');
  gitc(demo, 'switch', '-q', h.main);
  await h.refreshNow();
});

test('rebase: nothing to move, and a list git refuses', async () => {
  await waitFor(label('conf-a'), 'conf-a label');
  await x.menu(x.item('conf-a'), `Rebase ${h.main} onto conf-a`);
  await waitFor(`$t('.modal h3', 'Rebase') || $t('.toast, .sb-note', 'rebase')`, 'rebase offered');
  await run(`$all('.modal button').find((b) => /Cancel/.test(b.textContent))?.click()`);
  await h.failGit('rebaseCommits', 'fatal: bad revision');
  await run(`$drag(${row('conf-a')}, ${row(h.main)})`);
  await h.clickMenu(`Interactive Rebase conf-a onto ${h.main}`);
  await toast('fatal: bad revision', 'refusal shown');
  // A branch already on top of the other has nothing to rebase.
  gitc(demo, 'branch', 'on-top', h.main);
  await h.refreshNow();
  await waitFor(row('on-top'), 'on-top listed');
  await run(`$drag(${row('on-top')}, ${row(h.main)})`);
  await h.closeMenu();
});

test('deleting a branch: another refusal, not merged and kept, forced but refused', async () => {
  gitc(demo, 'branch', 'del-a', 'conf-a');
  await h.refreshNow();
  await h.failGit('deleteBranch', 'error: the branch is protected');
  await x.menu(x.item('del-a'), 'Delete del-a');
  await confirm('Delete branch', 'Delete').catch(() => {});
  await toast('error: the branch is protected', 'refusal shown');
  await x.menu(x.item('del-a'), 'Delete del-a');
  await confirm('Delete branch', 'Delete').catch(() => {});
  await confirm('Branch not merged', 'Cancel');
  check(gitc(demo, 'branch', '--list', 'del-a') !== '', 'kept');
  await h.failGit('deleteBranch', 'error: still protected', 2);
  await x.menu(x.item('del-a'), 'Delete del-a');
  await confirm('Delete branch', 'Delete').catch(() => {});
  await toast('error: still protected', 'forced delete refused');
});

test('deleting several branches: some not merged (forced), one refused, and a folder of only the checked-out one', async () => {
  for (const b of ['many/one', 'many/two', 'many/three']) gitc(demo, 'branch', b, 'conf-b');
  await h.refreshNow();
  await h.failMain('./git', 'ops.deleteBranch', 'error: many/one is protected');
  const folder = `$all('.side-item.group, .side-item').find((e) => e.textContent.trim().startsWith('many'))`;
  await waitFor(folder, 'many folder');
  await x.menu(folder, 'Delete 3 local branches in "many"').catch(() => x.menu(folder, 'Delete'));
  await confirm('Delete branches', 'Delete');
  await confirm('Branches not merged', 'Force delete');
  await h.until(() => !gitc(demo, 'branch', '--list', 'many/two'), 'the unmerged ones forced');
  check(gitc(demo, 'branch', '--list', 'many/one') !== '', 'the refused one kept');
});

test('fast-forward the checked-out branch from a dropped label', async () => {
  gitc(demo, 'branch', 'ahead', h.main);
  x.commitFiles('Ahead of main');
  gitc(demo, 'branch', '-f', 'ahead', 'HEAD');
  gitc(demo, 'reset', '-q', '--hard', 'HEAD~1');
  await h.refreshNow();
  await waitFor(`${row('ahead')} && ${row(h.main)}`, 'branches');
  await run(`$drag(${row('ahead')}, ${row(h.main)})`);
  await h.clickMenu(`Fast-forward ${h.main} to ahead`);
  await h.until(() => x.sha(h.main) === x.sha('ahead'), 'fast-forwarded');
});
