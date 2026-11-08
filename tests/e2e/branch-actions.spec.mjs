// The branch menus' actions, performed and checked against the repository:
// checking out remote branches and commits, creating a branch from a remote
// one, deleting branches (one, with its remote branch, several), rebasing,
// interactive rebase, fast-forward, upstreams, pull, pushing to a chosen
// remote, copying names, and hiding or focusing branches in the graph.
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor } = h;
const x = actionHelpers(h);
const { check, toast, sha, short, current } = x;
let demo, main, origin, backup;
const branches = () => gitc(demo, 'branch', '--format=%(refname:short)').split('\n');
const sideMenu = async (name) => {
  await waitFor(x.item(name), `${name} in the left panel`);
  await run(`$ctx(${x.item(name)})`);
};
const confirm = (title, button) =>
  waitFor(`$t('.modal h3', ${JSON.stringify(title)})`, `${title} dialog`).then(() =>
    run(`$click('.modal button', ${JSON.stringify(button)})`),
  );

// A clean working copy, and two remotes in local folders.
test.beforeAll(async () => {
  ({ demo, main } = h);
  x.cleanWorkingCopy();
  origin = x.addRemote('origin');
  backup = x.addRemote('backup');
  gitc(demo, 'push', '-q', 'origin', 'experiment:refs/heads/remote-only');
  gitc(demo, 'fetch', '-q', 'origin');
  await x.recordClipboard();
  await h.refreshNow();
  await waitFor(x.item('origin/remote-only'), 'remote branches listed');
});

test('Checkout a remote branch creates a tracking branch; Undo goes back and removes it', async () => {
  await x.menu(x.item('origin/remote-only'), 'Checkout origin/remote-only');
  await toast('Created remote-only tracking origin/remote-only', 'remote branch checked out');
  check(current() === 'remote-only', 'current: ' + current());
  check(gitc(demo, 'rev-parse', '--abbrev-ref', 'remote-only@{u}') === 'origin/remote-only', 'upstream');
  check(sha('HEAD') === sha('experiment'), 'HEAD at the remote branch');
  await h.undo('checkout remote-only');
  await h.until(() => current() === main, 'undo checkout remote branch');
  check(!branches().includes('remote-only'), 'undo left the tracking branch');
});

test('Create branch here from the remote-branch menu names it inline and checks it out', async () => {
  await x.menu(x.item('origin/remote-only'), 'Create branch here');
  await waitFor(`document.querySelector('.ref-input')`, 'inline branch name');
  await run(
    `const i = document.querySelector('.ref-input'); $type(i, 'from-remote'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`,
  );
  await toast('Created branch from-remote', 'branch created');
  check(current() === 'from-remote' && sha('from-remote') === sha('origin/remote-only'), 'from-remote');
  await h.undo('create branch from-remote');
  await h.until(() => current() === main && !branches().includes('from-remote'), 'undo create branch');
});

test('Checkout this commit detaches HEAD there; Undo goes back to the branch', async () => {
  const at = sha(`${main}~3`);
  check(gitc(demo, 'log', '-1', '--format=%s', at) === 'Commit number 2', 'fixture history changed');
  await x.menu(x.row('Commit number 2'), 'Checkout this commit');
  await confirm('Check out commit', 'Check out');
  await toast(`Checked out ${short(at)}`, 'commit checked out');
  check(current() === '' && sha('HEAD') === at, 'detached at Commit number 2');
  await h.undo(`checkout ${short(at)}`);
  await h.until(() => current() === main, 'undo checkout commit');
});

