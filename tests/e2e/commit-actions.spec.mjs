// The commit menu's actions, performed and checked against the repository:
// copy SHAs, save patches, reset soft / mixed / hard, cherry pick, revert,
// edit a message, squash and move commits, with Undo and Redo.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor } = h;
const x = actionHelpers(h);
const { check, toast, sha, short, subjects } = x;
let demo, main;
const status = () => gitc(demo, 'status', '--porcelain');

// A clean working copy and three commits of its own on main.
test.beforeAll(async () => {
  ({ demo, main } = h);
  x.cleanWorkingCopy();
  x.commitFiles('Act 1', 'Act 2', 'Act 3');
  await x.recordClipboard();
  await h.refreshNow();
  await x.rowIs(0, 'Act 3', 'own commits in the graph');
});

test('Copy commit SHA and Copy commit SHAs put the full SHAs on the clipboard', async () => {
  await x.rowMenu('Act 1');
  check((await x.copyFromMenu('Copy commit SHA')) === sha('HEAD~2'), 'Copy commit SHA');
  await x.selectRows('Act 3', 'Act 2');
  await x.rowMenu('Act 2');
  const copied = await x.copyFromMenu('Copy commit SHAs');
  check(copied.split('\n').sort().join() === [sha('HEAD'), sha('HEAD~1')].sort().join(), 'Copy commit SHAs: ' + copied);
});

test('Save as a patch and Save commits as a patch write the patch where the Save dialog says', async () => {
  const one = path.join(h.root, 'one.patch');
  await x.saveNextAs(one);
  await x.menu(x.row('Act 1'), 'Save as a patch');
  await toast(`Saved patch to ${one}`, 'one patch saved');
  const text = fs.readFileSync(one, 'utf8');
  check(text.includes('Subject: [PATCH] Act 1') && text.includes('+Act 1'), 'patch of Act 1:\n' + text);

  const two = path.join(h.root, 'two.patch');
  await x.saveNextAs(two);
  await x.selectRows('Act 3', 'Act 2');
  await x.menu(x.row('Act 3'), 'Save commits as a patch');
  await toast(`Saved patch to ${two}`, 'two patches saved');
  const both = fs.readFileSync(two, 'utf8');
  const [at2, at3] = [both.indexOf('Act 2\n'), both.indexOf('Act 3\n')];
  check(at2 > 0 && at3 > at2 && !both.includes('Subject: [PATCH] Act 1'), 'patch of Act 2 and 3:\n' + both);
  await x.clickRow('Act 3');
});

for (const [mode, item, after] of [
  ['soft', 'Soft: changes stay staged', { cached: 'act-3.txt', status: 'A  act-3.txt' }],
  ['mixed', 'Mixed: changes stay, unstaged', { cached: '', status: '?? act-3.txt' }],
  ['hard', 'Hard: changes are thrown away', { cached: '', status: '' }],
]) {
  test(`Reset ${mode} moves the branch and keeps the changes as it says; Undo and Redo`, async () => {
    const [top, target] = [sha('HEAD'), sha('HEAD~1')];
    await x.menu(x.row('Act 2'), `Reset ${main} to this commit`);
    await waitFor(`$t('.context-menu.nested .menu-item', ${JSON.stringify(item)})`, 'reset submenu');
    await run(`$click('.context-menu.nested .menu-item', ${JSON.stringify(item)})`);
    await waitFor(`$t('.modal h3', '(${mode})')`, 'reset confirm');
    await run(`$click('.modal button', 'Reset ${mode}')`);
    // The same reset in the test before may still show its message: wait for git.
    await h.until(() => sha('HEAD') === target, `reset ${mode}`);
    check(gitc(demo, 'diff', '--cached', '--name-only') === after.cached, `reset ${mode}: index`);
    check(status() === after.status, `reset ${mode}: working tree ${status()}`);
    check(fs.existsSync(path.join(demo, 'act-3.txt')) === (mode !== 'hard'), `reset ${mode}: act-3.txt`);

    await h.undo(`reset to ${short(target)}`);
    await h.until(() => sha('HEAD') === top, `undo reset ${mode}`);
    check(status() === '', `undo reset ${mode}: ${status()}`);
    await x.redo(`reset to ${short(target)}`);
    await h.until(() => sha('HEAD') === target, `redo reset ${mode}`);
    check(status() === after.status, `redo reset ${mode}: ${status()}`);
    // Back through Undo, not git: the next mode's reset has the same label, and
    // an entry left at the top of the history would be undone in its place.
    await h.undo(`reset to ${short(target)}`);
    await h.until(() => sha('HEAD') === top && status() === '', `undo reset ${mode} again`);
    gitc(demo, 'reset', '-q', '--hard', top);
    gitc(demo, 'clean', '-qfd');
    await h.refreshNow();
    await x.rowIs(0, 'Act 3', 'back at Act 3');
  });
}

