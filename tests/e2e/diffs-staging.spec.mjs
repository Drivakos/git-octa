// Diffs, Blame and history, staging lines, committing, Undo / Redo, Discard, a stale lock.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, shot } = h;
let demo;
test.beforeAll(() => ({ demo } = h));
let cached, committed, appTxt, lockFile;

test('hunk diff: 2 hunks, Stage Hunk buttons, changed words highlighted, left panel collapsed to icon strip', async () => {
  await h.clickUntil(`$click('.file-row', 'app.txt')`, `$all('.hunk').length === 2`, 'two hunks');
  await waitFor(`document.querySelector('.sidebar.rail') && $all('.word').length >= 2`, 'rail + word highlights');
  await shot('03-diff-hunk');
});

test('split view and inline (whole file) view render', async () => {
  await run(`document.querySelector('.view-btn[title="Split View"]').click()`);
  await waitFor(`document.querySelector('.diff-table.split')`, 'split view');
  await shot('04-diff-split');
  await run(`document.querySelector('.view-btn[title="Inline View"]').click()`);
  await waitFor(`document.querySelector('.hunk.inline') && $all('.hunk.inline tr').length >= 31`, 'inline full file');
});

test('Blame annotates 31 lines (incl. uncommitted) and History lists the 3 commits touching app.txt with diffs', async () => {
  await run(`$click('.mode-seg button', 'Blame')`);
  await waitFor(
    `$all('.blame tr').length === 31 && $t('.blame-gutter', 'Not committed yet') && $t('.blame-gutter', 'Ada Lovelace')`,
    'blame view',
  );
  await shot('04b-blame');
  await run(`$click('.mode-seg button', 'History')`);
  await waitFor(`$all('.history-item').length === 3 && document.querySelector('.history-diff .hunk')`, 'history view');
  await shot('04c-history');
});

test('Line history: pick lines in Blame, Show History lists only the commits that changed them, numbered as in the working copy', async () => {
  {
    // Line history: pick lines in Blame by their numbers, then Show History.
    const lineNo = (n) => `$all('.blame td.ln.pick').find((td) => td.textContent === '${n}')`;
    await run(`$click('.mode-seg button', 'Blame')`);
    await waitFor(`$all('.blame tr').length === 31`, 'blame again');
    await run(`${lineNo(31)}.click()`);
    await waitFor(`$t('[data-test=blame-pick]', 'Line 31')`, 'line 31 picked');
    await run(`$click('[data-test=blame-pick] button', 'Show History of This Line')`);
    await waitFor(
      `$t('[data-test=line-history]', 'Line 31') && $all('.history-item').length === 3 && $t('.history-diff .hunk', 'v3')`,
      'the 3 commits that changed line 31',
    );
    await shot('04d-line-history');
    // Line 3 has an uncommitted edit: lines 2–3 are line 2 at HEAD, which only the first commit wrote.
    await run(`$click('.mode-seg button', 'Blame')`);
    await waitFor(`$all('.blame tr').length === 31`, 'blame again');
    await run(`${lineNo(2)}.click()`);
    await run(`${lineNo(3)}.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))`);
    await waitFor(
      `$t('[data-test=blame-pick]', 'Lines 2–3') && $all('.blame tr.picked').length === 2`,
      'lines 2–3 picked',
    );
    await run(`$click('[data-test=blame-pick] button', 'Show History of These Lines')`);
    await waitFor(
      `$t('[data-test=line-history]', 'Lines 2–3') && $all('.history-item').length === 1 && $t('.history-item', 'Commit number 1')`,
      'only the commit that wrote line 2',
    );
    await run(`$click('[data-test=line-history] button', 'Whole File')`);
    await waitFor(
      `!document.querySelector('[data-test=line-history]') && $all('.history-item').length === 3`,
      'whole file again',
    );
  }
});

