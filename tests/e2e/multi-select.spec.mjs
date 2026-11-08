// Selecting several files or commits.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, shot } = h;
let demo;
test.beforeAll(() => ({ demo } = h));
let clickRow, stagedRow, multiMenu, rowClick, squashedMsg, commitsMenu, dropError;

test('multi-select files: Ctrl+click two and Stage Selected (only those staged); Shift+click a range and "Unstage 2 files" from the context menu', async () => {
  // multi-select files: Ctrl+click two, stage them; Shift+click a range, unstage it from the context menu
  for (const n of ['m1', 'm2', 'm3']) fs.writeFileSync(path.join(demo, `${n}.txt`), `${n}\n`);
  await run(`$click('.graph-row.wip')`);
  await waitFor(`$t('.file-row', 'm3.txt')`, 'new files listed', 10000);
  await waitFor(
    `$commitOptions() && $t('.commit-options .check', 'Sign commit (GPG)') && !$t('.commit-options .check', 'Sign commit').querySelector('input').checked`,
    'signing settings removed',
    10000,
  );
  clickRow = (name, mods) =>
    run(`$t('.file-row', '${name}').dispatchEvent(new MouseEvent('click', { bubbles: true, ${mods} }))`);
  await clickRow('m1.txt', 'ctrlKey: true');
  await clickRow('m3.txt', 'ctrlKey: true');
  await waitFor(
    `$t('.selection-bar', '2 files selected') && $all('.file-row.picked').length === 2`,
    'two files selected',
  );
  await shot('15-files-selected');
  await run(`$click('.selection-bar button', 'Stage Selected')`);
  await waitFor(`$t('.group-head', 'Staged (2)')`, 'two staged');
  if (gitc(demo, 'diff', '--cached', '--name-only') !== 'm1.txt\nm3.txt')
    throw new Error('wrong files staged: ' + gitc(demo, 'diff', '--cached', '--name-only'));
  stagedRow = (name) =>
    `$all('.file-group').find((g) => g.textContent.includes('Staged')).querySelector('.file-row[title="${name}"]')`;
  await run(`${stagedRow('m1.txt')}.click()`);
  await run(`${stagedRow('m3.txt')}.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))`);
  await waitFor(`$t('.selection-bar', '2 files selected')`, 'range selected');
  await run(`$ctx(${stagedRow('m3.txt')})`);
  multiMenu = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
  if (!multiMenu.includes('Unstage 2 files') || !multiMenu.includes('Stash 2 files'))
    throw new Error('multi menu: ' + multiMenu);
  await run(`$click('.context-menu .menu-item', 'Unstage 2 files')`);
  await waitFor(`$t('.group-head', 'Staged (0)')`, 'unstaged again');
  await key('Escape');
  for (const n of ['m1', 'm2', 'm3']) fs.rmSync(path.join(demo, `${n}.txt`));
});

