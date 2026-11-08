// The tag and remote menus' actions, performed and checked against the
// repositories: create a tag at HEAD, copy its name, push it to one remote
// and to all, delete it from remotes, Undo and Redo a deleted tag; fetch one
// remote, copy its URL, delete a remote branch, remove a remote; and fetch
// the full history of a shallow clone.
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor, clickMenu } = h;
const x = actionHelpers(h);
const { check, toast, sha } = x;
let demo, origin, backup;
const hasTag = (repo, tag) => gitc(repo, 'tag', '--list', tag) === tag;
const sideMenu = async (name) => {
  await waitFor(x.named(name), `${name} in the left panel`);
  await run(`$ctx(${x.named(name)})`);
};
const confirm = (title, button) =>
  waitFor(`$t('.modal h3', ${JSON.stringify(title)})`, `${title} dialog`).then(() =>
    run(`$click('.modal button', ${JSON.stringify(button)})`),
  );

// A clean working copy, two remotes in local folders, and the Tags section open.
test.beforeAll(async () => {
  ({ demo } = h);
  x.cleanWorkingCopy();
  origin = x.addRemote('origin');
  backup = x.addRemote('backup');
  await x.recordClipboard();
  await h.refreshNow();
  await waitFor(`${x.named('origin')} && ${x.named('backup')}`, 'remotes listed');
  await run(`$click('.side-head', 'Tags')`);
  await waitFor(x.named('v1.0'), 'tags listed');
});

test('Create tag at HEAD from the Tags heading, then Copy tag name', async () => {
  await x.menu(`$t('.side-head', 'Tags')`, 'Create tag at HEAD');
  await h.prompt(['rel-1']);
  await toast('Created tag rel-1', 'tag created');
  check(sha('rel-1') === sha('HEAD'), 'rel-1 not at HEAD');
  await sideMenu('rel-1');
  check((await x.copyFromMenu('Copy tag name')) === 'rel-1', 'copied tag name');
});

test('Push a tag to one remote, then to All remotes', async () => {
  await x.menu(x.named('rel-1'), 'Push tag to remote');
  await x.clickSubmenu('origin');
  await toast('Pushed rel-1 to origin', 'pushed to origin');
  check(hasTag(origin, 'rel-1') && !hasTag(backup, 'rel-1'), 'pushed to origin only');
  await x.menu(x.named('rel-1'), 'Push tag to remote');
  await x.clickSubmenu('All remotes');
  await toast('Pushed rel-1 to 2 remotes', 'pushed to all');
  check(hasTag(origin, 'rel-1') && hasTag(backup, 'rel-1'), 'not on both remotes');
});

test('Delete a tag from one remote, then from all remotes', async () => {
  await x.menu(x.named('rel-1'), 'Delete tag from remote');
  await x.clickSubmenu('Delete rel-1 from origin');
  await confirm('Delete tag from remote', 'Delete');
  await toast('Deleted rel-1 from origin', 'deleted from origin');
  check(!hasTag(origin, 'rel-1') && hasTag(backup, 'rel-1') && hasTag(demo, 'rel-1'), 'deleted from origin only');
  await x.menu(x.named('rel-1'), 'Delete tag from remote');
  await x.clickSubmenu('Delete rel-1 from all remotes');
  await confirm('Delete tag from remote', 'Delete');
  await toast('Deleted rel-1 from all remotes', 'deleted from all');
  check(!hasTag(backup, 'rel-1') && hasTag(demo, 'rel-1'), 'deleted from all remotes');
});

test('Delete a tag locally; Undo brings it back, Redo deletes it again', async () => {
  const at = sha('rel-1');
  await x.menu(x.named('rel-1'), 'Delete rel-1 locally');
  await confirm('Delete tag', 'Delete');
  await toast('Deleted tag rel-1', 'tag deleted');
  check(!hasTag(demo, 'rel-1'), 'rel-1 still there');
  await h.undo('delete tag rel-1');
  await h.until(() => hasTag(demo, 'rel-1'), 'undo delete tag');
  check(sha('rel-1') === at, 'rel-1 restored elsewhere');
  await x.redo('delete tag rel-1');
  await h.until(() => !hasTag(demo, 'rel-1'), 'redo delete tag');
});

test('Fetch one remote from its menu', async () => {
  // A branch only the backup remote has.
  const fresh = gitc(demo, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'Only on backup');
  gitc(demo, 'push', '-q', 'backup', `${fresh}:refs/heads/fresh`);
  await x.menu(x.named('backup'), 'Fetch backup');
  await toast('Fetched backup', 'backup fetched');
  check(sha('backup/fresh') === fresh, 'backup/fresh not fetched');
  await waitFor(x.item('backup/fresh'), 'fetched branch listed');
});

test('Copy remote url', async () => {
  await sideMenu('backup');
  check((await x.copyFromMenu('Copy remote url')) === backup, 'copied remote url');
});

test('Delete a remote branch from its menu', async () => {
  await x.menu(x.item('backup/fresh'), 'Delete backup/fresh');
  await confirm('Delete remote branch', 'Delete');
  await toast('Deleted backup/fresh', 'remote branch deleted');
  check(gitc(backup, 'branch', '--list', 'fresh') === '', 'backup still has fresh');
  await waitFor(`!${x.item('backup/fresh')}`, 'remote branch gone from the left panel');
});

test('Remove a remote', async () => {
  await x.menu(x.named('backup'), 'Remove backup');
  await confirm('Remove remote', 'Remove');
  await toast('Removed backup', 'remote removed');
  check(gitc(demo, 'remote') === 'origin', 'remotes: ' + gitc(demo, 'remote'));
  await waitFor(`!${x.named('backup')}`, 'backup gone from the left panel');
});

test('Fetch full history (unshallow) in a shallow clone', async () => {
  const shallow = path.join(h.fixture, 'shallow');
  gitc(h.fixture, 'clone', '-q', '--depth', '1', `file://${demo}`, shallow);
  check(gitc(shallow, 'rev-parse', '--is-shallow-repository') === 'true', 'clone is not shallow');
  h.launch(shallow);
  await waitFor(`$t('.tab.active', 'shallow')`, 'shallow clone open');
  await h.clickUntil(
    `document.querySelector('.tool-caret').click()`,
    h.menuItem('Fetch full history (unshallow)'),
    'unshallow offered',
  );
  await clickMenu('Fetch full history (unshallow)');
  await toast('Fetched the full history', 'unshallowed', 30000);
  check(gitc(shallow, 'rev-parse', '--is-shallow-repository') === 'false', 'still shallow');
  check(gitc(shallow, 'rev-list', '--count', 'HEAD') === gitc(demo, 'rev-list', '--count', 'HEAD'), 'history');
});