test('stage single lines (click, Shift+click range) staged only those lines (verified with git diff --cached)', async () => {
  await run(`$click('.mode-seg button', 'Diff View')`);
  await run(`document.querySelector('.view-btn[title="Hunk View"]').click()`);
  await waitFor(`$all('.hunk-actions button').length >= 2`, 'hunk buttons back');

  // select single lines: just the added line first, then unstage it again
  await run(`$all('.hunk')[0].querySelector('tr.add td.ln').click()`);
  await waitFor(`$t('.hunk-actions button', 'Stage 1 line')`, 'line selected');
  await shot('04d-line-selected');
  await run(`$click('.hunk-actions button', 'Stage 1 line')`);
  await waitFor(`$t('.group-head', 'Staged (1)')`, 'one line staged');
  cached = gitc(demo, 'diff', '--cached');
  if (!/^\+line 3 EDITED$/m.test(cached) || /^-line 3$/m.test(cached)) throw new Error('wrong line staged:\n' + cached);
  // Unstaging from outside changes only the index: the watcher refreshes the
  // status alone, well before the 4 s status poll.
  gitc(demo, 'reset', '-q');
  await waitFor(`$t('.group-head', 'Staged (0)') && $all('.hunk').length === 2`, 'unstaged again', 2500);
  // the del line, then Shift+click the add line: the whole change
  // (Again if a refresh redrew the hunk between the clicks.)
  await h.clickUntil(
    `$all('.hunk')[0]?.querySelector('tr.del td.ln')?.click();
     $all('.hunk')[0]?.querySelector('tr.add td.ln')?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))`,
    `$t('.hunk-actions button', 'Stage 2 lines')`,
    'range selected',
  );
  await run(`$click('.hunk-actions button', 'Stage 2 lines')`);
  await waitFor(`$t('.group-head', 'Staged (1)')`, 'one staged file');
  cached = gitc(demo, 'diff', '--cached');
  if (!cached.includes('line 3 EDITED') || cached.includes('line 27 EDITED'))
    throw new Error('wrong lines staged:\n' + cached);
});

test('commit via the green commit button, summary counter works', async () => {
  await key('Escape');
  await run(`$type('.summary', 'Edit line 3 from Git Octa')`);
  await waitFor(
    `document.querySelector('.summary-count').textContent === String(72 - 'Edit line 3 from Git Octa'.length)`,
    'summary counter',
  );
  await run(`$click('.commit-btn')`);
  await waitFor(`$t('.toast, .sb-note', 'Committed')`, 'commit toast');
  await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'Edit line 3 from Git Octa'`, 'commit in graph');
  committed = gitc(demo, 'rev-parse', 'HEAD');
});

test('Undo commit (changes return to staged) and Redo commit', async () => {
  await h.undo('commit');
  await waitFor(`$t('.toast, .sb-note', 'Undid commit')`, 'undo toast');
  if (gitc(demo, 'rev-parse', 'HEAD') === committed) throw new Error('undo did not move HEAD');
  if (!gitc(demo, 'diff', '--cached').includes('line 3 EDITED')) throw new Error('undo lost staged changes');
  await run(`$tool('Redo').querySelector('button').click()`);
  await waitFor(`$t('.toast, .sb-note', 'Redid commit')`, 'redo toast');
  if (gitc(demo, 'rev-parse', 'HEAD') !== committed) throw new Error('redo did not restore commit');
});

test('Discard a file, then Undo brings the change back', async () => {
  // Discard is undoable: the change comes back
  appTxt = () => fs.readFileSync(path.join(demo, 'app.txt'), 'utf8');
  if (!appTxt().includes('line 27 EDITED')) throw new Error('fixture: app.txt has no unstaged edit');
  await run(`$t('.file-row', 'app.txt').querySelector('button[title="Discard changes"]').click()`);
  await waitFor(`$t('.modal .dialog-msg', 'Discard unstaged changes to app.txt?')`, 'discard dialog');
  await run(`$click('.modal button', 'Discard')`);
  await waitFor(`$t('.toast, .sb-note', 'Discarded app.txt')`, 'discarded toast');
  if (appTxt().includes('line 27 EDITED')) throw new Error('discard left the change');
  await h.undo('discard app.txt');
  await waitFor(`$t('.toast, .sb-note', 'Undid discard app.txt')`, 'undo discard toast');
  if (!appTxt().includes('line 27 EDITED')) throw new Error('undo did not bring the change back');
  await waitFor(`$t('.file-row', 'app.txt')`, 'app.txt unstaged again');
});

test("a stale index.lock shows a plain-words error with Remove lock, which removes it; git's text is under Show details", async () => {
  // A stale lock file: the error says so in plain words and Remove lock fixes it
  lockFile = path.join(demo, '.git', 'index.lock');
  fs.writeFileSync(lockFile, '');
  await waitFor(`!document.querySelector('.toast')`, 'toasts gone before the lock', 15000);
  await run(`$click('.btn-outline', 'Stage All Changes')`);
  await waitFor(
    `$t('.toast.error', 'left its lock file behind') && $t('.toast.error .toast-more', 'Show details')`,
    'lock error explained',
  );
  // Errors show over the graph, clear of the right panel's commit box.
  if (
    !(await run(
      `return document.querySelector('.toasts').getBoundingClientRect().right <= document.querySelector('aside.right').getBoundingClientRect().left`,
    ))
  )
    throw new Error('toasts cover the right panel');
  await run(`$click('.toast.error .toast-more', 'Show details')`);
  await waitFor(`$t('.toast.error .toast-details', 'index.lock')`, "git's own message under Show details");
  await run(`$click('.toast.error .toast-action', 'Remove lock')`);
  await waitFor(`$t('.toast, .sb-note', 'Removed the lock file')`, 'lock removed');
  if (fs.existsSync(lockFile)) throw new Error('index.lock still there');
});
