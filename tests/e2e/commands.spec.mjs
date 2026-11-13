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
  // The repository list, not the command list it replaces.
  await waitFor(`$t('.palette-item', 'Browse for a repository')`, 'repositories listed');
  await run(`$enter(document.querySelector('.palette-input input'))`);
  // Opening is async and ends on the repository's tab: let it finish, or on a
  // slow machine it switches back after Ctrl+T and Close Tab closes it.
  await waitFor(`!document.querySelector('.palette-backdrop') && !$t('.statusbar', 'Opening…')`, 'repository opened');
  await key('t', { ctrl: true });
  await waitFor(`$all('.tab').length >= 2`, 'another tab');
  const before = await run(`return $all('.tab').length`);
  await command('Close Tab');
  await waitFor(`$all('.tab').length === ${before} - 1`, 'tab closed');
  // Back to the repository: the tab next to the closed one may be another.
  await run(`$all('.tab').find((t) => t.querySelector('.tab-name').textContent === 'demo').click()`);
  await waitFor(`document.querySelector('.tab.active .tab-name')?.textContent === 'demo'`, 'demo tab active');
});

test('palette: reset to a commit, delete or check out a branch from a list, clean up recovery points', async () => {
  const target = x.sha('HEAD~1');
  await x.hasRow(x.subjects(1));
  await x.clickRow(x.subjects(2).split('\n')[1]);
  await command(`Reset ${h.main} to`);
  await waitFor(`$t('.palette-item', 'Soft: changes stay staged')`, 'reset kinds');
  await run(`$all('.palette-item').find((i) => i.textContent.includes('Soft:')).click()`);
  await waitFor(`$t('.modal button', 'Reset soft')`, 'reset asks first');
  await run(`$click('.modal button', 'Reset soft')`);
  await h.until(() => x.sha('HEAD') === target, 'soft reset');
  h.gitc(h.demo, 'reset', '-q', '--soft', 'ORIG_HEAD');
  await h.refreshNow();

  await command('Delete Branch');
  await waitFor(`$t('.palette-item', 'experiment')`, 'branches to delete');
  await run(`$all('.palette-item').find((i) => i.textContent.includes('experiment')).click()`);
  await waitFor(`document.querySelector('.modal')`, 'delete asks first');
  await settle();

  x.addRemote('origin');
  await h.refreshNow();
  await waitFor(x.item('origin/experiment'), 'remote branches read');
  await command('Checkout');
  await waitFor(`document.querySelector('.palette-item')`, 'branches listed');
  await waitFor(`$t('.palette-item', 'origin/experiment')`, 'remote branch listed');
  await run(`$all('.palette-item').find((i) => i.textContent.includes('origin/experiment')).click()`);
  await waitFor(
    `document.querySelector('.modal') || !$t('.tb-big', ${JSON.stringify(h.main)})`,
    'remote branch checked out or asked about',
  );
  await settle();
  h.gitc(h.demo, 'switch', '-q', h.main);
  await h.refreshNow();

  await h.mainEval(`(async () => {
    const req = process.mainModule.require('module').createRequire(${JSON.stringify(`${process.cwd()}/electron/main.js`)});
    await req('./git').ops.recoveryPoint(${JSON.stringify(h.demo)}, 'palette test');
  })()`);
  await h.refreshNow();
  await waitFor(`$t('.side-title', 'Recovery Points')`, 'recovery point read');
  await command('Clean Up Recovery Points');
  await waitFor(`document.querySelector('.modal')`, 'clean up dialog');
  await settle();
});

test('Tabs List offers recently closed tabs; the arrows go from the head commit to the changes', async () => {
  // Another repository opened, then its tab closed.
  const other = `${h.fixture}/closed-one`;
  h.gitc(h.fixture, 'init', '-q', other);
  h.launch(other);
  await waitFor(`$t('.modal h3', 'Open') || $t('.tab.active .tab-name', 'closed-one')`, 'asked or opened');
  if (await run(`return !!$t('.modal h3', 'Open')`)) await run(`$click('.modal .dialog-actions button', 'Open')`);
  await waitFor(`$t('.tab.active .tab-name', 'closed-one')`, 'other repository open');
  await command('Close Tab');
  await waitFor(`!$t('.tab .tab-name', 'closed-one')`, 'its tab closed');
  await command('Tabs List');
  await waitFor(`$t('.palette-item', 'Closed Recently')`, 'closed tab offered');
  await run(`$all('.palette-item').find((i) => i.textContent.includes('Closed Recently')).click()`);
  await waitFor(`$t('.tab.active .tab-name', 'closed-one')`, 'reopened');
  await run(`$click('.tab .tab-name', 'demo')`);
  await waitFor(`$t('.tab.active .tab-name', 'demo')`, 'back on demo');

  await x.hasRow(x.subjects(1));
  await x.clickRow(x.subjects(1));
  await h.key('ArrowUp');
  await waitFor(`document.querySelector('.graph-row.wip.selected, .wip-panel')`, 'the changes shown');
  // Ctrl+D with no file open says how to use it.
  await h.key('d', { ctrl: true });
  await x.toast('Open a changed file first', 'how to use Ctrl+D');
});

test('Check for Updates: the latest version, a release page, an update to download, one ready to install', async () => {
  const check = async (answer) => {
    await h.stubMain('./updates', 'check', answer);
    await menuCommand('checkUpdates');
  };
  await check({ current: '1.0.0', latest: '1.0.0', available: false });
  await x.toast('Git Octa 1.0.0 is the latest version', 'latest');
  await check({ current: '1.0.0', latest: '2.0.0', available: true, installable: false, url: 'https://example.com/r' });
  await waitFor(`$t('.modal h3', 'Update available')`, 'update offered');
  await run(`$click('.modal button', 'Download')`);
  await h.until(async () => (await h.opened()).includes('https://example.com/r'), 'release page opened');
  await check({ current: '1.0.0', latest: '2.0.0', available: true, installable: true });
  await waitFor(`$t('.modal h3', 'Update available')`, 'installable update offered');
  await run(`$click('.modal button', 'Download and Install')`);
  // The download itself fails here (no update in the updater): said so.
  await x.toast('update', 'download answered');
  await settle();
  // A check that fails says why.
  await h.failMain('./updates', 'check', 'offline');
  await menuCommand('checkUpdates');
  await x.toast("Couldn't check for updates: offline", 'check failed');
  // Downloaded already: Restart installs it.
  await h.mainEval(
    `process.mainModule.require('module').createRequire(${JSON.stringify(`${process.cwd()}/electron/main.js`)})('./window').get().webContents.send('updates:state', { status: 'ready', version: '2.0.0' })`,
  );
  await check({ current: '1.0.0', latest: '2.0.0', available: true, installable: true });
  await waitFor(`$t('.modal h3', 'Update ready')`, 'restart offered');
  await settle();
});
