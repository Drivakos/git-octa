// The toolbar and the window's frame: the branch picker (a remote branch,
// Enter on the first match, Escape and a click elsewhere), the Search button,
// the Preferences button as a toggle, the tabs list button, the narrow left
// panel's rail, a remote-only label double-clicked, and the ahead badge of a
// branch that isn't checked out.
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor } = h;
const x = actionHelpers(h);
const { check } = x;
let demo, origin;
const picker = () => run(`$all('.tb-picker')[1].click()`);

test.beforeAll(async () => {
  ({ demo } = h);
  x.cleanWorkingCopy();
  origin = x.addRemote('origin');
  gitc(demo, 'push', '-q', 'origin', 'experiment:only-there');
  gitc(demo, 'fetch', '-q', 'origin');
  await h.refreshNow();
  await waitFor(x.item('origin/only-there'), 'remote branches read');
});

test('the branch picker: a remote branch, Enter on the first match, Escape and a click elsewhere close it', async () => {
  await picker();
  await waitFor(`$t('.picker-group', 'Remote')`, 'picker open');
  await run(`$all('.picker-list button').find((e) => e.textContent.trim() === 'origin/only-there').click()`);
  await h.until(() => gitc(demo, 'branch', '--show-current') === 'only-there', 'remote branch checked out');
  gitc(demo, 'switch', '-q', h.main);
  await h.refreshNow();
  await picker();
  await run(
    `const i = document.querySelector('.picker input'); $type(i, 'experiment'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`,
  );
  await h.until(() => gitc(demo, 'branch', '--show-current') === 'experiment', 'first match checked out');
  gitc(demo, 'switch', '-q', h.main);
  await h.refreshNow();
  await picker();
  await h.key('Escape');
  await waitFor(`!document.querySelector('.picker')`, 'Escape closes it');
  await picker();
  await run(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
  await waitFor(`!document.querySelector('.picker')`, 'a click elsewhere closes it');
});

test('Search, Preferences and the tabs list from their buttons', async () => {
  await run(`document.querySelector('.tool-btn[aria-label="Search"]').click()`);
  await waitFor(`document.querySelector('.tool-btn[aria-label="Search"][aria-pressed="true"]')`, 'search open');
  await run(`document.querySelector('.tool-btn[aria-label="Search"]').click()`);
  await run(`document.querySelector('.tab-icon-btn[title="Preferences"]').click()`);
  await waitFor(`document.querySelector('.prefs')`, 'Preferences open');
  await run(`document.querySelector('.tab-icon-btn[title="Preferences"]').click()`);
  await waitFor(`!document.querySelector('.prefs')`, 'Preferences closed');
  await run(`$all('.tab-icon-btn').find((b) => b.title.startsWith('Tabs list')).click()`);
  await waitFor(`document.querySelector('.palette-input input')`, 'tabs list');
  await run(
    `document.querySelector('.palette-input input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
  );
  await waitFor(`!document.querySelector('.palette-input input')`, 'tabs list closed');
});

test('the narrow left panel: the rail opens it', async () => {
  await h.key('P', { ctrl: true, shift: true });
  await h.palette('Toggle Left Panel');
  await waitFor(`document.querySelector('.rail-btn.expand')`, 'rail shown');
  await run(`document.querySelector('.rail-btn.expand').click()`);
  await waitFor(`document.querySelector('.side-section')`, 'left panel back');
});

test('graph labels: a remote-only branch checks out on double-click; another branch ahead of its upstream pushes', async () => {
  const pill = (text) =>
    `$all('.graph-row .c-refs .ref-label').find((l) => l.title.split('\\n')[0] === ${JSON.stringify(text)})`;
  gitc(demo, 'branch', '-f', 'lonely', 'HEAD~1');
  gitc(demo, 'push', '-q', 'origin', 'lonely:remote-lonely');
  gitc(demo, 'branch', '-D', 'lonely');
  gitc(demo, 'fetch', '-q', 'origin');
  await h.refreshNow();
  await waitFor(pill('origin/remote-lonely'), 'remote-only label');
  await run(`${pill('origin/remote-lonely')}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await h.until(() => gitc(demo, 'branch', '--show-current') === 'remote-lonely', 'checked out');
  gitc(demo, 'switch', '-q', h.main);
  // Branches that aren't checked out, each alone on its commit: one ahead of
  // its upstream (its badge pushes), one behind (its badge says to check it out).
  const ahead = gitc(demo, 'commit-tree', `${h.main}^{tree}`, '-p', h.main, '-m', 'Ahead one');
  gitc(demo, 'push', '-q', 'origin', `${h.main}:refs/heads/ahead-one`);
  gitc(demo, 'fetch', '-q', 'origin');
  gitc(demo, 'branch', '-f', 'ahead-one', ahead);
  gitc(demo, 'branch', '-u', 'origin/ahead-one', 'ahead-one');
  gitc(demo, 'branch', '-f', 'behind-one', `${h.main}~1`);
  gitc(demo, 'branch', '-u', `origin/${h.main}`, 'behind-one');
  await h.refreshNow();
  const badge = (name) =>
    `$all('.ref-track').find((t) => t.closest('.ref-label')?.title.split('\\n')[0] === ${JSON.stringify(name)})`;
  await waitFor(`${badge('ahead-one')} && ${badge('behind-one')}`, 'badges');
  await run(`${badge('ahead-one')}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await h.until(() => gitc(origin, 'rev-parse', 'ahead-one') === ahead, 'pushed');
  await run(`${badge('behind-one')}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await x.toast('Check out behind-one to pull its changes', 'told to check it out');
  check(true, '');
});
