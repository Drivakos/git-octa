// The left panel's and the graph's menus no other spec opens: hiding stashes
// and local branches, several branches at once, a reflog entry, a recovery
// point, a remote or tag label in the graph, the pull mode, Gitflow's start
// menu, a submodule, and favorites in the repository picker.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor, clickMenu } = h;
const x = actionHelpers(h);
const { check, toast, sha } = x;
const head = (title) =>
  `$all('.side-head').find((e) => e.querySelector('.side-title')?.textContent === ${JSON.stringify(title)})`;
const open = async (title) => {
  await waitFor(head(title), `${title} section`);
  if (!(await run(`return ${head(title)}.closest('.side-section').classList.contains('open')`)))
    await run(`${head(title)}.click()`);
};
const ctxMenu = async (target, item) => {
  await x.menu(target, item);
};
// A branch row in the Local section (another section may list it too).
const local = (name) =>
  `[...${head('Local')}.closest('.side-section').querySelectorAll('.side-item')].find((e) => e.title === ${JSON.stringify(name)} || e.title.startsWith(${JSON.stringify(`${name} → `)}))`;
let demo;

test.beforeAll(async () => {
  ({ demo } = h);
  // A stash, a recovery point, a remote and a submodule.
  fs.appendFileSync(path.join(demo, 'README.md'), 'stashed\n');
  gitc(demo, 'stash', 'push', '-q', '-m', 'menu stash', 'README.md');
  x.addRemote('origin');
  gitc(demo, 'push', '-q', 'origin', 'experiment:only-remote');
  gitc(demo, 'fetch', '-q', 'origin');
  const lib = path.join(h.fixture, 'lib');
  gitc(h.fixture, 'init', '-q', lib);
  fs.writeFileSync(path.join(lib, 'lib.txt'), 'lib\n');
  gitc(lib, 'add', '.');
  gitc(lib, 'commit', '-qm', 'lib');
  gitc(demo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'sub');
  gitc(demo, 'commit', '-qm', 'Add sub');
  await h.mainEval(`(async () => {
    const req = process.mainModule.require('module').createRequire(${JSON.stringify(path.resolve(import.meta.dirname, '../../electron/main.js'))});
    await req('./git').ops.recoveryPoint(${JSON.stringify(demo)}, 'menu test');
    await req('./git').ops.gitflowInit(${JSON.stringify(demo)}, { master: ${JSON.stringify(h.main)}, develop: 'develop' });
  })()`);
  await x.recordClipboard();
  await h.refreshNow();
});

test('graph labels of a remote branch and a tag open their menus', async () => {
  // A commit whose first label is a remote branch, and one with only a tag.
  gitc(demo, 'tag', 'menu-tag', ':/Hotfix readme');
  await h.refreshNow();
  const pill = (text) =>
    `$all('.graph-row .c-refs .ref-label').find((l) => l.title.split('\\n')[0] === ${JSON.stringify(text)})`;
  for (const [text, item] of [
    ['origin/main', 'Checkout origin/main'],
    ['menu-tag', 'Delete menu-tag locally'],
  ]) {
    await waitFor(pill(text), `${text} label`);
    await run(`$ctx(${pill(text)})`);
    await waitFor(h.menuItem(item), `${text} menu`);
    await h.closeMenu();
  }
});

test('section menus: hide and show the stashes, and every local branch', async () => {
  await open('Stashes');
  await waitFor(`$t('.side-item', 'menu stash')`, 'stash listed');
  await ctxMenu(head('Stashes'), 'Hide all stashes');
  await x.menu(head('Stashes'), 'Show all stashes');
  await open('Local');
  await ctxMenu(head('Local'), 'Hide local branches');
  await waitFor(`${x.item('experiment')}?.querySelector('button[title="Show in graph"]')`, 'branches hidden');
  await ctxMenu(head('Local'), 'Show local branches');
});

test('several local branches picked: hidden together', async () => {
  await run(`${local('experiment')}.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`);
  await run(`${local('feature/login')}.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`);
  await ctxMenu(local('feature/login'), 'Hide 2 branches');
  await ctxMenu(local('feature/login'), 'Show 2 branches');
});

test('a reflog entry: a branch there, shown in the graph, its SHA copied', async () => {
  await open('Reflog');
  const entry = `$all('[data-test=reflog-item]').at(-1)`;
  await waitFor(entry, 'reflog entries');
  const at = await run(`return ${entry}.title.split('\\n')[0].split(' · ')[1]`);
  await run(`$ctx(${entry})`);
  check((await x.copyFromMenu('Copy commit SHA')).startsWith(at), 'copied SHA');
  await ctxMenu(entry, 'Create branch here');
  await h.prompt(['from-reflog']);
  await toast('from-reflog', 'branch created');
  check(sha('from-reflog').startsWith(at), 'branch at the entry');
  await ctxMenu(entry, 'Show in graph');
});

