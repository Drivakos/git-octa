// Resolving conflicts, performed: Take current, Mark all resolved, a file
// modified on one side and deleted on the other (keep, then delete), an
// external merge tool, the merge editor end to end, and continuing or
// skipping a commit in a conflicted rebase.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, clickMenu } = h;
let demo, fixture, main, toolLog;

const read = (f) => fs.readFileSync(path.join(demo, f), 'utf8');
const write = (f, text) => fs.writeFileSync(path.join(demo, f), text);
const exists = (f) => fs.existsSync(path.join(demo, f));
const toast = (text) => waitFor(`$t('.toast, .sb-note', ${JSON.stringify(text)})`, `toast ${text}`);
const unmerged = () => gitc(demo, 'diff', '--name-only', '--diff-filter=U');
const conflictRow = (p) =>
  `$all('.wip-panel .file-group').find((g) => g.querySelector('.group-head')?.textContent.includes('Conflicted Files ('))?.querySelector('.file-row[title=${JSON.stringify(p)}]')`;
const button = async (label) => {
  const b = `$all('.modal .dialog-actions button').find((b) => b.textContent === ${JSON.stringify(label)})`;
  await waitFor(b, `dialog button ${label}`);
  await run(`${b}.click()`);
};
const conflictMenu = async (p, item) => {
  await waitFor(conflictRow(p), `${p} conflicted`);
  await run(`$ctx(${conflictRow(p)})`);
  await clickMenu(item);
};
// A branch off the current one with `edits` committed; then `ours` committed here.
const diverge = (branch, edits, ours) => {
  gitc(demo, 'switch', '-q', '-c', branch);
  edits();
  gitc(demo, 'add', '-A');
  gitc(demo, 'commit', '-qm', `${branch} side`);
  gitc(demo, 'switch', '-q', '-');
  ours();
  gitc(demo, 'add', '-A');
  gitc(demo, 'commit', '-qm', `${branch} ours`);
};
const fails = (...args) => {
  try {
    gitc(demo, ...args);
  } catch {
    return;
  }
  throw new Error(`git ${args.join(' ')} should have stopped on a conflict`);
};
// Merges `branch` from the command line and waits for the app to show the conflict.
const mergeConflict = async (branch, files) => {
  fails('merge', '--no-edit', branch);
  await h.refreshNow();
  await run(`$click('.graph-row.wip')`).catch(() => {});
  await waitFor(`$t('.group-head', 'Conflicted Files (${files.length})')`, `${branch} conflicts shown`);
};
const commitMerge = async () => {
  gitc(demo, 'commit', '-q', '--no-edit');
  await h.refreshNow();
  await waitFor(`!document.querySelector('.op-line') && !document.querySelector('.conflict-banner')`, 'merge done');
};

test.beforeAll(async () => {
  ({ demo, fixture, main } = h);
  gitc(demo, 'checkout', '--', 'app.txt');
  fs.rmSync(path.join(demo, 'notes.txt'));
  // A stand-in external merge tool: it notes the file and writes a resolution.
  toolLog = path.join(fixture, 'merge-tool.log');
  const tool = path.join(fixture, 'merge-tool.sh');
  fs.writeFileSync(tool, `#!/bin/sh\necho "$1" >> '${toolLog}'\nprintf 'resolved by the merge tool\\n' > "$1"\n`);
  gitc(demo, 'config', 'merge.tool', 'standin');
  gitc(demo, 'config', 'mergetool.standin.cmd', `sh '${tool.replace(/\\/g, '/')}' "$MERGED"`);
  gitc(demo, 'config', 'mergetool.standin.trustExitCode', 'true');
  await h.refreshNow();
});

test('Take current from the file menu keeps our version and resolves the file', async () => {
  diverge(
    't-ours',
    () => write('README.md', 'theirs readme\n'),
    () => write('README.md', 'ours readme\n'),
  );
  await mergeConflict('t-ours', ['README.md']);
  await conflictMenu('README.md', `Take current (`);
  await toast('Kept the current version of README.md');
  if (read('README.md') !== 'ours readme\n') throw new Error('README.md: ' + read('README.md'));
  if (unmerged()) throw new Error('still unmerged: ' + unmerged());
  await commitMerge();
});