test('Cherry pick commit applies a commit from another branch as a new commit; Undo and Redo', async () => {
  const top = sha('HEAD');
  const picked = short('experiment');
  await x.menu(x.row('Experiment'), 'Cherry pick commit');
  await waitFor(`$t('.modal h3', 'Cherry pick commit')`, 'cherry-pick choice');
  await run(`$click('.modal button', 'Commit')`);
  await toast(`Cherry-picked ${picked}`, 'cherry-picked');
  check(subjects(1) === 'Experiment' && sha('HEAD~1') === top, 'cherry-pick commit');
  check(fs.existsSync(path.join(demo, 'exp.txt')) && status() === '', 'cherry-picked file');
  await h.undo(`cherry-pick ${picked}`);
  await toast(`Undid cherry-pick ${picked}`, 'cherry-pick undone');
  check(sha('HEAD') === top && !fs.existsSync(path.join(demo, 'exp.txt')), 'undo cherry-pick');
  await x.redo(`cherry-pick ${picked}`);
  await toast(`Redid cherry-pick ${picked}`, 'cherry-pick redone');
  check(subjects(1) === 'Experiment', 'redo cherry-pick');
  gitc(demo, 'reset', '-q', '--hard', top);
  await h.refreshNow();
  await x.rowIs(0, 'Act 3', 'back at Act 3');
});

test('Revert commit adds a commit that undoes it; Undo removes it', async () => {
  const top = sha('HEAD');
  const reverted = short('HEAD');
  await x.menu(x.row('Act 3'), 'Revert commit');
  await waitFor(`$t('.modal h3', 'Revert commit')`, 'revert choice');
  await run(`$click('.modal button', 'Commit')`);
  await toast(`Reverted ${reverted}`, 'reverted');
  check(subjects(1) === 'Revert "Act 3"' && sha('HEAD~1') === top, 'revert commit: ' + subjects(1));
  check(!fs.existsSync(path.join(demo, 'act-3.txt')) && status() === '', 'revert removed act-3.txt');
  await h.undo(`revert ${reverted}`);
  await toast(`Undid revert ${reverted}`, 'revert undone');
  check(sha('HEAD') === top && fs.existsSync(path.join(demo, 'act-3.txt')), 'undo revert');
});

test('Revert 2 commits reverts the selected commits, newest first; Undo removes them', async () => {
  const top = sha('HEAD');
  await x.rowIs(0, 'Act 3', 'revert undone in the graph');
  await x.selectRows('Act 3', 'Act 2');
  await x.menu(x.row('Act 2'), 'Revert 2 commits');
  await waitFor(`$t('.modal h3', 'Revert 2 commits')`, 'revert many choice');
  await run(`$click('.modal button', 'Commit')`);
  await toast('Reverted 2 commits', 'reverted two');
  check(subjects(2) === 'Revert "Act 2"\nRevert "Act 3"' && sha('HEAD~2') === top, 'revert 2: ' + subjects(2));
  check(!fs.existsSync(path.join(demo, 'act-2.txt')) && !fs.existsSync(path.join(demo, 'act-3.txt')), 'files');
  await h.undo('revert 2 commits');
  await toast('Undid revert 2 commits', 'revert 2 undone');
  check(sha('HEAD') === top && status() === '', 'undo revert 2');
  await x.clickRow('Act 3');
});

