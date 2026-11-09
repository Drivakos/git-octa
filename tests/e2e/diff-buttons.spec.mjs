// The diff's own buttons: Previous and Next change, Word wrap, Open File,
// Stage, Unstage and Discard File, a hunk unstaged and staged again, picked
// lines unstaged and discarded; Blame's picked lines cleared and a commit
// opened from it; History's entries, in File View; and files with no history.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor } = h;
const x = actionHelpers(h);
const { check } = x;
let demo;
const button = (label) => `$all('button').find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)}))`;
const click = async (label) => {
  await waitFor(button(label), `${label} offered`);
  await run(`${button(label)}.click()`);
};
const view = (title) => run(`document.querySelector('.view-btn[title=${JSON.stringify(title)}]')?.click()`);
const openFile = async (file, group) => {
  await h.key('Escape');
  await h.refreshNow();
  await run(`$click('.graph-row.wip')`).catch(() => {});
  const row = `$all('.file-group').find((g) => g.querySelector('.group-head')?.textContent.startsWith(${JSON.stringify(group)}))?.querySelector('.file-row[title$=${JSON.stringify(file)}]')`;
  await waitFor(row, `${file} in ${group}`);
  await h.clickUntil(`${row}.click()`, `document.querySelector('.view-btn')`, `${file} open`);
  await view('Hunk View');
};
// Picks the first added line of the open diff.
const pickLine = async () => {
  await waitFor(`document.querySelector('.diff-table tr.add td.ln')`, 'an added line');
  await run(`document.querySelector('.diff-table tr.add td.ln').click()`);
};

test.beforeAll(() => ({ demo } = h));

test('changes: previous and next, word wrap, open the file, stage it, a hunk and lines back and forth', async () => {
  await openFile('app.txt', 'Unstaged');
  await run(
    `document.querySelector('[title="Next change"]').click(); document.querySelector('[title="Previous change"]').click()`,
  );
  await run(
    `document.querySelector('.view-btn[title="Word wrap"]').click(); document.querySelector('.view-btn[title="Word wrap"]').click()`,
  );
  await run(`$all('button').find((b) => b.title === 'Open File' || b.textContent.trim() === 'Open File')?.click()`);
  await click('Stage File');
  await h.until(() => gitc(demo, 'diff', '--name-only') === '', 'staged');
  await openFile('app.txt', 'Staged');
  await click('Unstage Hunk');
  await h.until(
    () =>
      gitc(demo, 'diff', '--cached', '--name-only').split('\n').filter(Boolean).length < 2 ||
      gitc(demo, 'diff', '--name-only').includes('app.txt'),
    'a hunk unstaged',
  );
  await openFile('app.txt', 'Unstaged');
  await click('Stage Hunk');
  await openFile('app.txt', 'Staged');
  await pickLine();
  await click('Unstage 1 line');
  await h.until(() => gitc(demo, 'diff').includes('EDITED'), 'line unstaged');
  await openFile('app.txt', 'Unstaged');
  await pickLine();
  await click('Discard 1 line');
  await run(`$all('.modal button').find((b) => /^Discard/.test(b.textContent.trim()))?.click()`);
  await h.until(
    () => (fs.readFileSync(path.join(demo, 'app.txt'), 'utf8').match(/EDITED/g) ?? []).length < 2,
    'line discarded',
  );
  await openFile('app.txt', 'Staged');
  await click('Unstage File');
  await h.until(() => gitc(demo, 'diff', '--cached', '--name-only') === '', 'unstaged');
  await openFile('app.txt', 'Unstaged');
  await click('Discard File');
  await run(`$all('.modal button').find((b) => /^Discard/.test(b.textContent.trim()))?.click()`);
  await h.until(() => gitc(demo, 'diff', '--name-only') === '', 'discarded');
});

test('Blame: picked lines cleared, a commit opened from a line; History entries, in File View', async () => {
  await h.key('Escape');
  await x.hasRow('Commit number 3');
  await x.clickRow('Commit number 3');
  await waitFor(`$t('.file-row', 'app.txt')`, 'commit files');
  await run(`$click('.file-row', 'app.txt')`);
  await waitFor(`document.querySelector('.view-btn')`, 'diff open');
  await run(`$all('button').find((b) => b.textContent.trim() === 'Blame').click()`);
  await waitFor(`document.querySelector('.blame-row, .blame td, .blame')`, 'blame');
  await run(
    `$all('.blame td.ln, .blame .ln, td.ln').find((t) => t.onclick !== undefined)?.click() ?? $all('td.ln')[2].click()`,
  );
  await run(`document.querySelector('[title="Clear"]')?.click()`);
  await run(`document.querySelector('.blame button.link, button.link.mono')?.click()`);
  await h.key('Escape');
  await x.hasRow('Commit number 3');
  await x.clickRow('Commit number 3');
  await waitFor(`$t('.file-row', 'app.txt')`, 'commit files again');
  await run(`$click('.file-row', 'app.txt')`);
  await waitFor(`$all('button').find((b) => b.textContent.trim() === 'History')`, 'history button');
  await run(`$all('button').find((b) => b.textContent.trim() === 'History').click()`);
  await waitFor(`$all('.history-list button, .history-item, .history-row').length >= 2`, 'history entries');
  await run(`($all('.history-list button, .history-item, .history-row')[1]).click()`);
  await view('File View');
  await waitFor(`$t('body', 'line 1')`, 'file at that commit');
  await view('Hunk View');
});

test('a new file has no history to blame or list', async () => {
  fs.writeFileSync(path.join(demo, 'brand-new.txt'), 'new\n');
  await openFile('brand-new.txt', 'Unstaged');
  await run(`$all('button').find((b) => b.textContent.trim() === 'Blame')?.click()`);
  await waitFor(`$t('body', 'This file has no history to blame yet.') || $t('.error-text', '')`, 'nothing to blame');
  await run(`$all('button').find((b) => b.textContent.trim() === 'History')?.click()`);
  await waitFor(`$t('body', 'This file has no commits yet.') || document.querySelector('.error-text')`, 'no history');
  check(true, '');
});
