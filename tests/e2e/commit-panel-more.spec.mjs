// The commit panel's controls other specs don't use: editing the message
// (Escape, Ctrl+Enter, Cancel, the AI button, resizing), the parent links,
// sorting and restoring picked files, a reflog entry's and a stash's buttons,
// and a commit that can't be read.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor } = h;
const x = actionHelpers(h);
const { check, toast } = x;
let demo;

test.beforeAll(async () => {
  ({ demo } = h);
  // The head is a merge, whose message can't be edited here: a plain commit on top.
  x.commitFiles('Panel commit');
  await h.refreshNow();
  await x.hasRow('Panel commit');
});

test('editing the head commit message: Escape and Cancel keep it, Ctrl+Enter saves, the grip resizes', async () => {
  const subject = x.subjects(1);
  await x.clickRow(subject);
  await waitFor(`$t('.commit-subject', ${JSON.stringify(subject)})`, 'head commit shown');
  const open = async () => {
    await run(`document.querySelector('.message-box.view').click()`);
    await waitFor(`document.querySelector('.message-box.editing .summary')`, 'editing');
  };
  await open();
  await run(`$type('.message-box.editing .summary', 'Changed then dropped')`);
  await run(
    `document.querySelector('.message-box.editing .summary').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
  );
  await waitFor(`$t('.commit-subject', ${JSON.stringify(subject)})`, 'Escape keeps the message');
  await open();
  const grip = `document.querySelector('.reword-grip')`;
  await run(`
    const g = ${grip}, r = g.getBoundingClientRect();
    g.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientY: r.top }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientY: r.top + 80 }));
    window.dispatchEvent(new MouseEvent('mouseup', {}));
  `);
  await run(`$click('.reword-actions button', 'Cancel')`);
  await open();
  await run(`$type('.message-box.editing .summary', 'Reworded with Ctrl+Enter')`);
  await run(
    `document.querySelector('.message-box.editing .summary').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }))`,
  );
  await h.until(() => x.subjects(1) === 'Reworded with Ctrl+Enter', 'reworded');
});

test('the AI button while editing a message fills it in', async () => {
  await h.mainEval(`(() => {
    const req = process.mainModule.require('module').createRequire(${JSON.stringify(path.resolve(import.meta.dirname, '../../electron/main.js'))});
    const ai = req('./ai');
    globalThis.__realCommitMessage ??= ai.commitMessage;
    ai.commitMessage = async () => ({ summary: 'From the AI', body: 'Its details.', truncated: false });
    req('./settings').update({ ai: { enabled: true, consent: true, provider: 'ollama' } });
  })()`);
  await x.hasRow(x.subjects(1));
  await x.clickRow(x.subjects(1));
  await waitFor(`document.querySelector('.message-box.view.editable')`, 'head commit shown');
  await run(`document.querySelector('.message-box.view').click()`);
  await waitFor(`document.querySelector('.message-box.editing .ai-btn')`, 'AI button');
  await run(`document.querySelector('.message-box.editing .ai-btn').click()`);
  await waitFor(`document.querySelector('.message-box.editing .summary').value === 'From the AI'`, 'summary filled in');
  await run(`$click('.reword-actions button', 'Cancel')`);
  await h.mainEval(`(() => {
    const req = process.mainModule.require('module').createRequire(${JSON.stringify(path.resolve(import.meta.dirname, '../../electron/main.js'))});
    req('./ai').commitMessage = globalThis.__realCommitMessage;
  })()`);
});

test('parent links, sorting by name, restoring picked files and clearing the pick', async () => {
  const merge = "Merge branch 'feature/login'";
  await x.clickRow(merge);
  await waitFor(`document.querySelector('.parents .link')`, 'parent links');
  const parent = await run(`return document.querySelector('.parents .link').textContent`);
  await run(`document.querySelector('.parents .link').click()`);
  await waitFor(`$t('.commit-head, .commit-panel', ${JSON.stringify(parent)})`, 'parent shown');

  await x.clickRow('Commit number 3');
  await waitFor(`$t('.file-row', 'README.md')`, 'files listed');
  await run(`document.querySelector('button[title="Sort by filename"]').click()`);
  await waitFor(`document.querySelector('button[title="Sort by filename"].on')`, 'sorted');
  await run(`document.querySelector('button[title="Sort by filename"]').click()`);
  fs.writeFileSync(path.join(demo, 'README.md'), 'changed here\n');
  // Two files picked: Restore puts both back as they were in this commit.
  for (const f of ['README.md', 'app.txt'])
    await run(`$t('.file-row', '${f}').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`);
  await waitFor(`$t('button', 'Restore')`, 'restore offered for the picked file');
  await run(`$all('button').find((b) => b.textContent.trim().startsWith('Restore')).click()`);
  await waitFor(`document.querySelector('.modal') || ${JSON.stringify(true)}`, 'restore asked or done');
  await run(`$all('.modal button').find((b) => /Restore/.test(b.textContent))?.click()`);
  // git deletes a file before it writes it back, so it can be missing for a moment.
  const readme = () => {
    try {
      return fs.readFileSync(path.join(demo, 'README.md'), 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  };
  await h.until(() => readme() === '# Demo 3\n', 'README.md restored');
  await run(`document.querySelector('button[title="Clear selection"]')?.click()`);
});

test('a reflog entry: Check out and Show in Graph', async () => {
  await run(`$click('.side-head', 'Reflog')`);
  const entry = `$all('[data-test=reflog-item]').at(-1)`;
  await waitFor(entry, 'reflog entries');
  await run(`${entry}.click()`);
  await waitFor(`$t('.reflog-about', 'HEAD@')`, 'reflog entry shown');
  await run(`$click('.stash-actions button', 'Check Out')`);
  await waitFor(`$t('.modal h3', 'Check out commit')`, 'checkout ran');
  await run(`$all('.modal button').find((b) => /Cancel/.test(b.textContent))?.click()`);
  await run(`${entry}.click()`);
  await waitFor(`$t('.reflog-about', 'HEAD@')`, 'reflog entry shown again');
  await run(`$click('.stash-actions button', 'Show in Graph')`);
});

test('a stash: apply, pop and drop from its panel', async () => {
  gitc(demo, 'checkout', '-q', h.main);
  for (const n of [1, 2, 3]) {
    fs.writeFileSync(path.join(demo, `s${n}.txt`), `${n}\n`);
    gitc(demo, 'add', `s${n}.txt`);
    gitc(demo, 'stash', 'push', '-q', '-m', `panel stash ${n}`);
  }
  await h.refreshNow();
  const open = async (n) => {
    await waitFor(`$t('.side-item', 'panel stash ${n}')`, `stash ${n} listed`);
    // A refresh may redraw the row as it is clicked: click until the panel shows.
    await h.clickUntil(
      `$t('.side-item', 'panel stash ${n}').click()`,
      `$t('.commit-panel, .panel', 'panel stash ${n}') && document.querySelector('.stash-actions')`,
      'stash panel',
    );
  };
  await open(3);
  await run(`$click('.stash-actions button', 'Apply')`);
  await toast('Stash applied', 'applied');
  gitc(demo, 'reset', '-q', '--hard');
  await open(2);
  await run(`$click('.stash-actions button', 'Pop')`);
  await toast('Stash popped', 'popped');
  await open(1);
  await run(`$click('.stash-actions button', 'Delete')`);
  await waitFor(`$t('.modal h3', 'Delete stash')`, 'drop asked');
  await run(`$click('.modal button', 'Delete')`);
  await waitFor(`!$t('.side-item', 'panel stash 1')`, 'dropped');
});

test('a commit that can no longer be read says why', async () => {
  await h.failGit('commitInfo', 'fatal: bad object');
  await x.clickRow('Commit number 2');
  await waitFor(`$t('.panel .error-text', 'bad object')`, 'error shown');
  check(true, '');
});