// App bug: from a commit other than the one shown in the panel, "Edit commit
// message" shows that commit but leaves its message closed; from the commit
// already shown, it opens. (Likely cause: in CommitPanel's MessageBox, the
// effect that closes the editor on a new message runs after the one that opens
// it on the request.) Marked as failing until that is fixed.
test('Edit commit message from the menu opens the editor for a commit that was not selected', async () => {
  test.fail();
  await x.rowIs(0, 'Act 3', 'revert 2 undone in the graph');
  await x.clickRow('Act 3');
  await waitFor(`$t('.commit-subject', 'Act 3')`, 'Act 3 shown');
  await x.menu(x.row('Act 2'), 'Edit commit message');
  await waitFor(`document.querySelector('.reword input.summary')?.value === 'Act 2'`, 'message editor', 5000);
});

test('Edit commit message from the menu rewords an older commit; Undo puts the old message back', async () => {
  await h.closeMenu();
  const top = sha('HEAD');
  // Shown first: see the test above.
  await x.clickRow('Act 2');
  await waitFor(`$t('.commit-subject', 'Act 2') && !document.querySelector('.reword')`, 'Act 2 shown');
  await x.menu(x.row('Act 2'), 'Edit commit message');
  await waitFor(`document.querySelector('.reword input.summary')?.value === 'Act 2'`, 'message editor');
  await run(`$type('.reword input.summary', 'Act 2, reworded')`);
  await run(`$click('.reword-actions button', 'Update Message')`);
  await toast('Commit message updated', 'reworded');
  check(subjects(3) === 'Act 3\nAct 2, reworded\nAct 1', 'reword: ' + subjects(3));
  check(gitc(demo, 'rev-parse', 'HEAD^{tree}') === gitc(demo, 'rev-parse', `${top}^{tree}`), 'reword changed files');
  await h.undo('reword');
  await toast('Undid reword', 'reword undone');
  check(sha('HEAD') === top && status() === '', 'undo reword');
});

test('Squash 2 commits from the menu combines them, keeping both messages', async () => {
  await x.rowIs(1, 'Act 2', 'reword undone in the graph');
  const base = sha('HEAD~2');
  await x.selectRows('Act 3', 'Act 2');
  await x.menu(x.row('Act 3'), 'Squash 2 commits');
  await waitFor(`$t('.modal h3', 'Squash 2 commits')`, 'squash confirm');
  await run(`$click('.modal button', 'Squash')`);
  await toast('Squashed 2 commits', 'squashed', 20000);
  check(gitc(demo, 'log', '-1', '--format=%B') === 'Act 2\n\nAct 3', 'squash message');
  check(sha('HEAD~1') === base && status() === '', 'squash parent');
  check(gitc(demo, 'show', '--format=', '--name-only', 'HEAD') === 'act-2.txt\nact-3.txt', 'squash files');
});

test('Move 2 commits down and up from the menu reorder them', async () => {
  x.commitFiles('Act 4', 'Act 5');
  await h.refreshNow();
  await x.rowIs(0, 'Act 5', 'Act 4 and 5 in the graph');
  await x.selectRows('Act 5', 'Act 4');
  await x.menu(x.row('Act 4'), 'Move 2 commits down');
  await toast('Moved 2 commits down', 'moved down', 20000);
  check(subjects(4) === 'Act 2\nAct 5\nAct 4\nAct 1', 'move down: ' + subjects(4));
  await x.rowIs(0, 'Act 2', 'moved down in the graph');
  await x.selectRows('Act 5', 'Act 4');
  await x.menu(x.row('Act 5'), 'Move 2 commits up');
  await toast('Moved 2 commits up', 'moved up', 20000);
  check(subjects(4) === 'Act 5\nAct 4\nAct 2\nAct 1', 'move up: ' + subjects(4));
  check(status() === '', 'move left changes');
});
