// Tags, and undoing deleted tags and stashes.
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, shot } = h;
const { menuItem, clickMenu, prompt, refreshNow, rowOf } = h;
let demo, main;
test.beforeAll(() => ({ demo, main } = h));
let tagObject, stashSha, stashItem;

test('tags: create (lightweight and annotated) from the commit menu, annotate a lightweight tag, hide / show all tags, check out the commit at a tag', async () => {
  // --- tags ------------------------------------------------------------------------
  await run(`$ctx(${rowOf('Commit number 3')})`);
  await clickMenu('Create tag…');
  await prompt(['v0.3']);
  await waitFor(
    `$t('.toast, .sb-note', 'Created tag v0.3') && $all('.ref-label .ref-name').some((e) => e.textContent === 'v0.3')`,
    'lightweight tag created',
  );
  if (gitc(demo, 'cat-file', '-t', 'refs/tags/v0.3') !== 'commit') throw new Error('v0.3 should be lightweight');
  await run(`$ctx(${rowOf('Commit number 2')})`);
  await clickMenu('Create annotated tag…');
  await prompt(['v0.2', 'Second release']);
  await waitFor(`$t('.toast, .sb-note', 'annotated tag v0.2')`, 'annotated tag created');
  if (gitc(demo, 'tag', '-l', '--format=%(objecttype) %(contents:subject)', 'v0.2') !== 'tag Second release')
    throw new Error('v0.2 should be annotated');
  await run(`$click('.side-head', 'Tags')`);
  await run(`$ctx($all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === 'v0.3'))`);
  await waitFor(
    `${menuItem('Checkout the commit at v0.3')} && ${menuItem('Delete v0.3 locally')} && ${menuItem('Copy tag name')}`,
    'tag menu',
  );
  await clickMenu('Annotate v0.3');
  await prompt(['Annotated later']);
  await waitFor(`$t('.toast, .sb-note', 'v0.3 is now an annotated tag')`, 'tag annotated');
  if (gitc(demo, 'cat-file', '-t', 'refs/tags/v0.3') !== 'tag') throw new Error('v0.3 should now be annotated');
  await run(`$ctx($all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === 'v0.3'))`);
  await clickMenu('Hide all tags');
  await waitFor(
    `!$all('.ref-label .ref-name').some((e) => e.textContent === 'v0.3') && $t('.side-empty', 'Hidden from the graph')`,
    'tags hidden from the graph',
  );
  await run(`$ctx($t('.side-head', 'Tags'))`);
  await clickMenu('Show all tags');
  await waitFor(`$all('.ref-label .ref-name').some((e) => e.textContent === 'v0.3')`, 'tags shown again');
  await run(`$ctx($all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === 'v1.0'))`);
  await clickMenu('Checkout the commit at v1.0');
  await waitFor(`$t('.toast, .sb-note', 'Checked out the commit referenced by v1.0')`, 'tag checked out');
  if (gitc(demo, 'rev-parse', 'HEAD') !== gitc(demo, 'rev-parse', 'v1.0^{commit}'))
    throw new Error('HEAD should be at v1.0');
  gitc(demo, 'checkout', '-q', main);
  await refreshNow();
  await shot('b02-tags');
});

test('Undo brings back a deleted tag (the same annotated tag) and a deleted stash', async () => {
  // --- Undo brings back a deleted tag (annotated, as it was) and a deleted stash -------
  tagObject = gitc(demo, 'rev-parse', 'refs/tags/v0.2');
  await waitFor(`$all('.side-item').some((e) => e.querySelector('.item-name')?.textContent === 'v0.2')`, 'v0.2 listed');
  await run(`$ctx($all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === 'v0.2'))`);
  await clickMenu('Delete v0.2 locally');
  await run(`$click('.modal button.danger')`);
  await waitFor(`$t('.toast, .sb-note', 'Deleted tag v0.2')`, 'tag deleted');
  await h.undo('delete tag v0.2');
  await waitFor(`$t('.toast, .sb-note', 'Undid delete tag v0.2')`, 'tag delete undone');
  if (gitc(demo, 'rev-parse', 'refs/tags/v0.2') !== tagObject)
    throw new Error('v0.2 not restored as the same tag object');
  // A stash made without touching the working copy (it has edits later steps use).
  gitc(demo, 'stash', 'store', '-m', 'On main: Kept for undo', gitc(demo, 'stash', 'create'));
  stashSha = gitc(demo, 'rev-parse', 'stash@{0}');
  await refreshNow();
  stashItem = `$all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === 'Kept for undo')`;
  await waitFor(`$t('.graph-row', 'Kept for undo')`, 'stash in the graph');
  if (!(await run(`return !!${stashItem}`))) await run(`$click('.side-head', 'Stashes')`);
  await waitFor(stashItem, 'stash listed');
  await run(`$ctx(${stashItem})`);
  await clickMenu('Delete stash');
  await run(`$click('.modal button.danger')`);
  await waitFor(`$t('.toast, .sb-note', 'Stash deleted') && !${stashItem}`, 'stash deleted');
  await h.undo('delete stash');
  await waitFor(`$t('.toast, .sb-note', 'Undid delete stash') && ${stashItem}`, 'stash delete undone');
  if (gitc(demo, 'rev-parse', 'stash@{0}') !== stashSha) throw new Error('stash not restored');
  gitc(demo, 'stash', 'drop', '-q');
  await refreshNow();
});
