// Diff options, File View, the file and folder menus.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, shot } = h;
const { menuItem, clickMenu, prompt, refreshNow } = h;
let demo;
test.beforeAll(() => ({ demo } = h));

test('diff: Ignore Whitespace at Line Ends (no partial staging while on), File View of the whole file, Edit This File and save with Ctrl+S', async () => {
  // --- diff: whitespace, File View, editing ---------------------------------------
  await waitFor(`$t('.group-head', 'Unstaged')`, 'WIP panel');
  await run(`$click('.graph-row.wip')`).catch(() => {});
  await waitFor(`$t('.file-row', 'app.txt')`, 'app.txt listed');
  await h.clickUntil(
    `$click('.file-row', 'app.txt')`,
    `$all('.hunk').length === 2 && $t('.hunk-actions button', 'Stage Hunk')`,
    'hunks with stage buttons',
  );
  await run(`document.querySelector('.view-btn[title="Ignore Whitespace at Line Ends"]').click()`);
  await waitFor(
    `$all('.hunk').length === 2 && !$t('.hunk-actions button', 'Stage Hunk')`,
    'whitespace ignored: no partial staging',
  );
  await run(`document.querySelector('.view-btn[title="Ignore Whitespace at Line Ends"]').click()`);
  await run(`document.querySelector('.view-btn[title="File View"]').click()`);
  await waitFor(
    `$all('.file-lines tr').length === 31 && $t('.file-view-bar button', 'Edit This File')`,
    'File View of the working copy',
  );
  await run(`$click('.file-view-bar button', 'Edit This File')`);
  await waitFor(`document.querySelector('[data-test=file-editor]')`, 'editor');
  await run(
    `const t = document.querySelector('[data-test=file-editor]'); $type(t, t.value + 'added in the app\\n'); t.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`,
  );
  await waitFor(
    `$t('.toast, .sb-note', 'Saved app.txt') && !document.querySelector('[data-test=file-editor]')`,
    'saved with Ctrl+S',
  );
  if (!fs.readFileSync(path.join(demo, 'app.txt'), 'utf8').endsWith('added in the app\n'))
    throw new Error('app.txt not saved');
  await shot('b03-file-view');
  await run(`document.querySelector('.view-btn[title="Hunk View"]').click()`);
  await run(`document.querySelector('.diff-view .icon-btn[title="Close (Esc)"]').click()`);
});

test('folder menu in the tree view (stage / unstage folder), file menu: show in folder, copy contents, delete file; Create File opens it for editing', async () => {
  // --- folder menu, file menu, create / delete files ------------------------------
  fs.mkdirSync(path.join(demo, 'pkg'), { recursive: true });
  fs.writeFileSync(path.join(demo, 'pkg', 'a.txt'), 'a\n');
  fs.writeFileSync(path.join(demo, 'pkg', 'b.txt'), 'b\n');
  await refreshNow();
  await waitFor(`$t('.file-row', 'pkg/a.txt')`, 'new folder listed');
  await run(`$click('.seg button', 'Tree')`);
  await waitFor(`$all('.file-row.dir').some((e) => e.textContent.trim() === 'pkg')`, 'tree view');
  await run(`$ctx($all('.file-row.dir').find((e) => e.textContent.trim() === 'pkg'))`);
  await waitFor(
    `${menuItem('Discard changes in this folder')} && ${menuItem('Stash folder')} && ${menuItem('Save folder changes as a patch')}`,
    'folder menu',
  );
  await clickMenu('Stage folder');
  await waitFor(`$t('.group-head', 'Staged (2)')`, 'folder staged');
  await run(`$ctx($all('.file-row.dir').find((e) => e.textContent.trim() === 'pkg'))`);
  await clickMenu('Unstage folder');
  await waitFor(`$t('.group-head', 'Staged (0)')`, 'folder unstaged');
  await run(`$click('.seg button', 'Path')`);
  await run(`$ctx($t('.file-row', 'pkg/a.txt'))`);
  await waitFor(
    `${menuItem('Show in folder')} && ${menuItem('Copy file contents')} && ${menuItem('Edit file')}`,
    'file menu additions',
  );
  await clickMenu('Delete file');
  await waitFor(`$t('.modal .dialog-msg', 'This will delete the "pkg/a.txt"')`, 'delete confirmation');
  await run(`$click('.modal button.danger')`);
  await waitFor(`$t('.toast, .sb-note', 'Deleted pkg/a.txt') && !$t('.file-row', 'pkg/a.txt')`, 'file deleted');
  await key('P', { ctrl: true, shift: true });
  await waitFor(`document.querySelector('.palette')`, 'palette');
  await run(`$type('.palette-input input', 'Create File')`);
  await run(
    `$all('.palette-item').find((b) => b.querySelector('.palette-label').textContent === 'Create File').click()`,
  );
  await prompt(['pkg/new.md']);
  await waitFor(
    `$t('.toast, .sb-note', 'Created pkg/new.md') && document.querySelector('[data-test=file-editor]')`,
    'created and opened for editing',
  );
  await run(
    `const t = document.querySelector('[data-test=file-editor]'); $type(t, '# New\\n'); $click('.file-view-bar button', 'Save Changes')`,
  );
  await waitFor(`$t('.toast, .sb-note', 'Saved pkg/new.md')`, 'new file saved');
  if (fs.readFileSync(path.join(demo, 'pkg', 'new.md'), 'utf8') !== '# New\n') throw new Error('new file content');
  await run(`document.querySelector('.diff-view .icon-btn[title="Close (Esc)"]').click()`);
  fs.rmSync(path.join(demo, 'pkg'), { recursive: true });
  gitc(demo, 'checkout', '--', 'app.txt');
  gitc(demo, 'stash', 'list');
  await refreshNow();
});