test('Mark all resolved stages every conflicted file', async () => {
  diverge(
    't-all',
    () => (write('README.md', 'all theirs\n'), write('login.txt', 'login theirs\n')),
    () => (write('README.md', 'all ours\n'), write('login.txt', 'login ours\n')),
  );
  await mergeConflict('t-all', ['README.md', 'login.txt']);
  write('README.md', 'all merged\n');
  write('login.txt', 'login merged\n');
  await run(`$click('.btn-outline', 'Mark all resolved')`);
  await toast('Marked all conflicts resolved');
  if (unmerged()) throw new Error('still unmerged: ' + unmerged());
  if (gitc(demo, 'show', ':README.md') !== 'all merged' || gitc(demo, 'show', ':login.txt') !== 'login merged')
    throw new Error('resolved files not staged');
  await commitMerge();
});

test('modified here, deleted there: Keep the Modified File, then (merging again) Delete The File', async () => {
  diverge(
    't-del',
    () => fs.rmSync(path.join(demo, 'login.txt')),
    () => write('login.txt', 'login kept here\n'),
  );
  await mergeConflict('t-del', ['login.txt']);
  await conflictMenu('login.txt', 'Keep modified version or delete…');
  await waitFor(`$t('.modal .dialog-msg', 'login.txt has been modified on')`, 'modify/delete dialog');
  await button('Keep the Modified File');
  await toast('Kept login.txt');
  if (read('login.txt') !== 'login kept here\n' || !gitc(demo, 'ls-files', 'login.txt') || unmerged())
    throw new Error('login.txt not kept');
  gitc(demo, 'merge', '--abort');

  await mergeConflict('t-del', ['login.txt']);
  await conflictMenu('login.txt', 'Keep modified version or delete…');
  await button('Delete The File');
  await toast('Deleted login.txt');
  if (exists('login.txt') || gitc(demo, 'ls-files', 'login.txt') || unmerged())
    throw new Error('login.txt not deleted');
  await commitMerge();
});

test('Open in external merge tool runs the configured tool and resolves the file', async () => {
  diverge(
    't-tool',
    () => write('README.md', 'tool theirs\n'),
    () => write('README.md', 'tool ours\n'),
  );
  await mergeConflict('t-tool', ['README.md']);
  await conflictMenu('README.md', 'Open in external merge tool');
  await toast('Merge tool finished for README.md');
  if (!fs.readFileSync(toolLog, 'utf8').includes('README.md')) throw new Error('the merge tool did not run');
  if (read('README.md') !== 'resolved by the merge tool\n') throw new Error('README.md: ' + read('README.md'));
  if (unmerged()) throw new Error('still unmerged: ' + unmerged());
  fs.rmSync(path.join(demo, 'README.md.orig'), { force: true });
  await commitMerge();
});