test('Delete a merged branch, then an unmerged one after a second yes; Undo brings the first back', async () => {
  gitc(demo, 'branch', 'doomed', `${main}~1`);
  gitc(demo, 'branch', 'unmerged', 'experiment');
  const lone = gitc(demo, 'commit-tree', 'HEAD^{tree}', '-p', 'experiment', '-m', 'Only on unmerged');
  gitc(demo, 'branch', '-f', 'unmerged', lone);
  const doomed = sha('doomed');
  await h.refreshNow();
  await x.menu(x.item('doomed'), 'Delete doomed');
  await confirm('Delete branch', 'Delete');
  await toast('Deleted doomed', 'doomed deleted');
  check(!branches().includes('doomed'), 'doomed still there');
  await h.undo('delete doomed');
  await h.until(() => branches().includes('doomed'), 'undo delete');
  check(sha('doomed') === doomed, 'doomed restored elsewhere');

  await x.menu(x.item('unmerged'), 'Delete unmerged');
  await confirm('Delete branch', 'Delete');
  await confirm('Branch not merged', 'Force delete');
  await toast('Deleted unmerged', 'unmerged deleted');
  check(!branches().includes('unmerged'), 'unmerged still there');
});

test('Delete a branch and its remote branch together', async () => {
  gitc(demo, 'branch', 'both', `${main}~1`);
  gitc(demo, 'push', '-q', '-u', 'origin', 'both');
  await h.refreshNow();
  await x.menu(x.item('both'), 'Delete both and origin/both');
  await confirm('Delete branches', 'Delete');
  await toast('Deleted both and origin/both', 'both deleted');
  check(!branches().includes('both'), 'local both still there');
  check(gitc(origin, 'branch', '--list', 'both') === '', 'origin still has both');
});

test('Several branches picked in the left panel: Copy branch names, Delete 2 local branches, Undo', async () => {
  gitc(demo, 'branch', 'pick-a', `${main}~1`);
  gitc(demo, 'branch', 'pick-b', `${main}~2`);
  await h.refreshNow();
  await waitFor(`${x.item('pick-a')} && ${x.item('pick-b')}`, 'picked branches listed');
  for (const n of ['pick-a', 'pick-b'])
    await run(`${x.item(n)}.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`);
  await waitFor(`$t('.picked-bar', '2 branches selected')`, 'two branches picked');
  await sideMenu('pick-b');
  check((await x.copyFromMenu('Copy branch names')) === 'pick-a\npick-b', 'copied branch names');
  await x.menu(x.item('pick-b'), 'Delete 2 local branches');
  await confirm('Delete branches', 'Delete');
  await toast('Deleted 2 branches', 'two deleted');
  check(!branches().some((b) => b.startsWith('pick-')), 'picked branches still there');
  await h.undo('delete 2 branches');
  await h.until(() => branches().includes('pick-a') && branches().includes('pick-b'), 'undo delete 2');
  gitc(demo, 'branch', '-D', 'pick-a', 'pick-b', 'doomed');
});

test('Rebase onto from the branch menu replays the branch; Undo puts it back', async () => {
  gitc(demo, 'switch', '-qc', 'topic', `${main}~3`);
  x.commitFiles('Topic work');
  const before = sha('topic');
  await h.refreshNow();
  await waitFor(`$t('.tb-big', 'topic')`, 'topic checked out');
  await x.menu(x.item('experiment'), 'Rebase topic onto experiment');
  await confirm('Rebase', 'Rebase');
  await toast('Rebased topic onto experiment', 'rebased');
  check(sha('topic~1') === sha('experiment') && current() === 'topic', 'topic not on experiment');
  await h.undo('rebase onto experiment');
  await h.until(() => sha('topic') === before, 'undo rebase');
});

test('Interactive rebase from the branch menu and from a commit row', async () => {
  await x.menu(x.item('experiment'), 'Interactive Rebase topic onto experiment');
  await waitFor(`$t('.rebase-editor h3', 'Interactive Rebase') && $all('.rebase-row').length === 1`, 'editor');
  await run(`$click('.modal button', 'Start Rebase')`);
  await h.until(() => sha('topic~1') === sha('experiment'), 'interactive rebase onto experiment');
  check(x.subjects(1) === 'Topic work', 'topic commit kept');

  // From the merge's row: the 2 commits after it, newest (Topic work) dropped.
  await x.rowIs(0, 'Topic work', 'rebased topic in the graph');
  await x.menu(x.row("Merge branch 'feature/login'"), 'Interactive rebase: the 2 commits after this one');
  await waitFor(`$all('.rebase-row').length === 2`, 'editor with 2 commits');
  await run(`$select($all('.rebase-row select')[0], 'drop')`);
  await run(`$click('.modal button', 'Start Rebase')`);
  await h.until(() => sha('topic') === sha('experiment'), 'Topic work dropped');
  gitc(demo, 'switch', '-q', main);
  gitc(demo, 'branch', '-D', 'topic');
});

