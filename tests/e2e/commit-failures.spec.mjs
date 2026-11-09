// Commit actions that can't go ahead or fail: Undo and Redo after the
// repository moved on, several commits with a merge among them, the first
// commit, cherry-picking changes the branch already has or several commits
// at once, patches that can't be written, the AI failing, and the signing
// key that can't be copied.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor } = h;
const x = actionHelpers(h);
const { check, toast } = x;
const MAIN = path.resolve(import.meta.dirname, '../../electron/main.js');
let demo;
const choose = async (title, label) => {
  await waitFor(`$t('.modal h3', ${JSON.stringify(title)})`, `${title} dialog`);
  await run(`$click('.modal button', ${JSON.stringify(label)})`);
};
const selectMenu = async (subjects, item) => {
  await x.selectRows(...subjects);
  await x.menu(x.row(subjects[0]), item);
};

test.beforeAll(async () => {
  ({ demo } = h);
  x.cleanWorkingCopy();
  // Two commits on a side branch to pick.
  gitc(demo, 'switch', '-qc', 'pick-src');
  x.commitFiles('Pick one', 'Pick two');
  gitc(demo, 'switch', '-q', h.main);
  await h.refreshNow();
});

test('Undo and Redo once the repository has moved on say so and drop the step', async () => {
  gitc(demo, 'tag', 'undo-me');
  await h.refreshNow();
  await run(`$click('.side-head', 'Tags')`);
  await x.menu(x.named('undo-me'), 'Delete undo-me locally');
  await choose('Delete tag', 'Delete');
  await toast('Deleted tag undo-me', 'deleted');
  x.commitFiles('Moved on');
  await h.refreshNow();
  await h.undo('delete tag undo-me', { key: true }).catch(() => {});
  await toast("Can't undo delete tag undo-me: the repository has changed since.", 'undo refused');

  gitc(demo, 'tag', 'redo-me');
  await h.refreshNow();
  await x.menu(x.named('redo-me'), 'Delete redo-me locally');
  await choose('Delete tag', 'Delete');
  await toast('Deleted tag redo-me', 'deleted');
  await h.undo('delete tag redo-me');
  await h.until(() => gitc(demo, 'tag', '--list', 'redo-me') === 'redo-me', 'undone');
  x.commitFiles('Moved on again');
  await h.refreshNow();
  await h.key('Z', { ctrl: true, shift: true });
  await toast("Can't redo delete tag redo-me: the repository has changed since.", 'redo refused');
});

test('several commits: a merge among them is refused; two from another branch picked, staged or committed', async () => {
  await selectMenu(["Merge branch 'feature/login'", 'Hotfix readme'], 'Cherry pick 2 commits');
  await toast('The selection contains merge commits; cherry pick those one at a time.', 'cherry pick refused');
  await selectMenu(["Merge branch 'feature/login'", 'Hotfix readme'], 'Revert 2 commits');
  await toast('The selection contains merge commits; revert those one at a time.', 'revert refused');
  // Squashing commits below a merge would flatten it.
  await selectMenu(['Hotfix readme', 'Commit number 3'], 'Squash 2 commits');
  await toast('There are merge commits between the selection and HEAD', 'squash refused');
  await selectMenu(['Hotfix readme', 'Commit number 3'], 'Move 2 commits up');
  await toast('There are merge commits between the selection and HEAD', 'move refused');
  // The first commit.
  await selectMenu(['Commit number 2', 'Commit number 1'], 'Drop 2 commits');
  await toast("The repository's first commit can't be squashed or dropped.", 'first commit refused');
  await selectMenu(['Commit number 2', 'Commit number 1'], 'Move 2 commits down');
  await toast('There is no older commit on the branch to move the selection below.', 'nothing below');

  await x.hasRow('Pick two');
  await selectMenu(['Pick two', 'Pick one'], 'Cherry pick 2 commits');
  await choose('Cherry pick 2 commits', 'Stage only');
  await toast('Staged the changes from 2 commits', 'staged');
  gitc(demo, 'reset', '-q', '--hard');
  await h.refreshNow();
  await selectMenu(['Pick two', 'Pick one'], 'Cherry pick 2 commits');
  await choose('Cherry pick 2 commits', 'Commit');
  await toast('Cherry-picked 2 commits', 'picked');
  check(x.subjects(2) === 'Pick two\nPick one', x.subjects(2));
});

test('cherry-picking changes the branch already has says there is nothing to do', async () => {
  // The original on pick-src (the copy on the branch comes first in the graph).
  const original = `$all('.graph-scroll .graph-row').filter((r) => r.querySelector('.msg-text')?.firstChild?.textContent === 'Pick one').at(-1)`;
  // One commit selected, not the two from before.
  await run(`${original}.dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  await x.menu(original, 'Cherry pick commit');
  await choose('Cherry pick', 'Commit').catch(() => {});
  await toast('Nothing to cherry-pick', 'nothing to pick');
});

test("patches that can't be written, and the AI failing, say why", async () => {
  await h.failGit('formatPatch', 'fatal: cannot write the patch');
  await x.clickRow('Pick two');
  await x.menu(x.row('Pick two'), 'Save as a patch');
  await toast('fatal: cannot write the patch', 'one patch refused');
  await h.failGit('formatPatches', 'fatal: cannot write the patches');
  await selectMenu(['Pick two', 'Pick one'], 'Save commits as a patch');
  await toast('fatal: cannot write the patches', 'patches refused');

  await h.mainEval(`(() => {
    const req = process.mainModule.require('module').createRequire(${JSON.stringify(MAIN)});
    req('./settings').update({ ai: { enabled: true, consent: true, provider: 'ollama' } });
  })()`);
  await h.failMain('./ai', 'commitMessage', 'the model is busy');
  // A change to describe.
  fs.appendFileSync(path.join(demo, 'README.md'), 'to describe\n');
  gitc(demo, 'add', 'README.md');
  await h.refreshNow();
  await waitFor(`document.querySelector('.graph-row.wip')`, 'work in progress');
  await run(`$click('.graph-row.wip')`);
  await waitFor(
    `document.querySelector('.wip-panel .ai-btn, .commit-box .ai-btn, button[title="Write the message with AI"]')`,
    'AI button',
  );
  await run(`document.querySelector('button[title="Write the message with AI"]').click()`);
  await toast('AI: the model is busy', 'commit message refused');
  await h.failMain('./ai', 'regroup', 'the model is down');
  await selectMenu(['Pick two', 'Pick one'], 'Regroup 2 commits with AI');
  await toast('AI: the model is down', 'regroup refused');
});

test("the signing key can't be copied", async () => {
  await h.failGit('publicKey', 'No signing key is set');
  await h.key('P', { ctrl: true, shift: true });
  await h.palette('Set Up Commit Signing');
  await waitFor(`document.querySelector('.modal')`, 'signing dialog');
  await run(`$all('.modal button').find((b) => /Copy/.test(b.textContent)).click()`);
  await toast('No signing key is set', 'copy refused');
  await run(`$all('.modal button').find((b) => /Cancel|Close/.test(b.textContent))?.click()`);
});