test('merge editor: next / previous conflict, Take all for one side, Take all A / B, edit the output, Save', async () => {
  const lines = (a, b) =>
    read('app.txt')
      .replace(/^line 3$/m, a)
      .replace(/^line 27$/m, b);
  const base = read('app.txt');
  diverge(
    't-editor',
    () => write('app.txt', lines('line 3 B', 'line 27 B')),
    () => write('app.txt', base.replace(/^line 3$/m, 'line 3 A').replace(/^line 27$/m, 'line 27 A')),
  );
  await mergeConflict('t-editor', ['app.txt']);
  await conflictMenu('app.txt', 'Open in merge editor');
  await waitFor(`$t('.merge-title', 'app.txt') && $t('.merge-nav', '0 of 2 conflicts resolved')`, 'merge editor');
  const chunk = (side, n) => `$all('.merge-side')[${side}].querySelectorAll('.merge-chunk')[${n}]`;
  const output = `document.querySelector('.merge-output').value`;

  await run(`document.querySelector('.merge-nav [title="Next conflict"]').click()`);
  await waitFor(`${chunk(0, 1)}.classList.contains('current') && ${chunk(1, 1)}.classList.contains('current')`, 'next');
  await run(`document.querySelector('.merge-nav [title="Previous conflict"]').click()`);
  await waitFor(`${chunk(0, 0)}.classList.contains('current')`, 'previous');
  await run(`document.querySelector('.merge-nav [title="Previous conflict"]').click()`);
  await waitFor(`${chunk(0, 1)}.classList.contains('current')`, 'previous wraps to the last conflict');

  await run(`${chunk(0, 0)}.querySelector('input[type=checkbox]').click()`);
  await waitFor(
    `$t('.merge-nav', '1 of 2 conflicts resolved') && ${output}.includes('line 3 A\\n') && !${output}.includes('line 3 B')`,
    'first conflict taken from A',
  );
  await run(`$click('.merge-editor .dialog-actions button', 'Take all B')`);
  await waitFor(
    `$t('.merge-nav', '2 of 2 conflicts resolved') && ${output}.includes('line 3 B\\n') && ${output}.includes('line 27 B\\n') && !${output}.includes(' A\\n')`,
    'everything from B',
  );
  await run(`$click('.merge-editor .dialog-actions button', 'Take all A')`);
  await waitFor(
    `${output}.includes('line 3 A\\n') && ${output}.includes('line 27 A\\n') && !${output}.includes(' B\\n')`,
    'everything from A',
  );
  await run(`$type('.merge-output', ${output}.replace('line 27 A', 'line 27 by hand'))`);
  await waitFor(`$t('.merge-output-head', 'Edited by hand')`, 'output edited');
  await run(`$click('.merge-editor .dialog-actions button', 'Save and mark resolved')`);
  await toast('Marked app.txt as resolved');
  const saved = read('app.txt');
  if (!saved.includes('line 3 A\n') || !saved.includes('line 27 by hand\n') || /^(<{7}|>{7}|={7})/m.test(saved))
    throw new Error('saved app.txt:\n' + saved);
  if (unmerged()) throw new Error('still unmerged: ' + unmerged());
  await commitMerge();
});

test('conflicted rebase: resolve, then Continue Rebase replays the rest', async () => {
  gitc(demo, 'switch', '-q', '-c', 'rb');
  write('README.md', 'rb readme\n');
  gitc(demo, 'commit', '-qam', 'Rebase one');
  write('rb.txt', 'rb\n');
  gitc(demo, 'add', 'rb.txt');
  gitc(demo, 'commit', '-qm', 'Rebase two');
  gitc(demo, 'switch', '-q', main);
  write('README.md', 'main readme before the rebase\n');
  gitc(demo, 'commit', '-qam', 'Main before rebase');
  gitc(demo, 'switch', '-q', 'rb');
  fails('rebase', main);
  await h.refreshNow();
  await run(`$click('.graph-row.wip')`).catch(() => {});
  await waitFor(`$t('.group-head', 'Conflicted Files (1)')`, 'rebase conflict shown');
  write('README.md', 'resolved readme\n');
  await run(`$click('.btn-outline', 'Mark all resolved')`);
  await toast('Marked README.md resolved');
  await waitFor(`$t('.commit-btn', 'Continue Rebase')`, 'Continue Rebase');
  await run(`$click('.commit-btn', 'Continue Rebase')`);
  await toast('Rebase complete');
  if (gitc(demo, 'log', '--format=%s', `${main}..rb`) !== 'Rebase two\nRebase one') throw new Error('rebased commits');
  if (gitc(demo, 'merge-base', main, 'rb') !== gitc(demo, 'rev-parse', main)) throw new Error('rb not on main');
  if (read('README.md') !== 'resolved readme\n') throw new Error('resolution lost');
  if (fs.existsSync(path.join(demo, '.git', 'rebase-merge'))) throw new Error('rebase still in progress');
});