test('multi-select commits: Shift+click range with combined diff, Ctrl+click toggles, Squash 3 commits (messages kept), "Drop 2 commits" from the context menu, "Move 2 commits up"', async () => {
  // multi-select commits: Shift+click a range, combined diff, squash; Ctrl+click two and drop them
  for (const n of ['A', 'B', 'C']) {
    fs.writeFileSync(path.join(demo, `multi-${n}.txt`), `${n}\n`);
    gitc(demo, 'add', `multi-${n}.txt`);
    gitc(demo, 'commit', '-qm', `Multi ${n}`);
  }
  await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'Multi C'`, 'new commits in graph', 10000);
  rowClick = (subject, mods = '') =>
    run(
      `$all('.graph-scroll .graph-row').find((r) => r.querySelector('.msg-text')?.textContent === '${subject}').dispatchEvent(new MouseEvent('click', { bubbles: true, ${mods} }))`,
    );
  await rowClick('Multi C');
  await rowClick('Multi A', 'shiftKey: true');
  await waitFor(
    `$t('.commit-head', '3 commits selected') && $all('.graph-row.selected').length === 3`,
    'three commits selected',
  );
  await waitFor(
    `$t('.change-counts', '3 files changed') && $all('.multi-commit .file-row').length === 3`,
    'combined diff files',
  );
  await shot('16-commits-selected');
  await run(`$click('.multi-commit .file-row', 'multi-B.txt')`);
  await waitFor(`$t('.diff-table', 'B') && $t('.diff-head .pill', '→')`, 'range diff');
  await key('Escape');
  await waitFor(`$all('.graph-scroll .graph-row').length > 0`, 'graph back');
  await rowClick('Multi B', 'ctrlKey: true');
  await waitFor(`$t('.commit-head', '2 commits selected')`, 'ctrl removes one');
  await rowClick('Multi B', 'ctrlKey: true');
  await waitFor(`$t('.commit-head', '3 commits selected')`, 'ctrl adds it back');
  await run(`$click('.multi-actions button', 'Squash 3 commits')`);
  await waitFor(`$t('.modal h3', 'Squash 3 commits')`, 'squash confirm');
  await run(`$click('.modal button', 'Squash')`);
  await waitFor(`$t('.toast, .sb-note', 'Squashed 3 commits')`, 'squashed', 20000);
  squashedMsg = gitc(demo, 'log', '-1', '--format=%B');
  if (
    !/^Multi A\n\nMulti B\n\nMulti C$/.test(squashedMsg) ||
    gitc(demo, 'log', '-1', '--format=%s', 'HEAD~1') === 'Multi B'
  )
    throw new Error('squash result:\n' + squashedMsg);
  for (const n of ['D', 'E']) {
    fs.writeFileSync(path.join(demo, `multi-${n}.txt`), `${n}\n`);
    gitc(demo, 'add', `multi-${n}.txt`);
    gitc(demo, 'commit', '-qm', `Multi ${n}`);
  }
  await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'Multi E'`, 'D and E in graph', 10000);
  await rowClick('Multi D');
  await rowClick('Multi E', 'ctrlKey: true');
  await waitFor(`$t('.commit-head', '2 commits selected')`, 'two selected');
  await run(
    `$ctx($all('.graph-scroll .graph-row').find((r) => r.querySelector('.msg-text')?.textContent === 'Multi E'))`,
  );
  commitsMenu = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
  for (const want of [
    '2 selected commits',
    'Cherry pick 2 commits',
    'Revert 2 commits',
    'Squash 2 commits',
    'Drop 2 commits',
    'Save commits as a patch',
  ])
    if (!commitsMenu.includes(want)) throw new Error('commits menu: ' + commitsMenu);
  await run(`$click('.context-menu .menu-item', 'Drop 2 commits')`);
  await waitFor(`$t('.modal h3', 'Drop 2 commits') || document.querySelector('.toast.error')`, 'drop confirm');
  dropError = await run(`return document.querySelector('.toast.error')?.textContent`);
  if (dropError) throw new Error('drop refused: ' + dropError);
  await run(`$click('.modal button', 'Drop')`);
  await waitFor(`$t('.toast, .sb-note', 'Dropped 2 commits')`, 'dropped', 20000);
  if (gitc(demo, 'log', '-1', '--format=%s') !== 'Multi A' || fs.existsSync(path.join(demo, 'multi-D.txt')))
    throw new Error('drop failed');
  for (const n of [1, 2, 3]) {
    fs.writeFileSync(path.join(demo, `move-${n}.txt`), `${n}\n`);
    gitc(demo, 'add', `move-${n}.txt`);
    gitc(demo, 'commit', '-qm', `Move ${n}`);
  }
  await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'Move 3'`, 'move commits in graph', 10000);
  await rowClick('Move 1');
  await rowClick('Move 2', 'ctrlKey: true');
  await waitFor(`$t('.multi-actions button', 'Move 2 commits up')`, 'move buttons');
  await run(`$click('.multi-actions button', 'Move 2 commits up')`);
  await waitFor(`$t('.toast, .sb-note', 'Moved 2 commits up')`, 'moved', 20000);
  if (gitc(demo, 'log', '-3', '--format=%s') !== 'Move 2\nMove 1\nMove 3')
    throw new Error('move result: ' + gitc(demo, 'log', '-3', '--format=%s'));
});