test('Fast-forward from the branch menu moves the checked-out branch; Undo moves it back', async () => {
  gitc(demo, 'switch', '-qc', 'ff-me', `${main}~1`);
  const before = sha('ff-me');
  await h.refreshNow();
  await waitFor(`$t('.tb-big', 'ff-me')`, 'ff-me checked out');
  await x.menu(x.item(main), `Fast-forward ff-me to ${main}`);
  await toast(`Fast-forwarded ff-me to ${main}`, 'fast-forwarded');
  check(sha('ff-me') === sha(main), 'ff-me not at main');
  await h.undo(`fast-forward to ${main}`);
  await h.until(() => sha('ff-me') === before, 'undo fast-forward');
  gitc(demo, 'reset', '-q', '--hard', main);
});

test('Set Upstream, then Pull fast-forward when possible from the branch menu', async () => {
  await h.refreshNow();
  await x.menu(x.item('ff-me'), 'Set Upstream');
  await h.prompt(['origin/main']);
  await toast('ff-me now tracks origin/main', 'upstream set');
  check(gitc(demo, 'rev-parse', '--abbrev-ref', 'ff-me@{u}') === 'origin/main', 'upstream');
  // Pull asks for an upstream until the app has read the new one.
  await waitFor(`$all('.side-item').some((e) => e.title === 'ff-me → origin/main')`, 'upstream shown');

  // A commit only the remote has.
  const ahead = gitc(demo, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'Upstream work');
  gitc(demo, 'push', '-q', 'origin', `${ahead}:refs/heads/main`);
  await x.menu(x.item('ff-me'), 'Pull, fast-forward when possible');
  await toast('Pull complete', 'pulled');
  check(sha('ff-me') === ahead && sha('origin/main') === ahead, 'pull did not fast-forward');
});

test('Push to a chosen remote from the branch menu', async () => {
  await x.menu(x.item('ff-me'), 'Push ff-me to');
  await x.clickSubmenu('backup');
  await toast('Pushed ff-me to backup/ff-me', 'pushed to backup');
  check(gitc(backup, 'rev-parse', 'refs/heads/ff-me') === sha('ff-me'), 'backup has no ff-me');
  check(gitc(origin, 'branch', '--list', 'ff-me') === '', 'pushed to origin too');
});

test('Copy branch name; Hide and Show in graph; Focus and Stop focusing', async () => {
  await sideMenu('experiment');
  check((await x.copyFromMenu('Copy branch name')) === 'experiment', 'copied branch name');

  await x.menu(x.item('experiment'), 'Hide');
  // Its commit stays: the remotes' experiment branches still show it.
  const dimmed = `${x.item('experiment')}.classList.contains('dimmed')`;
  await waitFor(`${dimmed} && $t('.viewing .show-all', 'Show All')`, 'experiment hidden');
  await x.menu(x.item('experiment'), 'Show in graph');
  await waitFor(`!${dimmed} && !document.querySelector('.viewing .show-all')`, 'experiment shown');

  await x.menu(x.item('feature/login'), 'Focus');
  await waitFor(`!${x.row('Experiment')} && ${x.row('Polish login')} && $t('.viewing', 'Focused')`, 'login focused');
  await x.menu(x.item('feature/login'), 'Stop focusing');
  await waitFor(`${x.row('Experiment')} && !$t('.viewing', 'Focused')`, 'focus stopped');
});