test('a recovery point: restore its files, a branch at it, then delete it and clean up', async () => {
  await open('Recovery Points');
  const point = `$t('.side-item', 'Before menu test')`;
  await waitFor(point, 'recovery point listed');
  await ctxMenu(point, 'Restore all files');
  await waitFor(`$t('.modal h3', 'Restore files')`, 'restore asked');
  await run(`$click('.modal button', 'Cancel')`);
  await ctxMenu(point, 'Create branch at');
  await waitFor(`$t('.modal h3', 'Create branch at')`, 'branch asked');
  await run(`$click('.modal button', 'Cancel')`);
  await ctxMenu(point, 'Clean up recovery points…');
  await waitFor(`document.querySelector('.modal')`, 'clean up dialog');
  await run(`$click('.modal button', 'Cancel')`);
  await ctxMenu(point, 'Delete recovery point');
  await waitFor(`$t('.modal h3', 'Delete recovery point')`, 'delete asked');
  await run(`$click('.modal button', 'Delete')`);
  await waitFor(`!${point}`, 'recovery point deleted');
});

test('the pull mode chosen in the Fetch menu is used and remembered', async () => {
  // No upstream yet: the pull asks where from.
  await h.clickUntil(`document.querySelector('.tool-caret').click()`, h.menuItem('Pull (rebase)'), 'pull modes');
  await clickMenu('Pull (rebase)');
  await waitFor(`$t('body', 'pull from?')`, 'pull asks for its remote branch');
  await run(
    `$all('.modal button').find((b) => /Cancel|Close/.test(b.textContent))?.click(); $all('.toast').forEach((t) => t.click())`,
  );
  await h.clickUntil(`document.querySelector('.tool-caret').click()`, h.menuItem('✓ Pull (rebase)'), 'rebase ticked');
  await h.closeMenu();
});

test("Gitflow's start menu", async () => {
  await open('Gitflow');
  await run(
    `${head('Gitflow')}.closest('.side-section').querySelector('.side-action, button[title*="Start a feature"]').click()`,
  );
  for (const [item, title] of [
    ['Start Feature', 'Start Feature'],
    ['Start Release', 'Start Release'],
    ['Start Hotfix', 'Start Hotfix'],
    ['Start Support', 'Start Support'],
  ]) {
    if (!(await run(`return !!${h.menuItem(item)}`)))
      await run(
        `${head('Gitflow')}.closest('.side-section').querySelector('button[title*="Start a feature"]').click()`,
      );
    await clickMenu(item);
    await waitFor(`$t('.modal h3', ${JSON.stringify(title)})`, `${title} dialog`);
    await run(`$click('.modal button', 'Cancel')`);
  }
  await run(`${head('Gitflow')}.closest('.side-section').querySelector('button[title*="Start a feature"]').click()`);
  await clickMenu('Save Gitflow Settings…');
  await waitFor(`document.querySelector('.modal')`, 'gitflow settings');
  await run(`$click('.modal button', 'Cancel')`);
});

test('a submodule: update it, open it, edit it, copy its path', async () => {
  await open('Submodules');
  const sub = `$all('.side-item').find((e) => e.title.startsWith('sub @'))`;
  await waitFor(sub, 'submodule listed');
  await ctxMenu(sub, 'Update to recorded commit');
  await toast('Updated sub', 'submodule updated');
  await ctxMenu(sub, 'Update all submodules');
  await toast('Submodules updated', 'all updated');
  check(
    (await x.copyFromMenu.call(null, 'Copy path').catch(async () => {
      await run(`$ctx(${sub})`);
      return x.copyFromMenu('Copy path');
    })) === 'sub',
    'copied path',
  );
  await ctxMenu(sub, 'Edit Submodule');
  await waitFor(
    `document.querySelector('.submodule-panel, [data-test=submodule-panel]') || $t('h2, h3', 'sub')`,
    'submodule panel',
  );
  await ctxMenu(sub, 'Open submodule');
  await waitFor(`$t('.tab.active .tab-name', 'sub')`, 'submodule in a tab');
  await run(`$click('.tab .tab-name', 'demo')`);
  await waitFor(`$t('.tab.active .tab-name', 'demo')`, 'back on demo');
});

test('favorites in the repository picker open their repository', async () => {
  // Star the submodule's repository on the dashboard.
  await h.key('t', { ctrl: true });
  // Not the open repository: its entry in the picker can't be picked. The
  // recent list fills in after the dashboard shows, so wait for that entry.
  const star = `$all('button.star:not(.on)').find((b) => !b.closest('li').querySelector('.recent-open').title.endsWith('/demo'))`;
  await waitFor(star, 'another repository on the dashboard');
  await run(`${star}.click()`);
  await waitFor(`document.querySelector('button.star.on')`, 'starred');
  await run(`$click('.tab .tab-name', 'demo')`);
  await waitFor(`$t('.tab.active .tab-name', 'demo')`, 'back on demo');
  await run(`$all('.tb-picker')[0].click()`);
  await waitFor(`$t('.context-menu .menu-item', 'Favorites')`, 'favorites in the picker');
  const fav = `$all('.context-menu .menu-item').find((b, i, all) => i > 0 && all[i - 1].textContent === 'Favorites')`;
  const name = await run(`return ${fav}.firstChild.textContent`);
  await run(`${fav}.click()`);
  await waitFor(`$t('.tab.active .tab-name', ${JSON.stringify(name)})`, 'the favorite opened');
});