test('conflicted rebase: Skip Commit leaves the conflicting commit out', async () => {
  gitc(demo, 'switch', '-q', main);
  gitc(demo, 'switch', '-q', '-c', 'rs');
  write('README.md', 'rs readme\n');
  gitc(demo, 'commit', '-qam', 'Skip me');
  write('rs.txt', 'rs\n');
  gitc(demo, 'add', 'rs.txt');
  gitc(demo, 'commit', '-qm', 'Keep me');
  gitc(demo, 'switch', '-q', main);
  write('README.md', 'main readme before the skip\n');
  gitc(demo, 'commit', '-qam', 'Main before skip');
  gitc(demo, 'switch', '-q', 'rs');
  fails('rebase', main);
  await h.refreshNow();
  await waitFor(`$t('.group-head', 'Conflicted Files (1)')`, 'rebase conflict shown');
  await run(`$click('.abort-btn', 'Skip Commit')`);
  await waitFor(`$t('.modal .dialog-msg', 'Leave the commit being replayed out')`, 'skip dialog');
  await button('Skip Commit');
  await toast('Skipped commit');
  await h.until(() => !fs.existsSync(path.join(demo, '.git', 'rebase-merge')), 'rebase finished');
  if (gitc(demo, 'log', '--format=%s', `${main}..rs`) !== 'Keep me') throw new Error('Skip me was not skipped');
  if (read('README.md') !== 'main readme before the skip\n') throw new Error('README.md: ' + read('README.md'));
  gitc(demo, 'switch', '-q', main);
});

test('a binary file in conflict: take a side', async () => {
  diverge(
    't-binary',
    () => fs.writeFileSync(path.join(demo, 'pic.bin'), Buffer.from([0, 1, 2, 3])),
    () => fs.writeFileSync(path.join(demo, 'pic.bin'), Buffer.from([0, 9, 9, 9])),
  );
  await mergeConflict('t-binary', ['pic.bin']);
  await conflictMenu('pic.bin', 'Open in merge editor');
  await waitFor(
    `$t('.modal h3', 'Resolve conflict') && $t('.modal', 'a binary file')`,
    'binary conflict asks for a side',
  );
  await run(`$all('.modal .dialog-actions button').find((b) => b.textContent.startsWith('Take current')).click()`);
  await h.until(() => !unmerged(), 'resolved');
  if (fs.readFileSync(path.join(demo, 'pic.bin'))[1] !== 9) throw new Error('ours not kept');
  await commitMerge();
});

test("merge editor: parts that can't be read, conflicts left when saving, the merge tool from the editor", async () => {
  const base = read('app.txt');
  diverge(
    't-left',
    () => write('app.txt', base.replace(/^line 5$/m, 'line 5 B')),
    () => write('app.txt', base.replace(/^line 5$/m, 'line 5 A')),
  );
  await mergeConflict('t-left', ['app.txt']);
  await h.failGit('conflictParts', 'fatal: the conflict could not be read');
  await conflictMenu('app.txt', 'Open in merge editor');
  await toast('fatal: the conflict could not be read');

  await conflictMenu('app.txt', 'Open in merge editor');
  await waitFor(`document.querySelector('.merge-output')`, 'merge editor');
  // Saving with conflicts left asks first: keep editing, then save the markers.
  const ctrlS = `document.querySelector('.merge-output').dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`;
  await run(
    `const o = document.querySelector('.merge-output'); o.scrollTop = 40; o.dispatchEvent(new Event('scroll'))`,
  );
  await run(ctrlS);
  await waitFor(`$t('.modal .warn-text', 'Some conflicts are still unresolved')`, 'asked about the markers');
  await run(`$click('.modal button', 'Keep editing')`);
  await run(ctrlS);
  await run(`$click('.modal button', 'Save with conflict markers')`);
  await h.until(() => read('app.txt').includes('<<<<<<<'), 'saved with markers');
  // The merge tool, from the editor.
  await conflictMenu('app.txt', 'Open in merge editor');
  await waitFor(`$t('.modal button', 'Open in merge tool')`, 'merge tool button');
  await run(`$click('.modal button', 'Open in merge tool')`);
  await h.until(() => !unmerged(), 'the merge tool resolved it');
  await commitMerge();
});
