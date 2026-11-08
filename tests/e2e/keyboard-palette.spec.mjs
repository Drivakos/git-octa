// Commit templates, Find File, Apply Patch, arrow-key navigation and the command palette.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, shot, pickNextFile, openPrefs } = h;
const { palette } = h;
const launch = (...args) => h.launch(...args);
let fixture, demo;
test.beforeAll(() => ({ fixture, demo } = h));
let tabsBefore;

// A second repository open in a tab: a clone of the private remote.
test.beforeAll(async () => {
  const clonePath = path.join(fixture, 'private-clone');
  gitc(fixture, 'clone', '-q', path.join(fixture, 'private.git'), clonePath);
  launch(clonePath);
  await waitFor(`$t('.tab.active', 'private-clone')`, 'second tab');
  await run(`$click('.tab', 'demo')`);
  await waitFor(`$t('.tab.active', 'demo') && $all('.graph-scroll .graph-row').length >= 9`, 'back on demo');
});

test('Preferences: full-window view with app-wide and repo-specific sections; commit template applied to the message box', async () => {
  // Preferences > Commit: a commit template fills the message box
  await openPrefs('Commit');
  await waitFor(`$t('.pref-sub', 'Commit Template')`, 'commit preferences');
  await run(`const i = $t('.pref-row', 'Summary').querySelector('input'); $type(i, 'chore: '); $enter(i)`);
  await waitFor(`$t('.toast, .sb-note', 'Saved')`, 'template summary saved');
  await run(`document.querySelector('[data-test=template-apply]').click()`);
  await waitFor(
    `(await window.octa.repoSettings(${JSON.stringify(demo)})).data?.template?.apply === true`,
    'template turned on for the repository',
  );
  await run(`$click('.pref-exit')`);
  await run(`$type('.summary', '')`);
  await run(`$prefs()`);
  await waitFor(`document.querySelector('.pref-exit')`, 'preferences open');
  await run(`$click('.pref-exit')`);
  await waitFor(`document.querySelector('.summary').value === 'chore: '`, 'template applied');
});

