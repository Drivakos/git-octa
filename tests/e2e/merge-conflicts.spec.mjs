// A conflicted merge resolved in the app, and undoing it.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, never, waitFor, shot } = h;
let demo, main;
test.beforeAll(() => ({ demo, main } = h));
let dirtyBeforeMerge, mergeCommit, preMerge;

test('merge conflict: orange WIP banner (no duplicate error toast), files set aside, "Merge conflicts detected", "Merging clash into …", Take incoming, merge commit', async () => {
  // a real merge conflict, resolved in the app
  gitc(demo, 'switch', '-q', '-c', 'clash');
  fs.writeFileSync(path.join(demo, 'README.md'), 'clash version\n');
  gitc(demo, 'commit', '-q', '-m', 'Clash README', '--', 'README.md');
  gitc(demo, 'switch', '-q', `${main}`);
  fs.writeFileSync(path.join(demo, 'README.md'), 'main version\n');
  gitc(
    demo,
    'commit',
    '-q',
    '-m',
    'Main README',
    '-m',
    'Co-authored-by: Ann Lee <ann@example.com>',
    '--author',
    'Rae Author <rae@example.com>',
    '--',
    'README.md',
  );
  await run(`$click('.tb-right .icon-btn, .icon-btn[title="Refresh"]')`).catch(() => {});
  await waitFor(`$t('.ref-label', 'clash')`, 'clash branch visible', 15000);
  await run(`$ctx($t('.ref-label', 'clash'))`);
  dirtyBeforeMerge = gitc(demo, 'diff', '--name-only', 'HEAD').split('\n').filter(Boolean).length;
  if (!dirtyBeforeMerge) throw new Error('fixture: expected uncommitted changes before the merge');
  await run(`$click('.context-menu .menu-item', 'Merge clash into ${main}')`);
  await waitFor(
    `document.querySelector('.conflict-banner')?.textContent.includes('merge clash into ${main}')`,
    'conflict banner',
    15000,
  );
  await run(`$click('.graph-row.wip')`);
  await waitFor(
    `$t('.wip-title', 'Merge conflicts detected') && document.querySelector('.op-line').textContent.replace(/\\s+/g, ' ').includes('Merging clash into ${main}') && $t('.btn-outline', 'Mark all resolved')`,
    'conflict panel',
  );
  // --autostash set the uncommitted changes aside; the header says so.
  await waitFor(
    `document.querySelector('[data-test=set-aside]')?.textContent.startsWith('${dirtyBeforeMerge} file')`,
    'set-aside note',
  );
  // The banner and panel tell the user; no error toast repeats it.
  await never(`document.querySelector('.toast.error')`, 'the conflict also shown as an error toast', 1500);
  await shot('07d-conflict');
  // three-way merge tool: take a line from each side, the output follows
  await h.clickUntil(
    `$click('.file-row', 'README.md')`,
    `$t('.merge-side-head.a', '${main}') && $t('.merge-side-head.b', 'clash') && $t('.merge-title', 'README.md')`,
    'merge editor',
  );
  // Before anything is taken the output still has conflict markers: counted,
  // and their line numbers stand out.
  await waitFor(
    `$t('[data-test=marker-count]', 'conflict marker line') && $all('.merge-gutter .marker').length >= 3`,
    'markers highlighted in the output',
  );
  await run(`$click('.merge-side:nth-child(1) .merge-line.pick', 'main version')`);
  await run(`$click('.merge-side:nth-child(2) .merge-line.pick', 'clash version')`);
  await waitFor(
    `document.querySelector('.merge-output').value === 'main version\\nclash version\\n' && $t('.merge-nav', '1 of 1 conflict resolved')`,
    'merge output built from taken lines',
  );
  if (await run(`return !!document.querySelector('[data-test=marker-count]')`))
    throw new Error('markers still counted');
  await shot('07e-merge-editor');
  await run(`$click('.modal button', 'Cancel')`);
  await run(`$ctx($t('.file-row', 'README.md'))`);
  await run(`$click('.context-menu .menu-item', 'Take incoming (clash)')`);
  await waitFor(`!document.querySelector('.conflict-banner') && $t('.group-head', 'Staged (1)')`, 'resolved');
  // Mark conflicted undoes Mark resolved
  await run(`$click('.file-action', 'Mark conflicted')`);
  await waitFor(`$t('.group-head', 'Conflicted Files (1)')`, 'conflicted again');
  await run(`$ctx($t('.file-row', 'README.md'))`);
  await run(`$click('.context-menu .menu-item', 'Take incoming (clash)')`);
  await waitFor(`!document.querySelector('.conflict-banner') && $t('.group-head', 'Staged (1)')`, 'resolved again');
  if (fs.readFileSync(path.join(demo, 'README.md'), 'utf8') !== 'clash version\n')
    throw new Error('take incoming wrong content');
  await waitFor(
    `document.querySelector('.summary').value.startsWith("Merge branch 'clash'")`,
    'merge message prefilled',
  );
  await run(`$click('.commit-btn')`);
  await waitFor(`$t('.toast, .sb-note', 'Committed') && !document.querySelector('.op-line')`, 'merge committed');
  if (gitc(demo, 'log', '-1', '--format=%P').split(' ').length !== 2) throw new Error('not a merge commit');
});

test('Undo after finishing a conflicted merge undoes the merge; Redo restores the merge commit', async () => {
  // Undo of the commit that finished the merge undoes the whole merge (not a
  // half-done one that would lose its second parent); Redo brings it back.
  mergeCommit = gitc(demo, 'rev-parse', 'HEAD');
  preMerge = gitc(demo, 'rev-parse', 'HEAD^1');
  await waitFor(`$tool('Undo').querySelector('.tool-btn').title.startsWith('Undo merge clash')`, 'undo merge offered');
  await run(`$tool('Undo').querySelector('.tool-btn').click()`);
  await waitFor(`$t('.toast, .sb-note', 'Undid merge clash')`, 'merge undone');
  if (gitc(demo, 'rev-parse', 'HEAD') !== preMerge) throw new Error('undo merge: HEAD not back before the merge');
  if (fs.existsSync(path.join(demo, '.git', 'MERGE_HEAD'))) throw new Error('undo merge left a merge in progress');
  if (fs.readFileSync(path.join(demo, 'README.md'), 'utf8') !== 'main version\n')
    throw new Error('undo merge kept its changes');
  await run(`$tool('Redo').querySelector('.tool-btn').click()`);
  await waitFor(`$t('.toast, .sb-note', 'Redid merge clash')`, 'merge redone');
  if (gitc(demo, 'rev-parse', 'HEAD') !== mergeCommit) throw new Error('redo merge did not restore the merge commit');
});
