// Editing a file in the app.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, until, waitFor, shot } = h;
const { refreshNow } = h;
let demo;
test.beforeAll(() => ({ demo } = h));

test('editor: a file changed on disk since editing started asks to overwrite or discard; staging with unsaved edits asks to save first or stage what is saved', async () => {
  // --- T53: the editor and the file on disk ---
  {
    const readme = path.join(demo, 'README.md');
    const choose = async (label) => {
      await waitFor(
        `$all('.modal .dialog-actions button').find((b) => b.textContent === ${JSON.stringify(label)})`,
        `dialog button ${label}`,
      );
      await run(
        `$all('.modal .dialog-actions button').find((b) => b.textContent === ${JSON.stringify(label)}).click()`,
      );
    };
    const row = `$all('.file-row').find((r) => r.textContent.includes('README.md') && r.querySelector('.file-action.green'))`;
    const openEditor = async (text) => {
      await waitFor(row, 'README.md unstaged');
      // Clicking the file that is already open closes it.
      await run(`document.querySelector('.diff-view .icon-btn[title="Close (Esc)"]')?.click()`);
      await waitFor(`!document.querySelector('.diff-view')`, 'no diff open');
      await run(`${row}.click()`);
      await waitFor(`document.querySelector('.view-btn[title="File View"]')`, 'diff open');
      await run(`document.querySelector('.view-btn[title="File View"]').click()`);
      await waitFor(`$t('.file-view-bar button', 'Edit This File')`, 'File View');
      await run(`$click('.file-view-bar button', 'Edit This File')`);
      await waitFor(`document.querySelector('[data-test=file-editor]')`, 'editor');
      await run(`$type('[data-test=file-editor]', ${JSON.stringify(text)})`);
    };
    const ctrlS = () =>
      run(
        `document.querySelector('[data-test=file-editor]').dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`,
      );
    await run(`$click('.graph-row.wip')`);
    fs.writeFileSync(readme, 'on disk\n');
    await refreshNow();
    await openEditor('mine\n');
    fs.writeFileSync(readme, 'changed outside\n');
    await ctrlS();
    await waitFor(`$t('.modal .dialog-msg', 'modified outside of Git Octa')`, 'outside change noticed');
    await shot('b14-modified-outside');
    await choose('Drop my edits');
    await waitFor(`!document.querySelector('[data-test=file-editor]')`, 'edit dropped');
    if (fs.readFileSync(readme, 'utf8') !== 'changed outside\n') throw new Error('discard keeps the file on disk');
    await run(`$click('.file-view-bar button', 'Edit This File')`);
    await waitFor(`document.querySelector('[data-test=file-editor]')`, 'editor again');
    await run(`$type('[data-test=file-editor]', 'mine\\n')`);
    fs.writeFileSync(readme, 'changed outside again\n');
    await ctrlS();
    await choose('Overwrite with my edits');
    await waitFor(`$t('.toast, .sb-note', 'Saved README.md')`, 'overwritten');
    if (fs.readFileSync(readme, 'utf8') !== 'mine\n') throw new Error('overwrite saves the edit');

    // Staging with unsaved edits: stage what is on disk, or save first.
    await run(`$click('.file-view-bar button', 'Edit This File')`);
    await waitFor(`document.querySelector('[data-test=file-editor]')`, 'editor for staging');
    await run(`$type('[data-test=file-editor]', 'unsaved\\n')`);
    // A status refresh can redraw the list between typing and clicking.
    await waitFor(row, 'README.md unstaged');
    await run(`${row}.querySelector('.file-action.green').click()`);
    await waitFor(`$t('.modal .dialog-msg', 'edits that are not saved yet')`, 'save before staging asked');
    await choose('Stage the saved version');
    await until(() => !(gitc(demo, 'show', ':README.md') !== 'mine'), 'README.md staged as edited', 6000);
    if (gitc(demo, 'show', ':README.md') !== 'mine') throw new Error('stages the saved file only');
    gitc(demo, 'reset', '-q', '--', 'README.md');
    await refreshNow();
    await openEditor('saved by staging\n');
    // A status refresh can redraw the list between typing and clicking.
    await waitFor(row, 'README.md unstaged');
    await run(`${row}.querySelector('.file-action.green').click()`);
    await choose('Save and stage');
    await until(() => !(gitc(demo, 'show', ':README.md') !== 'saved by staging'), 'README.md saved, then staged', 6000);
    if (gitc(demo, 'show', ':README.md') !== 'saved by staging') throw new Error('saves, then stages');
    gitc(demo, 'reset', '-q', '--', 'README.md');
    gitc(demo, 'checkout', '--', 'README.md');
    await refreshNow();
    await run(`document.querySelector('.diff-view .icon-btn[title="Close (Esc)"]')?.click()`);
  }
});
