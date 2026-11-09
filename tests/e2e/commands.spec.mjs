// Commands no other spec runs: the command palette's own entries, the
// keyboard shortcuts behind them, and the application menu's commands as the
// main process sends them.
import { test } from '@playwright/test';
import { useApp } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
// The head is a merge, whose message can't be edited: a plain commit on top.
test.beforeAll(async () => {
  actionHelpers(h).commitFiles('Command commit');
  await h.refreshNow();
});
const { run, waitFor, key, palette } = h;
const x = actionHelpers(h);
const { check } = x;
const zoom = () => run(`return $all('button').find((b) => /^\\d+%$/.test(b.textContent.trim()))?.textContent ?? ''`);
// Closes whatever a command opened: a list, a dialog, a panel.
const settle = async () => {
  await h.sleep(150);
  for (let i = 0; i < 3; i++) {
    await run(
      `$all('.modal button').find((b) => /^(Cancel|Close|Done)$/.test(b.textContent.trim()))?.click(); document.querySelector('.prefs-close, [aria-label="Close preferences"]')?.click()`,
    );
    await run(
      `document.querySelector('.palette-input input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
    );
    await key('Escape');
  }
};
const command = async (name) => {
  await key('P', { ctrl: true, shift: true });
  await palette(name);
};
const menuCommand = (cmd) =>
  h.mainEval(
    `process.mainModule.require('module').createRequire(${JSON.stringify(`${process.cwd()}/electron/main.js`)})('./window').get().webContents.send('menu:command', ${JSON.stringify(cmd)})`,
  );

test('keyboard: zoom in, out and back, the left panel, Preferences', async () => {
  await key('=', { ctrl: true });
  await h.until(async () => (await zoom()).includes('110'), 'zoomed in');
  await key('-', { ctrl: true });
  await key('-', { ctrl: true });
  await h.until(async () => (await zoom()).includes('90'), 'zoomed out');
  await key('0', { ctrl: true });
  await h.until(async () => (await zoom()).includes('100'), 'zoom reset');
  await key('j', { ctrl: true });
  await waitFor(
    `document.querySelector('.sidebar.collapsed, .app.left-collapsed') || !document.querySelector('.side-section')`,
    'left panel hidden',
  );
  await key('j', { ctrl: true });
  await waitFor(`document.querySelector('.side-section')`, 'left panel back');
  await key(',', { ctrl: true });
  await waitFor(`document.querySelector('.prefs, .preferences')`, 'Preferences open');
  await settle();
});

test('the application menu: zoom, panels, lists, tabs, undo and redo', async () => {
  for (const cmd of ['zoomIn', 'zoomOut', 'zoomReset', 'toggleLeft', 'toggleLeft', 'toggleDetails', 'toggleDetails']) {
    await menuCommand(cmd);
    await h.sleep(50);
  }
  await menuCommand('repoList');
  await waitFor(`document.querySelector('.palette-input input')`, 'repository list');
  await settle();
  await menuCommand('findFile');
  await waitFor(`document.querySelector('.palette-input input')`, 'file list');
  await settle();
  await menuCommand('palette');
  await waitFor(`document.querySelector('.palette-input input')`, 'palette');
  await settle();
  await menuCommand('fileManager');
  await h.until(async () => (await h.opened()).some((u) => u.endsWith('demo')), 'folder shown');
  await menuCommand('preferences');
  await waitFor(`document.querySelector('.prefs, .preferences')`, 'Preferences');
  await settle();
  // Tabs: a second one, then next, previous and the first by number.
  await menuCommand('newTab');
  await waitFor(`$all('.tab').length === 2`, 'second tab');
  await menuCommand('previousTab');
  await waitFor(`$t('.tab.active .tab-name', 'demo')`, 'previous tab');
  await menuCommand('nextTab');
  await waitFor(`!$t('.tab.active .tab-name', 'demo')`, 'next tab');
  await menuCommand('tab:0');
  await waitFor(`$t('.tab.active .tab-name', 'demo')`, 'first tab');
  await menuCommand('tab:9');
  // Undo and redo deleting a tag.
  h.gitc(h.demo, 'tag', 'menu-undo');
  await h.refreshNow();
  await run(`$click('.side-head', 'Tags')`);
  await x.menu(x.named('menu-undo'), 'Delete menu-undo locally');
  await waitFor(`$t('.modal h3', 'Delete tag')`, 'delete asked');
  await run(`$click('.modal button', 'Delete')`);
  await h.until(() => h.gitc(h.demo, 'tag', '--list', 'menu-undo') === '', 'deleted');
  // In a text box, Undo and Redo edit its text instead.
  await run(`const i = $all('input').find((e) => e.offsetParent); i.focus(); $type(i, 'typed')`);
  await menuCommand('undo');
  await menuCommand('redo');
  await run(`const i = document.activeElement; $type(i, ''); i.blur()`);
  await menuCommand('undo');
  await h.until(() => h.gitc(h.demo, 'tag', '--list', 'menu-undo') === 'menu-undo', 'undone');
  await menuCommand('redo');
  await h.until(() => h.gitc(h.demo, 'tag', '--list', 'menu-undo') === '', 'redone');
});

test('palette: preferences pages, layout and zoom', async () => {
  for (const [name, check] of [
    ['AI Preferences', `$t('.pref-row', 'Provider')`],
    ['Set Up Coding Agents', `$t('body', 'Coding Agents')`],
    ['Privacy Preferences', `$t('body', 'Report errors')`],
  ]) {
    await command(name);
    await waitFor(check, name);
    await settle();
  }
  for (const name of [
    'Toggle Left Panel',
    'Toggle Left Panel',
    'Zoom In',
    'Zoom Out',
    'Reset Zoom',
    'Show or Hide Commit Details',
    'Show or Hide Commit Details',
  ]) {
    await command(name);
    await h.sleep(50);
  }
  await command('Open in File Manager');
  await command('Tabs List');
  await waitFor(`document.querySelector('.palette-item')`, 'tabs listed');
  await run(`$enter(document.querySelector('.palette-input input'))`);
});

test('palette: the branch and commit commands open their dialogs', async () => {
  for (const [name, title] of [
    ['Set Upstream', 'Set upstream'],
    ['Edit Last Commit Message', null],
    ['Create Branch', null],
  ]) {
    await command(name);
    if (title)
      await waitFor(
        `$t('.modal h3', ${JSON.stringify(title)}) || $t('.modal', ${JSON.stringify(title)})`,
        `${name} dialog`,
      );
    await settle();
  }
  // Rename edits the name in place, on its label in the graph.
  await command(`Rename ${h.main}`);
  await waitFor(`document.activeElement?.value === ${JSON.stringify(h.main)}`, 'rename in place');
  await settle();
  await x.recordClipboard();
  await command('Copy Commit SHA');
  await h.until(async () => (await x.copied()).length, 'SHA copied');
  check((await x.copied()).at(-1) === x.sha('HEAD'), 'the head commit copied');
  await command('Revert');
  await waitFor(`document.querySelector('.modal')`, 'revert asks how');
  await settle();
});

test('palette: the working copy commands', async () => {
  await command('Stage All Changes');
  await h.until(() => h.gitc(h.demo, 'diff', '--name-only') === '', 'all staged');
  await command('Unstage Everything');
  await h.until(() => h.gitc(h.demo, 'diff', '--cached', '--name-only') === '', 'all unstaged');
  await command('Focus Commit Message');
  await waitFor(
    `document.activeElement?.matches('textarea, input') && document.activeElement.closest('.commit-box, .wip, .wip-panel, form')`,
    'message focused',
  );
  await key('Escape');
  await command('Amend Last Commit');
  await waitFor(
    `document.querySelector('input[type=checkbox][data-test=amend]:checked, .amend.on') || $t('body', 'Amend')`,
    'amend on',
  );
  await settle();
  await command('Generate Commit Message with AI');
  await settle();
});

test('palette: file lists for history, blame, open, edit and delete', async () => {
  for (const name of ['History', 'Blame', 'Open File', 'Edit File']) {
    await command(name);
    await waitFor(`$t('.palette-item', 'app.txt')`, `${name}: files listed`);
    await run(
      `$all('.palette-item').find((i) => i.textContent.includes('app.txt')).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`,
    );
    await run(`$all('.palette-item').find((i) => i.textContent.includes('app.txt'))?.click()`);
    await settle();
  }
  await command('Delete File');
  await waitFor(`$t('.palette-item', 'README.md')`, 'files to delete');
  await run(`$all('.palette-item').find((i) => i.textContent.includes('README.md')).click()`);
  await waitFor(`document.querySelector('.modal')`, 'delete asks first');
  await settle();
  check(h.gitc(h.demo, 'ls-files', 'README.md') === 'README.md', 'README.md kept');
});

test('palette: search commits by message, changes and path', async () => {
  for (const name of ['Search Commits', 'Search Commits by Changes', 'Search Commits by Path']) {
    await command(name);
    await waitFor(
      `document.querySelector('.search-bar input, [data-test=search] input, input[placeholder*="earch"]')`,
      `${name} open`,
    );
    await settle();
  }
});

test('palette: open a recent repository, then close its tab', async () => {
  await command('Open Repository');
  await waitFor(`document.querySelector('.palette-item')`, 'repositories listed');
  await run(`$enter(document.querySelector('.palette-input input'))`);
  await key('t', { ctrl: true });
  await waitFor(`$all('.tab').length >= 2`, 'another tab');
  const before = await run(`return $all('.tab').length`);
  await command('Close Tab');
  await waitFor(`$all('.tab').length === ${before} - 1`, 'tab closed');
});
