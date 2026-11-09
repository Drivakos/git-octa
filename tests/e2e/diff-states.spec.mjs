// The diff view's less common states: a diff too large to draw at once (in
// Hunk and Inline View), a file too large to show in File View, a binary
// file that isn't an image, an image too large to preview, a mode change, an
// LFS pointer, a change that is only whitespace, a range of commits, and the
// skeleton in Split View.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor } = h;
let demo;
const view = (title) => run(`document.querySelector('.view-btn[title=${JSON.stringify(title)}]').click()`);
// Opens `file` from the working copy's changes.
const open = async (file) => {
  await h.refreshNow();
  await run(`$click('.graph-row.wip')`).catch(() => {});
  await waitFor(`$t('.file-row', ${JSON.stringify(file)})`, `${file} listed`);
  await h.clickUntil(
    `$click('.file-row', ${JSON.stringify(file)})`,
    `document.querySelector('.view-btn')`,
    `${file} open`,
  );
};
const commit = (files, message) => {
  gitc(demo, 'add', ...files);
  gitc(demo, 'commit', '-qm', message);
};

test.beforeAll(() => ({ demo } = h));

test('a diff too large to draw at once: shown on request, or only the changes in Inline View', async () => {
  const big = path.join(demo, 'big.txt');
  fs.writeFileSync(big, Array.from({ length: 22000 }, (_, i) => `line ${i} ${'x'.repeat(30)}\n`).join(''));
  commit(['big.txt'], 'Add big.txt');
  fs.writeFileSync(big, fs.readFileSync(big, 'utf8').replace(/x{30}/g, 'y'.repeat(30)));
  await open('big.txt');
  // Inline View would draw the whole file: it offers the changes alone.
  await view('Inline View');
  await waitFor(`$t('body', 'This file is large')`, 'large inline notice');
  await run(`$all('button').find((b) => b.textContent.includes('Show Changes Only')).click()`);
  await waitFor(`document.querySelector('.view-btn[title="Hunk View"].on')`, 'in Hunk View');
  await waitFor(`$t('.notice, body', 'This diff is large')`, 'large diff notice');
  await run(`$all('button').find((b) => b.textContent.includes('Show Diff Anyway')).click()`);
  await waitFor(`$t('.diff-table', 'line 0 xxxx')`, 'diff drawn', 60000);
  gitc(demo, 'checkout', '--', 'big.txt');
});

test('File View of a file too large to show offers to open it', async () => {
  const huge = path.join(demo, 'huge.txt');
  fs.writeFileSync(huge, 'a\n');
  commit(['huge.txt'], 'Add huge.txt');
  fs.writeFileSync(huge, 'b\n'.repeat(1_200_000));
  await open('huge.txt');
  await view('File View');
  await waitFor(`$t('body', 'This file is too large to show')`, 'too large notice');
  await run(`$all('button').find((b) => b.textContent.includes('Open File')).click()`);
  await h.until(async () => (await h.opened()).some((u) => u.endsWith('huge.txt')), 'opened in the editor');
  gitc(demo, 'checkout', '--', 'huge.txt');
});

test('binary files: sizes for one that is not an image, and an image too large to preview', async () => {
  fs.writeFileSync(path.join(demo, 'data.bin'), Buffer.from([0, 1, 2, 3, 0, 5]));
  commit(['data.bin'], 'Add data.bin');
  fs.writeFileSync(path.join(demo, 'data.bin'), Buffer.from([0, 9, 9, 9, 9, 9, 9, 0]));
  await open('data.bin');
  await view('Hunk View');
  await waitFor(`$t('.binary-note', 'Binary file.') && $t('.binary-note', '→')`, 'binary sizes');
  // A PNG over the preview limit.
  const png = Buffer.alloc(26 * 1024 * 1024);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  fs.writeFileSync(path.join(demo, 'large.png'), png);
  commit(['large.png'], 'Add large.png');
  png[100] = 1;
  fs.writeFileSync(path.join(demo, 'large.png'), png);
  await open('large.png');
  await view('Hunk View');
  await waitFor(`$t('.image-frame', 'Too large to preview')`, 'image too large');
  gitc(demo, 'checkout', '--', 'large.png');
  gitc(demo, 'checkout', '--', 'data.bin');
});

test('a mode change, an LFS pointer and a whitespace-only change', async () => {
  fs.writeFileSync(path.join(demo, 'run.sh'), 'echo hi\n');
  commit(['run.sh'], 'Add run.sh');
  fs.chmodSync(path.join(demo, 'run.sh'), 0o755);
  await open('run.sh');
  await waitFor(`$t('[data-test=mode-change]', 'File Mode Changes from')`, 'mode change');
  gitc(demo, 'checkout', '--', 'run.sh');

  const pointer = (oid) => `version https://git-lfs.github.com/spec/v1\noid sha256:${oid.repeat(64)}\nsize 12\n`;
  fs.writeFileSync(path.join(demo, 'asset.bin'), pointer('a'));
  commit(['asset.bin'], 'Add asset pointer');
  fs.writeFileSync(path.join(demo, 'asset.bin'), pointer('b'));
  await open('asset.bin');
  await waitFor(`$t('body', 'This file is stored in Git LFS')`, 'LFS note');
  gitc(demo, 'checkout', '--', 'asset.bin');

  fs.writeFileSync(path.join(demo, 'ws.txt'), 'one\ntwo\n');
  commit(['ws.txt'], 'Add ws.txt');
  fs.writeFileSync(path.join(demo, 'ws.txt'), 'one  \ntwo\n');
  await open('ws.txt');
  await run(`document.querySelector('.view-btn[title="Ignore Whitespace at Line Ends"]').click()`);
  await waitFor(`$t('body', 'Only whitespace changed in this file.')`, 'whitespace only');
  await run(`document.querySelector('.view-btn[title="Ignore Whitespace at Line Ends"]').click()`);
  gitc(demo, 'checkout', '--', 'ws.txt');
});

test('several commits selected show one file across the range, also in Split View', async () => {
  // Back to the graph from the last diff.
  await h.key('Escape');
  await h.refreshNow();
  const row = (s) =>
    `$all('.graph-scroll .graph-row').find((r) => r.querySelector('.msg-text')?.firstChild?.textContent === ${JSON.stringify(s)})`;
  await waitFor(`${row('Add ws.txt')} && ${row('Add run.sh')}`, 'rows');
  await run(`${row('Add ws.txt')}.dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  await run(`${row('Add run.sh')}.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`);
  await waitFor(`$t('.file-row', 'ws.txt')`, 'files of the range');
  await run(`$click('.file-row', 'ws.txt')`);
  await waitFor(`document.querySelector('.view-btn[title="Split View"]')`, 'diff open');
  await view('Split View');
  await waitFor(`$t('.diff-table.split', 'two')`, 'split view of the range');
  await view('Hunk View');
});