test('Find File (Ctrl+P): pick a file, then History, Blame or, for a changed one, its changes first', async () => {
  // Command palette (Ctrl+Shift+P) and keyboard shortcuts
  await key('P', { ctrl: true, shift: true });
  await palette('switch theme');
  await waitFor(`$t('.palette-prefix', 'Theme')`, 'theme sub-list');
  await shot('22-palette');
  await palette('light');
  await waitFor(
    `document.documentElement.dataset.theme === 'light' && !document.querySelector('.palette')`,
    'light theme from palette',
  );
  await key('P', { ctrl: true, shift: true });
  await palette('theme');
  await palette('dark');
  await waitFor(`document.documentElement.dataset.theme === 'dark'`, 'dark theme again');
  await key('H', { ctrl: true, shift: true });
  await palette('README');
  await waitFor(
    `$t('.seg button.on', 'History') && document.querySelector('.history-item')`,
    'file history from palette',
  );
  await key('Escape');
  await key('P', { ctrl: true, shift: true });
  await palette('checkout');
  await waitFor(`$t('.palette-prefix', 'Checkout')`, 'checkout sub-list');
  await waitFor(`$t('.palette-item', 'feature/login')`, 'branches listed');
  await run(
    `document.querySelector('.palette-input input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
  );
  await waitFor(
    `!document.querySelector('.palette-prefix') && document.querySelector('.palette')`,
    'back to the command list',
  );
  await run(
    `document.querySelector('.palette-input input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
  );
  await waitFor(`!document.querySelector('.palette')`, 'palette closed');

  // Find File (Ctrl+P): a file, then what to do with it; a changed one leads with its changes.
  {
    const pickAction = async (file, action) => {
      await key('p', { ctrl: true });
      await waitFor(`$t('.palette-prefix', 'Find File')`, 'find file open');
      await run(`$type('.palette-input input', ${JSON.stringify(file)})`);
      await waitFor(`$t('.palette-item.on .palette-label', ${JSON.stringify(file)})`, `${file} found`);
      await run(`$enter(document.querySelector('.palette-input input'))`);
      await waitFor(`$t('.palette-prefix', ${JSON.stringify(file)})`, `actions for ${file}`);
      const actions = await run(`return $all('.palette-item .palette-label').map((e) => e.textContent)`);
      await run(`$click('.palette-item', ${JSON.stringify(action)})`);
      return actions;
    };
    const actions = await pickAction('login.txt', 'Blame');
    if (actions[0] !== 'History' || !actions.includes('Blame') || actions.includes('Show Changes'))
      throw new Error(`unchanged file actions: ${actions}`);
    await waitFor(`$t('.seg button.on', 'Blame') && $t('.diff-path', 'login.txt')`, 'blame from find file');
    await key('Escape');
    fs.writeFileSync(path.join(demo, 'found.txt'), 'found\n');
    await run(`$click('.graph-row.wip')`);
    await waitFor(`$t('.file-row', 'found.txt')`, 'new file listed', 10000);
    const fresh = await pickAction('found.txt', 'Show Changes');
    if (fresh[0] !== 'Show Changes' || fresh.includes('History')) throw new Error(`new file actions: ${fresh}`);
    await waitFor(`$t('.diff-path', 'found.txt') && $t('.diff-view', 'found')`, 'changes from find file');
    await shot('22b-find-file');
    await key('Escape');
    fs.rmSync(path.join(demo, 'found.txt'));
  }
});

test('Apply Patch: a diff to the working copy and format-patch commits with their author; Undo takes each back', async () => {
  // Apply Patch: a diff into the working copy, format-patch output as commits; Undo takes each back.
  {
    const plain = path.join(fixture, 'notes.diff');
    fs.writeFileSync(
      plain,
      'diff --git a/patched.txt b/patched.txt\nnew file mode 100644\n--- /dev/null\n+++ b/patched.txt\n@@ -0,0 +1 @@\n+from a patch\n',
    );
    const mbox = path.join(fixture, 'grace.patch');
    fs.writeFileSync(
      mbox,
      'From 1111111111111111111111111111111111111111 Mon Sep 17 00:00:00 2001\nFrom: Grace Hopper <grace@example.com>\nDate: Mon, 1 Sep 2025 10:00:00 +0000\nSubject: [PATCH] Add patched notes\n\n---\n' +
        fs.readFileSync(plain, 'utf8') +
        '-- \n2.50.0\n',
    );
    const applyPatch = async (file, choice) => {
      await pickNextFile(file);
      await key('P', { ctrl: true, shift: true });
      await palette('apply patch');
      await waitFor(`$t('.modal', 'Apply patch')`, 'apply patch dialog');
      await run(`$all('.modal button').find((b) => b.textContent.trim() === ${JSON.stringify(choice)}).click()`);
    };
    const head = gitc(demo, 'rev-parse', 'HEAD');
    await applyPatch(plain, 'Apply');
    await waitFor(`$t('.toast, .sb-note', 'Applied notes.diff')`, 'diff applied');
    if (fs.readFileSync(path.join(demo, 'patched.txt'), 'utf8') !== 'from a patch\n')
      throw new Error('patch not applied');
    // Undo once the app has recorded the action (Undo's tooltip names it).
    await waitFor(`$tool('Undo').querySelector('button').title.startsWith('Undo apply notes.diff')`, 'undo recorded');
    await key('z', { ctrl: true });
    await waitFor(`$t('.toast, .sb-note', 'Undid apply notes.diff')`, 'diff undone');
    if (fs.existsSync(path.join(demo, 'patched.txt'))) throw new Error('undo left patched.txt');

    await applyPatch(mbox, 'Add as Commits');
    await waitFor(`$t('.toast, .sb-note', 'Added 1 commit from grace.patch')`, 'commits added');
    await waitFor(`$t('.graph-scroll .graph-row', 'Add patched notes')`, 'patch commit in the graph');
    if (gitc(demo, 'log', '-1', '--format=%an|%s') !== 'Grace Hopper|Add patched notes')
      throw new Error('author not kept');
    await shot('22c-apply-patch');
    // Undo once the app has recorded the action (Undo's tooltip names it).
    await waitFor(`$tool('Undo').querySelector('button').title.startsWith('Undo apply grace.patch')`, 'undo recorded');
    await key('z', { ctrl: true });
    await waitFor(`!$t('.graph-scroll .graph-row', 'Add patched notes')`, 'patch commit undone');
    if (gitc(demo, 'rev-parse', 'HEAD') !== head) throw new Error('undo did not restore HEAD');
  }
});

test("→ steps into a commit's changed files, ↑ ↓ move through them (and their diffs), → opens and closes a diff, ← goes back to the graph", async () => {
  await key('/', { ctrl: true });
  await waitFor(`$t('.modal h3', 'Keyboard shortcuts') && $t('.modal td', 'Command palette')`, 'shortcuts sheet');
  await run(`$click('.modal button', 'Close')`);
  await run(`$click('.graph-row.wip')`).catch(() => {});
  await run(`document.activeElement?.blur()`);
  await key('ArrowDown');
  await waitFor(`document.querySelector('.commit-head')`, 'arrow down selects a commit');
  // → into the commit's changed files, ↑ ↓ through them, → opens and closes a
  // diff (↓ with one open opens the next file's), ← back to the commit.
  {
    await run(`$click('.graph-scroll .graph-row', 'Commit number 2')`);
    await waitFor(`$all('.commit-panel .file-row').length === 2`, 'commit with two files');
    const names = await run(`return $all('.commit-panel .file-row').map((r) => r.title)`);
    const cursorOn = (name) =>
      `document.querySelector('.commit-panel .file-row.cursor')?.title === ${JSON.stringify(name)}`;
    const diffOf = (name) => `document.querySelector('.diff-path')?.title === ${JSON.stringify(name)}`;
    await key('ArrowRight');
    await waitFor(
      `${cursorOn(names[0])} && !document.querySelector('.diff-view')`,
      '→ puts the cursor on the first file',
    );
    await key('ArrowDown');
    await waitFor(cursorOn(names[1]), '↓ moves to the next file');
    await key('ArrowRight');
    await waitFor(diffOf(names[1]), '→ opens the diff');
    await key('ArrowUp');
    await waitFor(`${diffOf(names[0])} && ${cursorOn(names[0])}`, '↑ opens the previous file');
    await key('ArrowRight');
    await waitFor(`!document.querySelector('.diff-view') && ${cursorOn(names[0])}`, '→ closes the diff');
    await key('ArrowRight');
    await waitFor(diffOf(names[0]), '→ opens it again');
    await key('ArrowLeft');
    await waitFor(
      `!document.querySelector('.diff-view') && !document.querySelector('.commit-panel .file-row.cursor') && $t('.commit-subject', 'Commit number 2')`,
      '← back to the commit in the graph',
    );
    await key('ArrowDown');
    await waitFor(`$t('.commit-subject', 'Commit number 1')`, '↓ steps commits again');
  }
});

test("→ steps into the WIP's unstaged and staged files, → opens a diff, ← goes back to the WIP row", async () => {
  // The same on the "Work in progress" row: its unstaged files, then its staged ones.
  {
    fs.writeFileSync(path.join(demo, 'wip-arrow-a.txt'), 'a\n');
    fs.writeFileSync(path.join(demo, 'wip-arrow-b.txt'), 'b\n');
    gitc(demo, 'add', 'wip-arrow-b.txt');
    await waitFor(`document.querySelector('.graph-row.wip')`, 'WIP row');
    await run(`$click('.graph-row.wip')`);
    await waitFor(
      `$t('.wip-panel .file-row', 'wip-arrow-a.txt') && $t('.wip-panel .file-row', 'wip-arrow-b.txt')`,
      'WIP with an unstaged and a staged file',
    );
    await run(`document.activeElement?.blur()`);
    const names = await run(`return $all('.wip-panel .file-row').map((r) => r.title)`);
    const cursorOn = (name) =>
      `document.querySelector('.wip-panel .file-row.cursor')?.title === ${JSON.stringify(name)}`;
    await key('ArrowRight');
    await waitFor(
      `${cursorOn(names[0])} && !document.querySelector('.diff-view')`,
      '→ puts the cursor on the first file',
    );
    await key('End', { ctrl: true });
    await waitFor(cursorOn('wip-arrow-b.txt'), 'Ctrl+End moves to the last (staged) file');
    await key('ArrowRight');
    await waitFor(`document.querySelector('.diff-path')?.title === 'wip-arrow-b.txt'`, '→ opens its diff');
    await key('ArrowLeft');
    await waitFor(
      `!document.querySelector('.diff-view') && !document.querySelector('.wip-panel .file-row.cursor') && document.querySelector('.graph-row.wip.selected')`,
      '← back to the WIP row',
    );
    gitc(demo, 'reset', '-q', 'wip-arrow-b.txt');
    fs.rmSync(path.join(demo, 'wip-arrow-a.txt'));
    fs.rmSync(path.join(demo, 'wip-arrow-b.txt'));
    await waitFor(`!$t('.wip-panel .file-row', 'wip-arrow-')`, 'WIP files gone');
  }
});

test("command palette: Switch Theme sub-list, History (Ctrl+Shift+H) opens a file's history, Checkout lists branches (Esc steps back); Ctrl+/ shortcut sheet, ↓ moves through the graph, Ctrl+W / Ctrl+Shift+T close and reopen a tab", async () => {
  tabsBefore = await run(`return $all('.tab').length`);
  await key('w', { ctrl: true });
  await waitFor(`$all('.tab').length === ${tabsBefore - 1}`, 'tab closed');
  await key('T', { ctrl: true, shift: true });
  await waitFor(
    `$all('.tab').length === ${tabsBefore} && document.querySelector('.tab.active .tab-name')?.textContent === 'demo'`,
    'closed tab reopened',
  );
});
