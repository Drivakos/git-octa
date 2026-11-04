// Drives the redesigned Electron app over the Chrome DevTools protocol.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
const [port, fixture, shotsDir, gitPort] = process.argv.slice(2);
fs.mkdirSync(shotsDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gitc = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();

let page;
for (let i = 0; i < 60 && !page; i++) {
  try {
    page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  } catch {
    // not listening yet
  }
  if (!page) await sleep(500);
}
if (!page) throw new Error('Electron did not expose a page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let nextId = 0;
const pending = new Map();
const errors = [];
ws.addEventListener('message', (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id) {
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  } else if (msg.method === 'Runtime.exceptionThrown')
    errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  else if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type))
    errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
});
const send = (method, params = {}) =>
  new Promise((res) => {
    const id = ++nextId;
    pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
const run = async (body) => {
  const r = await send('Runtime.evaluate', {
    expression: `(async () => { ${body} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.result.exceptionDetails)
    throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text);
  return r.result.result.value;
};
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(shotsDir, `${name}.png`), Buffer.from(r.result.data, 'base64'));
};
const waitFor = async (cond, what, timeout = 15000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await run(`return !!(${cond})`).catch(() => false)) return;
    await sleep(150);
  }
  await shot('FAILED-' + what.replace(/\W+/g, '-'));
  // A hidden or covered window pauses animation frames (run-ui.mjs asks Chromium not to).
  const shown = await run('return document.visibilityState').catch(() => 'unknown');
  throw new Error(`Timed out waiting for: ${what} (page ${shown})`);
};
const key = (k, mods = {}) =>
  run(
    `window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, ctrlKey: ${!!mods.ctrl}, shiftKey: ${!!mods.shift}, bubbles: true }))`,
  );
let step = 0;
const ok = (m) => console.log(`ok ${++step} - ${m}`);
await send('Runtime.enable');
await send('Page.enable');
await run(`
  // A loading skeleton is built from the classes of what it stands in for;
  // a test waiting for content must not find the placeholder.
  const realAll = Document.prototype.querySelectorAll;
  const loaded = (e) => !e.closest('[aria-busy="true"]');
  document.querySelectorAll = (sel) => [...realAll.call(document, sel)].filter(loaded);
  document.querySelector = (sel) => document.querySelectorAll(sel)[0] ?? null;
  window.$all = (sel) => [...document.querySelectorAll(sel)];
  window.$t = (sel, text) => $all(sel).find((e) => e.textContent.includes(text));
  window.$click = (sel, text) => { const e = text ? $t(sel, text) : document.querySelector(sel); if (!e) throw new Error('not found: ' + sel + ' ' + (text ?? '')); e.click(); return true; };
  window.$tool = (label) => { const t = $all('.tool').find((e) => e.querySelector('.tool-label')?.textContent === label); if (!t) throw new Error('no tool ' + label); return t; };
  window.$type = (el, value) => { if (typeof el === 'string') el = document.querySelector(el); const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); };
  window.$prefs = (section) => { if (!document.querySelector('.prefs')) $all('.tab-icon-btn').find((b) => b.title === 'Preferences').click(); return true; };
  window.$select = (el, value) => { if (typeof el === 'string') el = document.querySelector(el); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, value); el.dispatchEvent(new Event('change', { bubbles: true })); };
  window.$enter = (el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  window.$ctx = (el) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 300, clientY: r.top + 10 })); };
  // The app re-reads the working copy every few seconds while its window
  // has focus; a test window in the background must count as focused too.
  document.hasFocus = () => true;
`);

// Everyday basics: tags, remotes, files, folders, search and more.
// Run: node tests/run-ui.mjs basics.e2e.mjs
const demo = path.join(fixture, 'demo');
const main = gitc(demo, 'symbolic-ref', '--short', 'HEAD');
const keyX = (k, { ctrl, shift, alt, code } = {}) =>
  run(
    `window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, code: ${JSON.stringify(code ?? '')}, ctrlKey: ${!!ctrl}, shiftKey: ${!!shift}, altKey: ${!!alt}, bubbles: true }))`,
  );
const menuItem = (text) =>
  `$all('.context-menu button').find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}))`;
const clickMenu = async (text) => {
  await waitFor(menuItem(text), `menu item ${text}`);
  await run(`${menuItem(text)}.click()`);
};
const closeMenu = () =>
  run(
    `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
  );
const prompt = async (values) => {
  await waitFor(`document.querySelector('.modal form')`, 'prompt');
  await run(
    `const f = $all('.modal form input:not([type=checkbox]), .modal form textarea'); ${values.map((v, i) => (v == null ? '' : `$type(f[${i}], ${JSON.stringify(v)});`)).join(' ')}`,
  );
  await run(`$click('.modal button[type=submit]')`);
};
const refreshNow = () => run(`window.dispatchEvent(new Event('focus'))`);
const rowOf = (subject) =>
  `$all('.graph-row').find((r) => r.querySelector('.msg-text')?.textContent.startsWith(${JSON.stringify(subject)}))`;

// --- dashboard ---------------------------------------------------------------
// A second repository in Recent, for the search below (the list is reloaded
// once a repository is opened).
const demo2 = path.join(fixture, 'demo-two');
// By its path: "demo" is also part of "demo-two".
const demoRow = `document.querySelector(${JSON.stringify(`.dash-repo[data-path="${demo}"]`)})`;
execFileSync('git', ['init', '-q', '-b', 'main', demo2]);
await run(`await window.octa.openRepo(${JSON.stringify(demo2)})`);
await waitFor(`${demoRow}?.querySelector('.dash-chip.wip')`, 'dashboard with WIP summary');
await run(`$ctx(${demoRow})`);
await waitFor(
  `${menuItem('Open in a new tab')} && ${menuItem('Fetch repository')} && ${menuItem('Open in terminal')} && ${menuItem('Remove repository')}`,
  'repository row menu',
);
await closeMenu();
await run(`${demoRow}.querySelector('.dash-check').click()`);
await waitFor(
  `$t('.dash-actions button', 'Fetch 1 repository') && $t('.dash-actions button', 'Open 1 repository')`,
  'bulk actions for the checked repository',
);
await run(`${demoRow}.querySelector('.dash-check').click()`);
await run(`$t('.dash-options label', 'Change counts').querySelector('input').click()`);
await waitFor(`!${demoRow}.querySelector('.dash-chip.wip')`, 'WIP summary off');
await run(`$t('.dash-options label', 'Change counts').querySelector('input').click()`);
await run(`${demoRow}.querySelector('.star').click()`);
// macOS shows its own symbols (⌥⌘), the others Ctrl+Alt.
const favKey = process.platform === 'darwin' ? '⌥⌘1' : 'Ctrl+Alt+1';
await waitFor(`${demoRow}?.querySelector('.dash-fav-key')?.textContent === '${favKey}'`, 'favorite shortcut shown');
await run(`$t('.dash-group h3', 'Favorite').click()`);
await waitFor(`!${demoRow}`, 'group collapsed');
await run(`$t('.dash-group h3', 'Favorite').click()`);
await shot('b01-dashboard');
await keyX('1', { ctrl: true, alt: true, code: 'Digit1' });
await waitFor(
  `$all('.graph-scroll .graph-row').length >= 9 && document.querySelector('.tab.active .tab-name')?.textContent === 'demo'`,
  'Ctrl+Alt+1 opens the favorite',
);
ok(
  'dashboard: row menu, check boxes with bulk actions, WIP summary toggle, collapsible groups, Ctrl+Alt+1 opens favorite 1',
);

// The search box is always shown; ↑/↓ move through the results, Enter opens one.
const searchKeyDown = (k) =>
  run(
    `document.querySelector('.dash-search input').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true }))`,
  );
const activeRepo = `document.querySelector('.dash-repo.active')?.dataset.path`;
await key('t', { ctrl: true });
await waitFor(
  `document.activeElement === document.querySelector('.dash-search input') && $t('.dash-repo', 'demo-two')`,
  'search box focused on the new tab',
);
await run(`$type('.dash-search input', 'demo')`);
await waitFor(
  `$all('.dash-repo').length === 2 && ${activeRepo} === ${JSON.stringify(demo)}`,
  'two results, the first picked',
);
await searchKeyDown('ArrowDown');
await waitFor(`${activeRepo} === ${JSON.stringify(demo2)}`, '↓ picks the second result');
await searchKeyDown('ArrowDown');
await waitFor(`${activeRepo} === ${JSON.stringify(demo)}`, '↓ wraps to the first result');
await searchKeyDown('ArrowUp');
await waitFor(`${activeRepo} === ${JSON.stringify(demo2)}`, '↑ wraps to the last result');
await run(`$type('.dash-search input', 'two')`);
await waitFor(
  `$all('.dash-repo').length === 1 && ${activeRepo} === ${JSON.stringify(demo2)}`,
  'narrowed to one result',
);
await searchKeyDown('Enter');
await waitFor(
  `document.querySelector('.tab.active .tab-name')?.textContent === 'demo-two'`,
  'Enter opens the picked repository',
);
await key('w', { ctrl: true });
await waitFor(
  `$all('.tab').length === 1 && document.querySelector('.tab.active .tab-name')?.textContent === 'demo' && ${rowOf('Commit number 3')}`,
  'back to demo',
);
ok(
  'dashboard search: always shown and focused, ↑/↓ move through the results (wrapping), Enter opens the picked repository',
);

// --- tags ------------------------------------------------------------------------
await run(`$ctx(${rowOf('Commit number 3')})`);
await clickMenu('Create tag…');
await prompt(['v0.3']);
await waitFor(
  `$t('.toast, .sb-note', 'Created tag v0.3') && $all('.ref-label .ref-name').some((e) => e.textContent === 'v0.3')`,
  'lightweight tag created',
);
if (gitc(demo, 'cat-file', '-t', 'refs/tags/v0.3') !== 'commit') throw new Error('v0.3 should be lightweight');
await run(`$ctx(${rowOf('Commit number 2')})`);
await clickMenu('Create annotated tag…');
await prompt(['v0.2', 'Second release']);
await waitFor(`$t('.toast, .sb-note', 'annotated tag v0.2')`, 'annotated tag created');
if (gitc(demo, 'tag', '-l', '--format=%(objecttype) %(contents:subject)', 'v0.2') !== 'tag Second release')
  throw new Error('v0.2 should be annotated');
await run(`$click('.side-head', 'Tags')`);
await run(`$ctx($all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === 'v0.3'))`);
await waitFor(
  `${menuItem('Checkout the commit at v0.3')} && ${menuItem('Delete v0.3 locally')} && ${menuItem('Copy tag name')}`,
  'tag menu',
);
await clickMenu('Annotate v0.3');
await prompt(['Annotated later']);
await waitFor(`$t('.toast, .sb-note', 'v0.3 is now an annotated tag')`, 'tag annotated');
if (gitc(demo, 'cat-file', '-t', 'refs/tags/v0.3') !== 'tag') throw new Error('v0.3 should now be annotated');
await run(`$ctx($all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === 'v0.3'))`);
await clickMenu('Hide all tags');
await waitFor(
  `!$all('.ref-label .ref-name').some((e) => e.textContent === 'v0.3') && $t('.side-empty', 'Hidden from the graph')`,
  'tags hidden from the graph',
);
await run(`$ctx($t('.side-head', 'Tags'))`);
await clickMenu('Show all tags');
await waitFor(`$all('.ref-label .ref-name').some((e) => e.textContent === 'v0.3')`, 'tags shown again');
await run(`$ctx($all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === 'v1.0'))`);
await clickMenu('Checkout the commit at v1.0');
await waitFor(`$t('.toast, .sb-note', 'Checked out the commit referenced by v1.0')`, 'tag checked out');
if (gitc(demo, 'rev-parse', 'HEAD') !== gitc(demo, 'rev-parse', 'v1.0^{commit}'))
  throw new Error('HEAD should be at v1.0');
gitc(demo, 'checkout', '-q', main);
await refreshNow();
await shot('b02-tags');
ok(
  'tags: create (lightweight and annotated) from the commit menu, annotate a lightweight tag, hide / show all tags, check out the commit at a tag',
);

// --- Undo brings back a deleted tag (annotated, as it was) and a deleted stash -------
const undoBtn = () =>
  run(
    `$all('.tool').find((e) => e.querySelector('.tool-label')?.textContent === 'Undo').querySelector('.tool-btn').click()`,
  );
const tagObject = gitc(demo, 'rev-parse', 'refs/tags/v0.2');
await run(`$ctx($all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === 'v0.2'))`);
await clickMenu('Delete v0.2 locally');
await run(`$click('.modal button.danger')`);
await waitFor(`$t('.toast, .sb-note', 'Deleted tag v0.2')`, 'tag deleted');
await undoBtn();
await waitFor(`$t('.toast, .sb-note', 'Undid delete tag v0.2')`, 'tag delete undone');
if (gitc(demo, 'rev-parse', 'refs/tags/v0.2') !== tagObject)
  throw new Error('v0.2 not restored as the same tag object');
// A stash made without touching the working copy (it has edits later steps use).
gitc(demo, 'stash', 'store', '-m', 'On main: Kept for undo', gitc(demo, 'stash', 'create'));
const stashSha = gitc(demo, 'rev-parse', 'stash@{0}');
await refreshNow();
const stashItem = `$all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === 'Kept for undo')`;
await waitFor(`$t('.graph-row', 'Kept for undo')`, 'stash in the graph');
if (!(await run(`return !!${stashItem}`))) await run(`$click('.side-head', 'Stashes')`);
await waitFor(stashItem, 'stash listed');
await run(`$ctx(${stashItem})`);
await clickMenu('Delete stash');
await run(`$click('.modal button.danger')`);
await waitFor(`$t('.toast, .sb-note', 'Stash deleted') && !${stashItem}`, 'stash deleted');
await undoBtn();
await waitFor(`$t('.toast, .sb-note', 'Undid delete stash') && ${stashItem}`, 'stash delete undone');
if (gitc(demo, 'rev-parse', 'stash@{0}') !== stashSha) throw new Error('stash not restored');
gitc(demo, 'stash', 'drop', '-q');
await refreshNow();
ok('Undo brings back a deleted tag (the same annotated tag) and a deleted stash');

// --- diff: whitespace, File View, editing ---------------------------------------
await waitFor(`$t('.group-head', 'Unstaged')`, 'WIP panel');
await run(`$click('.graph-row.wip')`).catch(() => {});
await waitFor(`$t('.file-row', 'app.txt')`, 'app.txt listed');
await run(`$click('.file-row', 'app.txt')`);
await waitFor(`$all('.hunk').length === 2 && $t('.hunk-actions button', 'Stage Hunk')`, 'hunks with stage buttons');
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
ok(
  'diff: Ignore Whitespace at Line Ends (no partial staging while on), File View of the whole file, Edit This File and save with Ctrl+S',
);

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
await run(`$all('.palette-item').find((b) => b.querySelector('.palette-label').textContent === 'Create File').click()`);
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
ok(
  'folder menu in the tree view (stage / unstage folder), file menu: show in folder, copy contents, delete file; Create File opens it for editing',
);

// --- tabs ------------------------------------------------------------------------
await key('t', { ctrl: true });
await waitFor(`$all('.tab').length === 2`, 'second tab');
await run(`$ctx($all('.tab')[0])`);
await waitFor(`${menuItem('Close tabs to the right')} && ${menuItem('Reopen Closed Tab')}`, 'tab menu');
await clickMenu('Close other tabs');
await waitFor(
  `$all('.tab').length === 1 && document.querySelector('.tab.active .tab-name')?.textContent === 'demo'`,
  'other tabs closed',
);
await run(`$ctx($all('.tab')[0])`);
await clickMenu('Rename tab');
await prompt(['Demo Alias']);
await waitFor(`document.querySelector('.tab.active .tab-name')?.textContent === 'Demo Alias'`, 'tab renamed');
await keyX('A', { ctrl: true, shift: true });
await waitFor(
  `document.querySelector('.palette-input input')?.placeholder === 'Search Tabs' && $t('.palette-item', 'Demo Alias')`,
  'tabs list',
);
await run(
  `document.querySelector('.palette-input input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
);
await waitFor(`!document.querySelector('.palette')`, 'palette closed');
await run(`$ctx($all('.tab')[0])`);
await clickMenu('Rename tab');
await prompt(['']);
await waitFor(`document.querySelector('.tab.active .tab-name')?.textContent === 'demo'`, 'alias cleared');
ok('tabs: Close other tabs / Close tabs to the right, Rename tab (repository alias), tabs list (Ctrl+Shift+A)');

// --- keyboard ----------------------------------------------------------------------
await run(`document.activeElement?.blur()`);
await keyX('k', { ctrl: true });
await waitFor(`document.querySelector('.main.no-details')`, 'details panel hidden');
await keyX('k', { ctrl: true });
await waitFor(`!document.querySelector('.main.no-details')`, 'details panel back');
// Press again until it sticks: the first press right after the details panel
// comes back can lose its selection (seen on macOS).
for (let i = 0; i < 10 && !(await run(`return !!$t('.commit-subject', 'Commit number 1')`)); i++) {
  await keyX('End', { ctrl: true });
  await sleep(300);
}
await waitFor(`$t('.commit-subject', 'Commit number 1')`, 'Ctrl+End selects the last commit');
await keyX('ArrowUp', { shift: true });
await waitFor(`$t('.commit-subject', 'Commit number 2')`, 'Shift+Up selects the child');
await keyX('ArrowDown', { shift: true });
await waitFor(`$t('.commit-subject', 'Commit number 1')`, 'Shift+Down selects the parent');
await keyX('Home', { ctrl: true });
await waitFor(
  `!document.querySelector('.commit-subject') && document.querySelector('.wip-panel')`,
  'Ctrl+Home selects the WIP row',
);
fs.writeFileSync(path.join(demo, 'skey.txt'), 's\n');
await refreshNow();
await waitFor(`$t('.file-row', 'skey.txt')`, 'skey listed');
await run(`$click('.file-row', 'skey.txt')`);
await waitFor(`document.querySelector('.diff-view')`, 'diff open');
await run(`document.activeElement?.blur()`);
await keyX('s');
await waitFor(`$t('.group-head', 'Staged (1)')`, 'S stages the open file');
await run(`$click('.file-row', 'skey.txt')`);
await waitFor(`$t('.diff-view .pill', 'Staged')`, 'staged diff open');
await run(`document.activeElement?.blur()`);
await keyX('u');
await waitFor(`$t('.group-head', 'Staged (0)')`, 'U unstages it');
await run(`document.querySelector('.diff-view .icon-btn[title="Close (Esc)"]')?.click()`);
await run(`$type('.summary', 'Commit everything at once')`);
await run(
  `document.querySelector('.summary').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true, bubbles: true }))`,
);
await waitFor(
  `$all('.graph-scroll .msg-text')[0]?.textContent === 'Commit everything at once'`,
  'stage all and commit',
);
if (gitc(demo, 'status', '--porcelain'))
  throw new Error('everything should be committed: ' + gitc(demo, 'status', '--porcelain'));
ok(
  'keyboard: Ctrl+K details panel, Ctrl+Home / Ctrl+End, Shift+Up / Down along the line, S / U stage and unstage the open file, Ctrl+Shift+Enter stages all and commits',
);

// --- search over the whole history ---------------------------------------------
gitc(demo, 'commit', '-q', '--allow-empty', '-m', 'Plain subject', '-m', 'The body has a haystackword in it');
await refreshNow();
await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent.startsWith('Plain subject')`, 'new commit');
await key('f', { ctrl: true });
await waitFor(`document.querySelector('.search-bar input')`, 'search bar');
await run(`$type('.search-bar input', 'haystackword')`);
await waitFor(`$t('.search-bar .muted', '1 of 1')`, 'found by its body');
await waitFor(`$t('.commit-subject', 'Plain subject')`, 'the only match is selected without Enter');
await run(`$click('.search-bar button[title="Close (Esc)"]')`);
ok('commit search looks through whole messages (bodies too) across the history; a single match is selected at once');

// --- left panel: branches, pin, remotes, submodules, worktrees -------------------
const sideItem = (name) =>
  `$all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === ${JSON.stringify(name)})`;
await run(`${sideItem('experiment')}.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`);
await run(`${sideItem('login')}.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`);
await waitFor(`$t('.picked-bar', '2 branches selected')`, 'two branches picked');
await run(`$ctx(${sideItem('experiment')})`);
await waitFor(
  `${menuItem('Delete 2 local branches')} && ${menuItem('Hide 2 branches')} && ${menuItem('Focus 2 branches')}`,
  'multi-branch menu',
);
await clickMenu('Hide 2 branches');
await waitFor(`!$all('.ref-label .ref-name').some((e) => e.textContent === 'experiment')`, 'two branches hidden');
await run(`$ctx(${sideItem('experiment')})`);
await clickMenu('Show 2 branches');
await waitFor(`$all('.ref-label .ref-name').some((e) => e.textContent === 'experiment')`, 'shown again');
await run(`$click('.picked-bar button', 'Clear')`);
await run(`$ctx($all('.side-item.folder').find((e) => e.textContent.includes('feature')))`);
await waitFor(menuItem('Delete 1 branch in folder "feature"'), 'branch folder menu');
await closeMenu();
await run(`$ctx(${sideItem('experiment')})`);
await clickMenu('Pin to Left');
await waitFor(`document.querySelector('.header-pin')`, 'pinned');
await run(`document.querySelector('.header-pin').click()`);
await waitFor(`$t('.commit-subject', 'Experiment')`, 'jump to pinned branch');
await shot('b04-pinned');
await run(`$ctx(${sideItem('experiment')})`);
await clickMenu('Unpin from Left');
await waitFor(`!document.querySelector('.header-pin')`, 'unpinned');

await run(`$t('.side-head', 'Remote').querySelector('.side-action').click()`);
await prompt(['mirror', path.join(fixture, 'private.git'), '/push/only.git']);
await waitFor(`$t('.toast, .sb-note', 'Added remote mirror')`, 'remote added');
if (gitc(demo, 'config', 'remote.mirror.pushurl') !== '/push/only.git') throw new Error('push URL not set');
await run(`$ctx($all('.side-item.group').find((e) => e.textContent.includes('mirror')))`);
await clickMenu('Edit mirror');
await waitFor(`$all('.modal form input')[1]?.value === '/push/only.git'`, 'edit shows the push URL');
await prompt([null, '']);
await waitFor(`$t('.toast, .sb-note', 'mirror now points to')`, 'push URL cleared');
if (gitc(demo, 'config', '--get-regexp', '^remote\\.mirror\\.').includes('pushurl'))
  throw new Error('push URL should be gone');

await run(`$t('.side-head', 'Worktrees').querySelector('.side-action').click()`);
await waitFor(`$t('.modal h3', 'Create worktree from')`, 'add worktree dialog');
await run(`$click('.modal button', 'Cancel')`);
execFileSync('git', [
  'config',
  '--file',
  path.join(path.dirname(shotsDir), 'gitconfig'),
  'protocol.file.allow',
  'always',
]);
await run(`$t('.side-head', 'Submodules').querySelector('.side-action').click()`);
await prompt([path.join(fixture, 'private.git'), 'libs/private']);
await waitFor(
  `$t('.toast, .sb-note', 'Submodule Added') && $t('.side-item', 'libs/private')`,
  'submodule added',
  30000,
);
ok(
  'left panel: pick several branches (hide / show / delete N), branch folder menu, Pin to Left and jump to it, remote with a separate push URL, + for worktrees and submodules',
);

// --- interactive rebase keys and the merge editor's Ctrl+S ------------------------
gitc(demo, 'switch', '-q', '-c', 'irb');
for (const n of ['r1', 'r2']) {
  fs.writeFileSync(path.join(demo, `${n}.txt`), n);
  gitc(demo, 'add', `${n}.txt`);
  gitc(demo, 'commit', '-qm', n);
}
await refreshNow();
await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'r2'`, 'rebase branch');
await run(`$ctx(${rowOf('Plain subject')})`);
await clickMenu('Interactive rebase: the');
await waitFor(`document.querySelector('.rebase-editor')`, 'rebase editor');
await run(
  `document.querySelector('.rebase-editor').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`,
);
await run(
  `document.querySelector('.rebase-editor').dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true }))`,
);
await waitFor(
  `$all('.rebase-row')[1]?.classList.contains('drop') && $all('.rebase-row select')[1].value === 'drop'`,
  'D drops the selected commit',
);
await run(`$click('.modal button', 'Start Rebase')`);
await waitFor(`$t('.toast, .sb-note', 'Rebased irb')`, 'rebased');
if (gitc(demo, 'log', '--format=%s', '-2') !== 'r2\nPlain subject')
  throw new Error('r1 should be dropped: ' + gitc(demo, 'log', '--format=%s', '-2'));
ok('interactive rebase: arrow keys pick the row, D drops it');

// --- tenth round (T45–T48): syntax highlighting, Revert Hunk, Expand / Collapse All, detached HEAD ---
const js = (a, b) =>
  [
    '// greeting',
    `const top = '${a}';`,
    ...Array.from({ length: 20 }, (_, i) => `let v${i} = ${i};`),
    `function bottom() { return '${b}'; }`,
    '',
  ].join('\n');
fs.mkdirSync(path.join(demo, 'web'), { recursive: true });
fs.writeFileSync(path.join(demo, 'web', 'hello.js'), js('a', 'b'));
gitc(demo, 'add', 'web/hello.js');
gitc(demo, 'commit', '-qm', 'Add hello.js');
fs.writeFileSync(path.join(demo, 'web', 'hello.js'), js('A', 'B'));
gitc(demo, 'commit', '-qam', 'Change hello.js');
await refreshNow();
await waitFor(rowOf('Change hello.js'), 'hello.js commit');
await run(`${rowOf('Change hello.js')}.click()`);
await waitFor(`$t('.file-row', 'hello.js')`, 'hello.js in the commit');
await run(`$click('.file-row', 'hello.js')`);
await waitFor(
  `$all('.hunk').length === 2 && document.querySelector('.diff-view .code .hljs-keyword') && $all('[data-test=revert-hunk]').length === 2`,
  'coloured commit diff with Revert Hunk',
);
await shot('b05-syntax');
await key('P', { ctrl: true, shift: true });
await waitFor(`document.querySelector('.palette')`, 'palette');
await run(`$type('.palette-input input', 'Syntax High')`);
await run(
  `$all('.palette-item').find((b) => b.querySelector('.palette-label').textContent === 'Syntax Highlighting On/Off').click()`,
);
await waitFor(
  `$all('.hunk').length === 2 && !document.querySelector('.diff-view .code .hljs-keyword')`,
  'highlighting off',
);
await key('P', { ctrl: true, shift: true });
await waitFor(`document.querySelector('.palette')`, 'palette');
await run(`$type('.palette-input input', 'Syntax High')`);
await run(
  `$all('.palette-item').find((b) => b.querySelector('.palette-label').textContent === 'Syntax Highlighting On/Off').click()`,
);
await waitFor(`document.querySelector('.diff-view .code .hljs-keyword')`, 'highlighting on again');
ok('syntax highlighting in a commit diff, toggled from the command palette');

await run(`$all('[data-test=revert-hunk]')[1].click()`);
await waitFor(`$t('.toast, .sb-note', 'Hunk reverted in the working copy')`, 'hunk reverted');
if (fs.readFileSync(path.join(demo, 'web', 'hello.js'), 'utf8') !== js('A', 'b'))
  throw new Error('only the second hunk should be reverted');
gitc(demo, 'checkout', '--', 'web/hello.js');
ok('Revert Hunk on a commit diff undoes just that hunk in the working copy');

await run(`$click('.seg button', 'Tree')`);
await waitFor(
  `$t('[data-test=tree-toggle-all]', 'Collapse All') && $t('.file-row', 'hello.js')`,
  'tree with Collapse All',
);
await run(`$click('[data-test=tree-toggle-all]')`);
await waitFor(
  `$t('[data-test=tree-toggle-all]', 'Expand All') && !$t('.file-row', 'hello.js')`,
  'all folders collapsed',
);
await run(`$click('[data-test=tree-toggle-all]')`);
await waitFor(
  `$t('[data-test=tree-toggle-all]', 'Collapse All') && $t('.file-row', 'hello.js')`,
  'all folders expanded',
);
await run(`$click('.seg button', 'Path')`);
await run(`document.querySelector('.diff-view .icon-btn[title="Close (Esc)"]').click()`);
ok('tree view: Collapse All / Expand All');

gitc(demo, 'checkout', '-q', '--detach');
await refreshNow();
await run(`$click('.graph-row.wip')`);
await waitFor(
  `document.querySelector('[data-test=detached-warning]') && $tool('Pull').querySelector('.tool-btn').disabled && $tool('Push').querySelector('.tool-btn').disabled`,
  'detached HEAD warning, push and pull off',
);
if (
  (await run(`return $tool('Pull').querySelector('.tool-btn').title`)) !==
  'Pull is not available when in a detached HEAD state'
)
  throw new Error('pull tooltip');
if (await run(`return $tool('Pull').querySelector('.tool-caret').disabled`))
  throw new Error('the pull menu (Fetch All) should stay available');
gitc(demo, 'checkout', '-q', 'irb');
gitc(demo, 'push', '-q', '-u', 'mirror', 'irb');
await refreshNow();
await waitFor(
  `!document.querySelector('[data-test=detached-warning]') && !$tool('Pull').querySelector('.tool-btn').disabled`,
  'back on a branch',
);
await run(`$tool('Pull').querySelector('.tool-btn').click()`);
await waitFor(`$t('.toast, .sb-note', 'Pull complete')`, 'toolbar Pull pulls');
ok(
  'detached HEAD: warning in the commit panel, Push and Pull disabled with tooltips (pull menu kept); the toolbar Pull button pulls',
);

// --- T49: Changes column, compact layout, row highlight and faded labels ---
const headRow = `$all('.graph-row').find((r) => r.querySelector('.c-refs .ref-label.current'))`;
const columnsMenu = async (item) => {
  const find = `$all('.context-menu button').find((b) => b.textContent.replace(/^[✓\\s]+/, '').startsWith(${JSON.stringify(item)}))`;
  await run(`$click('.header-gear')`);
  await waitFor(find, `columns menu ${item}`);
  await run(`${find}.click()`);
};
await columnsMenu('Changes');
await waitFor(`${headRow}?.querySelector('.c-changes .changes-files')`, 'changes column filled');
{
  const lines = gitc(demo, 'diff', '--numstat', 'HEAD^', 'HEAD')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'));
  const sum = (i) => lines.reduce((n, l) => n + (Number(l[i]) || 0), 0);
  const want = [`${lines.length} files changed`, sum(0) && `${sum(0)} lines added`, sum(1) && `${sum(1)} lines deleted`]
    .filter(Boolean)
    .join(', ');
  const got = await run(`return ${headRow}.querySelector('.c-changes').title`);
  if (got !== want) throw new Error(`changes tooltip: ${got} (expected ${want})`);
}
await shot('b07-changes-column');
const graphW = () => run(`return document.querySelector('.graph-header .c-graph').getBoundingClientRect().width`);
const wide = await graphW();
await columnsMenu('Slim Graph Column');
await waitFor(
  `document.querySelector('.graph-header .c-graph').getBoundingClientRect().width < ${wide}`,
  'narrower graph column',
);
await columnsMenu('Slim Graph Column');
await waitFor(
  `document.querySelector('.graph-header .c-graph').getBoundingClientRect().width === ${wide}`,
  'graph column back',
);
await columnsMenu('Switch to compact columns');
await waitFor(
  `document.querySelector('.ref-label.icon-only') && document.querySelector('.c-author.compact .avatar, .c-author.compact img, .c-author.compact span') && document.querySelector('.graph-header .c-sha') && document.querySelector('.graph-header .c-date')`,
  'compact layout',
);
await shot('b08-compact-layout');
await columnsMenu('Restore default columns');
await waitFor(
  `!document.querySelector('.ref-label.icon-only') && !document.querySelector('.graph-header .c-changes') && !document.querySelector('.graph-header .c-sha')`,
  'default layout',
);
ok("graph columns: Changes column with the commit's numbers, Slim Graph Column, reset to compact and default layouts");

// Hovering the current branch's label dims rows of other branches.
await run(
  `${headRow}.querySelector('.c-refs .ref-label.current').dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))`,
);
await waitFor(
  `document.querySelector('.graph-row.ref-dim') && !${headRow}.classList.contains('ref-dim')`,
  'other branches dimmed',
);
await shot('b09-branch-highlight');
await run(
  `${headRow}.querySelector('.c-refs .ref-label.current').dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))`,
);
await waitFor(`!document.querySelector('.graph-row.ref-dim')`, 'highlight cleared');
// A commit without labels shows its branch's label, faded, once selected.
// Not one under the real mouse pointer (a desktop run) or already selected.
const plain = `$all('.graph-row').find((r) => r.querySelector('.faded-refs') && !r.matches(':hover, .show-faded'))`;
await waitFor(plain, 'a commit with a faded label');
if ((await run(`return getComputedStyle(${plain}.querySelector('.faded-refs')).display`)) !== 'none')
  throw new Error('faded label shown before hover or select');
await run(`${plain}.click()`);
await waitFor(
  `$all('.graph-row.selected .faded-refs').some((g) => getComputedStyle(g).display === 'flex' && g.querySelector('.ref-label.faded .ref-name'))`,
  'faded label on the selected commit',
);
await shot('b10-faded-label');
await run(`$prefs()`);
await waitFor(`$all('.pref-nav').find((b) => b.textContent.trim() === 'UI Customization')`, 'preferences');
await run(`$all('.pref-nav').find((b) => b.textContent.trim() === 'UI Customization').click()`);
await waitFor(`document.querySelector('[data-test=faded-refs]')`, 'UI preferences');
await run(
  `document.querySelector('[data-test=faded-refs]').click(); document.querySelector('[data-test=highlight-rows]').click()`,
);
await run(`$click('.pref-exit')`);
await waitFor(`!document.querySelector('.prefs') && !document.querySelector('.faded-refs')`, 'faded labels off');
await run(
  `${headRow}.querySelector('.c-refs .ref-label.current').dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))`,
);
await sleep(300);
if (await run(`return !!document.querySelector('.graph-row.ref-dim')`)) throw new Error('row highlight should be off');
await run(
  `${headRow}.querySelector('.c-refs .ref-label.current').dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))`,
);
ok(
  "hovering a branch label dims other branches' rows; a selected commit shows its branch as a faded label; both can be turned off",
);

// --- T50: Auto-Focus Branches ---
const autoFocusList = () =>
  run(`return (await window.octa.git('autoFocusBranches', ${JSON.stringify(demo)}, null)).data`);
// Every branch label in the graph is one Auto-Focus Branches picked.
const labelsPicked = async () => {
  const want = (await autoFocusList()).map((r) => r.replace(/^refs\/(heads|remotes)\//, ''));
  const names = await run(
    `return $all('.graph-row .c-refs > .ref-label:not(.tag) .ref-name').map((e) => e.textContent)`,
  );
  return (
    names.length > 0 && names.every((n) => want.includes(n)) && want.every((n) => n.includes('/') || names.includes(n))
  );
};
const autoFocusOn = `$t('.viewing', 'Auto-Focus')`;
await columnsMenu('Auto-Focus Branches');
await waitFor(autoFocusOn, 'Auto-Focus Branches on');
for (let i = 0; i < 40 && !(await labelsPicked()); i++) await sleep(250);
if (!(await labelsPicked())) throw new Error('graph labels should be the picked branches');
await shot('b11-auto-focus-branches');
gitc(demo, 'checkout', '-q', 'main');
await refreshNow();
await waitFor(
  `${autoFocusOn} && $t('.graph-row .c-refs .ref-label.current', 'main')`,
  'Auto-Focus Branches follow HEAD',
);
for (let i = 0; i < 40 && !(await labelsPicked()); i++) await sleep(250);
if (!(await labelsPicked())) throw new Error('picked branches after switching');
const eyeOf = (name) =>
  `$all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === ${JSON.stringify(name)} && e.querySelector('.ref-view button:not(:disabled)'))`;
await run(`${eyeOf('experiment')}.querySelector('.ref-view button').click()`);
await waitFor(`!${autoFocusOn} && $t('.viewing', 'Focused')`, 'a manual change turns Auto-Focus Branches off');
await run(`$prefs()`);
await waitFor(`$all('.pref-nav').find((b) => b.textContent.trim() === 'UI Customization')`, 'preferences');
await run(`$all('.pref-nav').find((b) => b.textContent.trim() === 'UI Customization').click()`);
await waitFor(
  `document.querySelector('[data-test=branch-visibility]')?.value === 'all'`,
  'branch visibility shows All',
);
await run(`$select('[data-test=branch-visibility]', 'auto')`);
await run(`$click('.pref-exit')`);
await waitFor(autoFocusOn, 'Auto-Focus Branches on from Preferences');
await run(`$click('.viewing .show-all')`);
await waitFor(`$t('.viewing', 'Viewing') && !$t('.viewing', 'Focused')`, 'Turn Off shows every branch');
gitc(demo, 'checkout', '-q', 'irb');
await refreshNow();
await waitFor(`$t('.graph-row .c-refs .ref-label.current', 'irb')`, 'back on irb');
ok(
  'Auto-Focus Branches: the graph shows the branch, its upstream and base, follows HEAD, stops on a manual change; toggled from the column menu, Preferences and Turn Off',
);

// --- T51: the Init form, locally and on GitHub ---
{
  const created = [];
  const gh = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const json = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'POST' && req.url === '/user/repos') {
      const body = JSON.parse(raw);
      created.push(body);
      gitc(fixture, 'init', '-q', '--bare', `${body.name}.git`);
      return json(201, {
        html_url: `https://github.com/ada/${body.name}`,
        clone_url: `http://127.0.0.1:${gitPort}/${body.name}.git`,
        full_name: `ada/${body.name}`,
      });
    }
    if (req.url === '/gitignore/templates') return json(200, ['Node', 'Python']);
    if (req.url === '/gitignore/templates/Node') return json(200, { name: 'Node', source: 'node_modules/\n' });
    if (req.url.startsWith('/licenses?'))
      return json(200, [
        { key: 'mit', name: 'MIT License' },
        { key: 'apache-2.0', name: 'Apache License 2.0' },
      ]);
    if (req.url === '/licenses/mit')
      return json(200, { key: 'mit', body: 'MIT License\n\nCopyright (c) [year] [fullname]\n' });
    if (req.url === '/user') return json(200, { login: 'ada' });
    if (req.url.startsWith('/user/orgs')) return json(200, [{ login: 'octa-org' }]);
    json(404, { message: 'Not Found' });
  });
  await new Promise((r) => gh.listen(9473, '127.0.0.1', r));
  const openInit = async () => {
    await run(`$all('.tb-picker')[0].click()`);
    await run(`$click('.context-menu button', 'Init repository')`);
    await waitFor(
      `$t('.modal h3', 'Initialize a repository') && document.querySelector('[data-test=init-gitignore] option[value=Node]')`,
      'init dialog with templates',
    );
  };
  await openInit();
  await run(`
    $type('[data-test=init-name]', 'fresh');
    $type($t('.modal .field', 'Initialize in').querySelector('input'), ${JSON.stringify(fixture)});
    $type('[data-test=init-branch]', 'trunk');
    $select('[data-test=init-gitignore]', 'Node');
    $select('[data-test=init-license]', 'mit');
  `);
  await shot('b12-init-dialog');
  await run(`$click('[data-test=init-create]')`);
  const fresh = path.join(fixture, 'fresh');
  await waitFor(
    `$t('.tab.active .tab-name', 'fresh') && $t('.graph-row .msg-text', 'Initial commit')`,
    'new repository open',
  );
  if (gitc(fresh, 'branch', '--show-current') !== 'trunk') throw new Error('default branch');
  if (gitc(fresh, 'ls-files') !== '.gitignore\nLICENSE.md\nREADME.md') throw new Error('initial files');
  if (
    fs.readFileSync(path.join(fresh, 'LICENSE.md'), 'utf8') !==
    `MIT License\n\nCopyright (c) ${new Date().getFullYear()} Ada Lovelace\n`
  )
    throw new Error('license filled in');
  ok(
    'Init form: name, folder, default branch, .gitignore and license templates; README / LICENSE.md / .gitignore committed as "Initial commit"',
  );

  // On GitHub: created there, cloned here, first commit pushed (the saved
  // token answers the HTTPS login).
  await run(`await window.octa.hostingSetToken('github', 'gho_octatest')`);
  await openInit();
  await run(`document.querySelector('[data-test=init-github]').click()`);
  await waitFor(
    `document.querySelector('[data-test=init-owner] option[value=octa-org]') && document.querySelector('[data-test=init-owner]').value === 'ada'`,
    'GitHub accounts',
  );
  await run(`
    $type('[data-test=init-name]', 'made-on-github');
    $type($t('.modal .field', 'Clone into').querySelector('input'), ${JSON.stringify(fixture)});
  `);
  await waitFor(
    `$t('[data-test=init-create]', 'Create and Clone') && !document.querySelector('[data-test=init-create]').disabled`,
    'create and clone',
  );
  await run(`$click('[data-test=init-create]')`);
  await waitFor(
    `$t('.tab.active .tab-name', 'made-on-github') && $t('.graph-row .msg-text', 'Initial commit')`,
    'GitHub repository cloned',
  );
  await waitFor(`$t('.toast, .sb-note', 'Created ada/made-on-github on GitHub')`, 'created toast');
  if (created.length !== 1 || created[0].private !== true || created[0].name !== 'made-on-github')
    throw new Error(`create request: ${JSON.stringify(created)}`);
  if (gitc(path.join(fixture, 'made-on-github.git'), 'log', '--format=%s', 'main') !== 'Initial commit')
    throw new Error('first commit pushed to main');
  if (gitc(path.join(fixture, 'made-on-github'), 'rev-parse', '--abbrev-ref', '@{upstream}') !== 'origin/main')
    throw new Error('upstream set');
  ok(
    'Init on GitHub: account and organizations, private repository created, cloned, first commit pushed with its upstream',
  );

  await run(`await window.octa.hostingSetToken('github', '')`);
  gh.close();
  await run(`$all('.tab').find((t) => t.querySelector('.tab-name').textContent === 'demo').click()`);
  await waitFor(
    `$t('.tab.active .tab-name', 'demo') && document.querySelector('.graph-row .ref-label.current')`,
    'back on demo',
  );
}

// --- T52: Clone one branch, since a date, with custom flags ---
await run(`$all('.tb-picker')[0].click()`);
await run(`$click('.context-menu button', 'Clone repository')`);
await waitFor(`$t('.modal h3', 'Clone a repository')`, 'clone dialog');
await run(
  `const i = $all('.modal input'); $type(i[0], 'file://${demo}'); $type(i[1], ${JSON.stringify(fixture)}); $type(i[2], 'shallow-since');`,
);
await run(`document.querySelector('[data-test=clone-shallow]').click()`);
await waitFor(`document.querySelector('[data-test=clone-branch]')`, 'shallow section');
await run(
  `$type('[data-test=clone-branch]', 'experiment'); document.querySelector('[data-test=clone-by-since]').click()`,
);
await waitFor(`document.querySelector('[data-test=clone-since]')`, 'since date field');
await run(`$type('[data-test=clone-since]', '2020-02-30')`);
await waitFor(
  `$t('.modal .warn-text', 'YYYY-MM-DD') && $t('.modal button.primary', 'Clone').disabled`,
  'invalid date refused',
);
await run(`$type('[data-test=clone-since]', '2999-01-01')`);
await waitFor(`$t('.modal .warn-text', 'future')`, 'future date refused');
await run(`$type('[data-test=clone-since]', '2000-01-01'); $type('[data-test=clone-flags]', '--origin up')`);
await shot('b13-clone-shallow');
await run(`$click('.modal button.primary', 'Clone')`);
await waitFor(
  `$t('.tab.active .tab-name', 'shallow-since') && document.querySelector('.graph-row .ref-label.current')`,
  'cloned repository open',
);
{
  const c = path.join(fixture, 'shallow-since');
  if (gitc(c, 'branch', '--show-current') !== 'experiment') throw new Error('cloned branch');
  if (gitc(c, 'for-each-ref', '--format=%(refname)', 'refs/remotes') !== 'refs/remotes/up/experiment')
    throw new Error('single branch from "up"');
}
await run(`$all('.tab').find((t) => t.querySelector('.tab-name').textContent === 'demo').click()`);
await waitFor(
  `$t('.tab.active .tab-name', 'demo') && document.querySelector('.graph-row .ref-label.current')`,
  'back on demo',
);
ok('clone: Shallow Clone with Branch to clone, Since date (invalid and future dates refused) and custom flags');

// --- T53: the editor and the file on disk ---
{
  const readme = path.join(demo, 'README.md');
  const choose = async (label) => {
    await waitFor(
      `$all('.modal .dialog-actions button').find((b) => b.textContent === ${JSON.stringify(label)})`,
      `dialog button ${label}`,
    );
    await run(`$all('.modal .dialog-actions button').find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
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
  await run(`${row}.querySelector('.file-action.green').click()`);
  await waitFor(`$t('.modal .dialog-msg', 'edits that are not saved yet')`, 'save before staging asked');
  await choose('Stage the saved version');
  for (let i = 0; i < 40 && gitc(demo, 'show', ':README.md') !== 'mine'; i++) await sleep(150);
  if (gitc(demo, 'show', ':README.md') !== 'mine') throw new Error('stages the saved file only');
  gitc(demo, 'reset', '-q', '--', 'README.md');
  await refreshNow();
  await openEditor('saved by staging\n');
  await run(`${row}.querySelector('.file-action.green').click()`);
  await choose('Save and stage');
  for (let i = 0; i < 40 && gitc(demo, 'show', ':README.md') !== 'saved by staging'; i++) await sleep(150);
  if (gitc(demo, 'show', ':README.md') !== 'saved by staging') throw new Error('saves, then stages');
  gitc(demo, 'reset', '-q', '--', 'README.md');
  gitc(demo, 'checkout', '--', 'README.md');
  await refreshNow();
  await run(`document.querySelector('.diff-view .icon-btn[title="Close (Esc)"]')?.click()`);
}
ok(
  'editor: a file changed on disk since editing started asks to overwrite or discard; staging with unsaved edits asks to save first or stage what is saved',
);

// --- T54: the submodule panel ---
{
  const chooseBtn = async (label) => {
    const b = `$all('.modal .dialog-actions button').find((b) => b.textContent === ${JSON.stringify(label)})`;
    await waitFor(b, `dialog button ${label}`);
    await run(`${b}.click()`);
  };
  gitc(demo, 'submodule', 'add', '-q', path.join(fixture, 'fresh'), 'deps/fresh');
  await refreshNow();
  const item = `$all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === 'deps/fresh')`;
  const subHead = `$all('.side-head').find((h) => h.querySelector('.side-title')?.textContent === 'Submodules')`;
  await waitFor(subHead, 'submodules section');
  if (!(await run(`return ${subHead}.parentElement.classList.contains('open')`))) await run(`${subHead}.click()`);
  await waitFor(item, 'submodule listed');
  await run(`${item}.click()`);
  const statusText = `(document.querySelector('[data-test=submodule-status]')?.textContent ?? '')`;
  const smUrl = gitc(demo, 'config', '-f', '.gitmodules', 'submodule.deps/fresh.url');
  await waitFor(
    `${statusText}.includes('Added and initialized. Commit to record it') && document.querySelector('[data-test=submodule-url]').value === ${JSON.stringify(smUrl)}`,
    'new submodule panel',
  );
  await shot('b15-submodule-new');
  await run(`$click('[data-test=submodule-panel] button', 'Commit Changes')`);
  await waitFor(
    `$t('.toast, .sb-note', 'Committed deps/fresh') && ${statusText}.includes('in-sync with your repository (demo)')`,
    'submodule committed',
  );
  if (gitc(demo, 'log', '-1', '--format=%B') !== 'Added submodule deps/fresh')
    throw new Error('submodule commit message');
  fs.writeFileSync(path.join(demo, 'deps/fresh/junk.txt'), 'junk\n');
  await refreshNow();
  await run(`document.querySelector('[data-test=submodule-panel] .icon-btn[title=Refresh]').click()`);
  await waitFor(`${statusText}.includes('This submodule has uncommitted changes')`, 'dirty submodule');
  await run(`$click('[data-test=submodule-panel] button', 'Discard Changes in Submodule')`);
  await chooseBtn('Discard');
  await waitFor(
    `$t('.toast, .sb-note', 'Discarded changes in deps/fresh') && ${statusText}.includes('in-sync')`,
    'discarded',
  );
  if (fs.existsSync(path.join(demo, 'deps/fresh/junk.txt'))) throw new Error('untracked file left');
  await run(
    `$type('[data-test=submodule-url]', 'https://example.com/fresh.git'); $click('[data-test=submodule-panel] button', 'Save')`,
  );
  await waitFor(`$t('.toast, .sb-note', 'deps/fresh now points to https://example.com/fresh.git')`, 'URL saved');
  if (gitc(demo, 'config', '-f', '.gitmodules', 'submodule.deps/fresh.url') !== 'https://example.com/fresh.git')
    throw new Error('url in .gitmodules');
  gitc(demo, 'commit', '-qam', 'url');
  await run(`$click('[data-test=submodule-panel] button', 'Remove submodule')`);
  await chooseBtn('Delete and Commit');
  await waitFor(
    `$t('.toast, .sb-note', 'Deleted deps/fresh') && !${item} && !document.querySelector('[data-test=submodule-panel]')`,
    'submodule deleted',
  );
  if (
    gitc(demo, 'log', '-1', '--format=%s') !== 'Removed submodule deps/fresh' ||
    fs.existsSync(path.join(demo, 'deps/fresh'))
  )
    throw new Error('deleted and committed');
}
ok('submodule panel: status line, commit the new submodule, discard its changes, edit its URL, delete and commit');

// --- T55: worktree menu ---
{
  const wt = path.join(fixture, 'wt-feature');
  const gone = path.join(fixture, 'wt-gone');
  gitc(demo, 'worktree', 'add', '-q', '-b', 'wt-feature', wt);
  gitc(wt, 'push', '-q', '-u', 'mirror', 'wt-feature');
  gitc(demo, 'worktree', 'add', '-q', '-b', 'wt-gone', gone);
  await refreshNow();
  const item = (p) => `$all('.side-item').find((e) => e.title === ${JSON.stringify(p)})`;
  await waitFor(`${item(wt)} && ${item(gone)}`, 'worktrees listed');
  const menuOf = async (p, label) => {
    await run(`$ctx(${item(p)})`);
    await clickMenu(label);
  };
  await menuOf(wt, 'Lock worktree');
  await prompt(['kept on a USB drive']);
  await waitFor(`$t('.toast, .sb-note', 'Locked ${wt}') && ${item(wt)}.textContent.includes('locked')`, 'locked');
  if (!gitc(demo, 'worktree', 'list', '--porcelain').includes('locked kept on a USB drive'))
    throw new Error('lock reason');
  await menuOf(wt, 'Unlock worktree');
  await waitFor(`$t('.toast, .sb-note', 'Unlocked ${wt}') && !${item(wt)}.textContent.includes('locked')`, 'unlocked');
  await menuOf(wt, 'Open in a new tab');
  await waitFor(`$t('.tab.active .tab-name', 'wt-feature')`, 'worktree in a new tab');
  await run(`$all('.tab').find((t) => t.querySelector('.tab-name').textContent === 'demo').click()`);
  await waitFor(`$t('.tab.active .tab-name', 'demo') && ${item(wt)}`, 'back on demo');
  // The branch row marks the worktree: its menu opens it, the mark switches to it.
  const branchRow = `$all('.side-item').find((e) => e.querySelector('.item-name')?.textContent === 'wt-feature')`;
  await waitFor(`${branchRow}?.querySelector('[data-test=branch-worktree]')`, 'worktree mark on the branch');
  await run(`$ctx(${branchRow})`);
  await waitFor(menuItem('Open the worktree of wt-feature'), 'Open the worktree in the branch menu');
  if (await run(`return !!(${menuItem('Checkout wt-feature')} || ${menuItem('Create worktree from wt-feature')})`))
    throw new Error('a branch in another worktree offers Checkout / Create worktree');
  await closeMenu();
  await run(`${branchRow}.querySelector('[data-test=branch-worktree]').click()`);
  await waitFor(`$t('.tab.active .tab-name', 'wt-feature')`, 'worktree mark opens the worktree');
  await run(`$all('.tab').find((t) => t.querySelector('.tab-name').textContent === 'demo').click()`);
  await waitFor(`$t('.tab.active .tab-name', 'demo') && ${item(wt)}`, 'back on demo');
  fs.rmSync(gone, { recursive: true, force: true });
  await refreshNow();
  await waitFor(`${item(gone)}?.textContent.includes('missing')`, 'missing worktree');
  await menuOf(gone, 'Prune worktrees');
  await waitFor(`$t('.toast, .sb-note', 'Pruned worktrees') && !${item(gone)}`, 'pruned');
  await menuOf(wt, 'Remove worktree and its branch (local and remote)');
  await waitFor(`$t('.modal .dialog-msg', 'mirror/wt-feature is deleted from mirror')`, 'remove and delete confirm');
  await run(`$click('.modal .dialog-actions button.danger', 'Remove')`);
  await waitFor(`$t('.toast, .sb-note', 'Deleted mirror/wt-feature') && !${item(wt)}`, 'removed with branches');
  if (
    fs.existsSync(wt) ||
    gitc(demo, 'branch', '--list', 'wt-feature') ||
    gitc(path.join(fixture, 'private.git'), 'branch', '--list', 'wt-feature')
  )
    throw new Error('worktree, branch and remote branch should be gone');
  gitc(demo, 'branch', '-D', 'wt-gone');
}
ok(
  'worktree menu: lock with a reason / unlock, open in a new tab, branch row worktree mark and menu, prune a missing one, remove and delete the branch locally and on the remote',
);

// --- T56: LFS menus ---
{
  fs.mkdirSync(path.join(demo, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(demo, 'assets', 'logo.bin'), 'binary\n');
  await run(`$click('.graph-row.wip')`);
  await refreshNow();
  await waitFor(`$t('.file-row', 'assets/')`, 'new folder listed');
  await run(`$ctx($t('.file-row', 'assets/'))`);
  await clickMenu('Track with Git LFS');
  await clickMenu("Track all files in 'assets/'");
  await waitFor(`$t('.toast, .sb-note', 'Git LFS now tracks assets/**')`, 'folder tracked');
  if (
    !fs
      .readFileSync(path.join(demo, '.gitattributes'), 'utf8')
      .includes('assets/** filter=lfs diff=lfs merge=lfs -text')
  )
    throw new Error('.gitattributes line');
  await refreshNow();
  const lfsHead = `$all('.side-head').find((h) => h.querySelector('.side-title')?.textContent === 'LFS')`;
  await waitFor(lfsHead, 'LFS section');
  await run(`${lfsHead}.querySelector('.side-action').click()`);
  await prompt(['*.psd']);
  await waitFor(`$t('.toast, .sb-note', 'Git LFS now tracks *.psd')`, 'pattern added');
  await run(`$ctx(${lfsHead})`);
  for (const item of [
    'Fetch LFS objects',
    'Pull LFS objects',
    'Push LFS objects',
    'Check out LFS files',
    'Prune old LFS objects',
    'Open .gitattributes',
  ]) {
    await waitFor(menuItem(item), `menu item ${item}`);
  }
  await shot('b16-lfs-menu');
  await clickMenu('Fetch LFS objects');
  // Without git-lfs the app refuses; with it (the bundled git has one) the
  // fetch from the mirror remote runs.
  await waitFor(
    `$t('.toast, .sb-note', 'git-lfs is not installed') || $t('.toast, .sb-note', 'LFS objects fetched')`,
    'LFS fetch refused or run by git-lfs',
  );
  await run(`$ctx(${lfsHead})`);
  await clickMenu('Open .gitattributes');
  await waitFor(
    `document.querySelector('[data-test=file-editor]')?.value.includes('*.psd filter=lfs')`,
    '.gitattributes in the editor',
  );
  await run(`document.querySelector('.file-view-bar button')?.click()`);
  await run(`document.querySelector('.diff-view .icon-btn[title="Close (Esc)"]')?.click()`);
  fs.rmSync(path.join(demo, 'assets'), { recursive: true, force: true });
  fs.rmSync(path.join(demo, '.gitattributes'), { force: true });
  await refreshNow();
  await waitFor(`!${lfsHead}`, 'LFS section gone');
}
ok(
  'LFS: track a folder from the file menu, add a pattern from the section, LFS commands and View .gitattributes in its menu',
);

// --- a failed auto-fetch marks the Remote section ---
// Auto-fetch runs every N minutes; minutes become a second here.
await run(
  `window.__setInterval ??= window.setInterval; window.setInterval = (f, ms, ...a) => window.__setInterval(f, ms === 60000 ? 1000 : ms, ...a)`,
);
const setAutoFetch = async (n) => {
  await run(`$prefs()`);
  await waitFor(`$all('.pref-nav').find((b) => b.textContent.trim() === 'General')`, 'preferences');
  await run(`$all('.pref-nav').find((b) => b.textContent.trim() === 'General').click()`);
  await waitFor(`$t('.pref-row', 'Background fetch (minutes)')`, 'general preferences');
  const was = await run(`return $t('.pref-row', 'Background fetch (minutes)').querySelector('input').value`);
  await run(`$type($t('.pref-row', 'Background fetch (minutes)').querySelector('input'), '${n}')`);
  await run(`$click('.pref-exit')`);
  await waitFor(`!document.querySelector('.prefs')`, 'preferences closed');
  return was;
};
const warning = `document.querySelector('[data-test=remote-warning]')`;
gitc(demo, 'remote', 'add', 'broken', path.join(fixture, 'missing.git'));
await refreshNow();
await waitFor(`$t('.side-item.group', 'broken')`, 'broken remote listed');
if (await run(`return !!${warning}`)) throw new Error('no warning before an auto-fetch');
// On by default: every 10 minutes.
if ((await setAutoFetch(1)) !== '10') throw new Error('background fetch should default to 10 minutes');
await waitFor(warning, 'warning after a failed auto-fetch');
if ((await run(`return ${warning}.title`)) !== 'Background fetch failed. Run Fetch to see the error.')
  throw new Error('warning tooltip');
if (await run(`return !!$t('.toast, .sb-note', 'broken')`)) throw new Error('auto-fetch should not toast');
await shot('b06-autofetch-failed');
await setAutoFetch(0);
await sleep(1500);
await keyX('l', { ctrl: true });
await waitFor(`$t('.toast, .sb-note', "Fetch failed for 'broken'")`, 'manual fetch reports the error');
if (!(await run(`return !!${warning}`))) throw new Error('a failed manual fetch keeps the warning');
gitc(demo, 'remote', 'set-url', 'broken', path.join(fixture, 'private.git'));
await keyX('l', { ctrl: true });
await waitFor(`$t('.toast, .sb-note', 'Fetched all remotes') && !${warning}`, 'a successful fetch clears the warning');
gitc(demo, 'remote', 'set-url', 'broken', path.join(fixture, 'missing.git'));
await setAutoFetch(1);
await waitFor(warning, 'warning again');
await setAutoFetch(0);
await sleep(1500);
gitc(demo, 'remote', 'remove', 'broken');
await refreshNow();
await waitFor(`!$t('.side-item.group', 'broken') && !${warning}`, 'removing the remote clears the warning');
await run(`window.setInterval = window.__setInterval`);
ok(
  'auto-fetch failure: red warning with tooltip on the Remote section and no toast; Fetch All reports it, a successful fetch or removing the remote clears it',
);

// Status bar > Activity Log: the failed fetch above is in the repository's
// log with git's error; read-only commands only when asked.
await run(`$click('.statusbar .sb-btn[aria-label="Activity Log"]')`);
await waitFor(
  `$all('.activity-row.failed').some((r) => r.textContent.includes('git fetch') && r.textContent.includes('missing.git'))`,
  'the failed fetch logged with its error',
);
await shot('b07-activity-log');
if (await run(`return $all('.activity-text').some((r) => r.textContent.startsWith('git status '))`))
  throw new Error('read-only commands are hidden by default');
await run(`$click('.activity-reads input')`);
await waitFor(
  `$all('.activity-text').some((r) => r.textContent.startsWith('git status '))`,
  'read-only commands shown',
);
await run(`$click('.activity-reads input')`);
await run(`$click('.activity .seg button', 'Application')`);
await waitFor(
  `$t('.activity .seg button.on', 'Application') && !$t('.activity-row', 'missing.git')`,
  'Application tab',
);
await run(`$click('.activity .dialog-actions button', 'Close')`);
await waitFor(`!document.querySelector('.activity')`, 'activity log closed');
await run(`$click('.statusbar .sb-btn[aria-label="Keyboard Shortcuts"]')`);
await waitFor(`$t('.modal h3', 'Keyboard shortcuts')`, 'shortcuts from the status bar');
await run(`$click('.modal .dialog-actions button', 'Close')`);
ok(
  'status bar: Activity Log (repository commands with errors, reads on request, Application tab) and Keyboard Shortcuts',
);

// Status bar path: one button per folder up to the repository, a menu to open
// or copy each, and only folders that contain the repository open.
await waitFor(`document.querySelector('[data-test=sb-path] .sb-crumb')`, 'repository path in the status bar');
const crumbs = await run(`return $all('[data-test=sb-path] .sb-crumb').map((b) => b.title)`);
if (crumbs.at(-1) !== `Open ${demo}` || crumbs.length !== demo.split(path.sep).filter(Boolean).length)
  throw new Error(`status bar path: ${JSON.stringify(crumbs)}`);
await run(`$ctx($all('[data-test=sb-path] .sb-crumb').at(-2))`);
await waitFor(`${menuItem('Open folder')} && ${menuItem('Copy path')}`, 'folder menu on the path');
await closeMenu();
await waitFor(`document.querySelector('[data-test=sb-path] [aria-label="Copy path"]')`, 'copy path button');
const outside = await run(
  `return window.octa.openAncestor(${JSON.stringify(demo)}, ${JSON.stringify(path.join(demo, 'src'))})`,
);
if (outside.ok) throw new Error('opened a folder inside the repository from the status bar path');
ok('status bar path: each folder opens or copies from its menu; only the repository or a folder above it opens');

// --- opening from the command line and links -----------------------------------
// A second Git Octa hands its arguments to the running one and quits.
const launch = (...args) => {
  const [bin, ...pre] = JSON.parse(process.env.OCTA_LAUNCH);
  execFileSync(bin, [...pre, ...args], {
    cwd: fixture,
    env: { ...process.env, GITOCTA_USER_DATA: process.env.OCTA_USER_DATA },
    timeout: 20000,
    stdio: 'ignore',
  });
};
const activeTab = `(document.querySelector('.tab.active')?.textContent ?? '')`;
launch('demo-two');
await waitFor(`${activeTab}.includes('demo-two')`, 'git-octa demo-two opens a tab');
// In development Chromium puts its switches before the app's folder, which
// must not open as a repository.
const appTab = path.basename(path.resolve(import.meta.dirname, '..'));
if (await run(`return $all('.tab').some((t) => t.textContent.includes(${JSON.stringify(appTab)}))`))
  throw new Error('a second launch opened the app folder as a repository');
const first = gitc(demo, 'log', '--format=%H', '--grep=Commit number 1');
launch(`git-octa://open?path=${encodeURIComponent(demo)}&commit=${first.slice(0, 7)}`);
await waitFor(
  `${activeTab}.includes('demo') && !${activeTab}.includes('demo-two') && document.querySelector('.graph-row.selected .msg-text')?.textContent.startsWith('Commit number 1')`,
  'a link selects its commit',
);
// A folder Git Octa hasn't opened asks first.
const demo3 = path.join(fixture, 'demo-three');
execFileSync('git', ['init', '-q', '-b', 'main', demo3]);
launch(`git-octa://open?path=${encodeURIComponent(demo3)}`);
await waitFor(`$t('.modal h3', 'Open a repository from a link')`, 'confirmation for an unknown folder');
await run(`$click('.modal .dialog-actions button', 'Open')`);
await waitFor(`${activeTab}.includes('demo-three')`, 'confirmed link opens the repository');
ok(
  'git-octa <path> and git-octa:// links open (or switch to) a tab; a link selects its commit, an unknown folder asks first',
);
// A git-octa launcher from before `git-octa --json` hands the words to the
// app: it opens nothing and offers to update the command. The question is
// answered (Cancel) in the main process, through the inspector run-ui.mjs starts.
const mainEval = async (expression) => {
  const [target] = await (await fetch('http://127.0.0.1:9340/json/list')).json();
  const sock = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => sock.addEventListener('open', r));
  const reply = new Promise((r) =>
    sock.addEventListener('message', (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id === 1) r(msg);
    }),
  );
  sock.send(
    JSON.stringify({
      id: 1,
      method: 'Runtime.evaluate',
      params: { expression, awaitPromise: true, returnByValue: true },
    }),
  );
  const { result } = await reply;
  sock.close();
  return result.result?.value;
};
if (!process.env.GITOCTA_APP_BIN) {
  await mainEval(`(() => {
    const { dialog } = process.mainModule.require('electron');
    const real = dialog.showMessageBox;
    globalThis.__asked = null;
    dialog.showMessageBox = async (...a) => {
      dialog.showMessageBox = real;
      globalThis.__asked = (a.length > 1 ? a[1] : a[0]).message;
      return { response: 1, checkboxChecked: false };
    };
  })()`);
  const tabs = await run(`return $all('.tab').length`);
  launch('--json', 'log', '--limit', '20');
  for (let i = 0; !(await mainEval('globalThis.__asked')); i++) {
    if (i > 100) throw new Error('no question about the outdated git-octa command');
    await sleep(100);
  }
  if ((await mainEval('globalThis.__asked')) !== 'The git-octa command is out of date')
    throw new Error('asked: ' + (await mainEval('globalThis.__asked')));
  await sleep(500);
  if (
    (await run(`return $all('.tab').length`)) !== tabs ||
    (await run(`return !!$t('.toast', 'Not a Git repository')`))
  )
    throw new Error('an outdated launcher’s --json words opened as repositories');
  ok('git-octa --json through an outdated launcher opens nothing and offers to update the command');
}

// --- resizing panels and graph columns ------------------------------------------
await run(
  `$all('.tab').find((t) => t.textContent.includes('demo') && !t.textContent.match(/demo-(two|three)/)).click()`,
);
await waitFor(`document.querySelector('.graph-row .c-refs')`, 'graph of demo');
const drag = (sel, dx) =>
  run(`
    const h = document.querySelector(${JSON.stringify(sel)});
    const r = h.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + 10;
    h.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y }));
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: x + ${dx}, clientY: y }));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: x + ${dx}, clientY: y }));
  `);
const widthOf = (sel) => `Math.round(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().width)`;
const left0 = await run(`return ${widthOf('.sidebar')}`);
const right0 = await run(`return ${widthOf('.main > .right')}`);
await drag('.split-left', 60);
await drag('.split-right', -40);
await waitFor(
  `${widthOf('.sidebar')} === ${left0 + 60} && ${widthOf('.main > .right')} === ${right0 + 40}`,
  'panels resized',
);
const refs0 = await run(`return ${widthOf('.graph-row .c-refs')}`);
await drag('.graph-header .c-refs .splitter', 50);
await waitFor(
  `${widthOf('.graph-row .c-refs')} === ${refs0 + 50} && ${widthOf('.graph-header .c-refs')} === ${refs0 + 50}`,
  'Refs column resized',
);
// The graph's lines and row bands fill a widened Graph column.
const graph0 = await run(`return ${widthOf('.graph-row .c-graph')}`);
await drag('.graph-header .c-graph .splitter', 80);
await waitFor(
  `${widthOf('.graph-row .c-graph')} === ${graph0 + 80} && ${widthOf('.graph-row .graph-cell')} === ${graph0 + 80}`,
  'graph cells follow the Graph column',
);
await run(
  `document.querySelector('.graph-header .c-graph .splitter').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`,
);
await waitFor(`${widthOf('.graph-row .graph-cell')} === ${graph0}`, 'Graph column reset');
if (!(await run(`return JSON.parse(localStorage.getItem('octa.panelWidths')).left === ${left0 + 60}`)))
  throw new Error('panel widths are not saved');
await run(
  `$all('.split-left, .split-right, .graph-header .c-refs .splitter').forEach((h) => h.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))`,
);
await waitFor(
  `${widthOf('.sidebar')} === ${left0} && ${widthOf('.main > .right')} === ${right0} && ${widthOf('.graph-row .c-refs')} === ${refs0}`,
  'double-click resets the widths',
);
ok('drag the left / right panel edges and a graph column header edge to resize; saved; double-click resets');
// Right of Commit message (which takes the room left), an edge resizes the
// column after it; the last column has no edge.
const toggleColumn = async (label) => {
  await run(`$click('.graph-header .header-gear')`);
  await clickMenu(label);
};
await toggleColumn('Date / Time');
await toggleColumn('SHA');
await waitFor(`document.querySelector('.graph-row .c-sha')`, 'Date and SHA columns');
const date0 = await run(`return ${widthOf('.graph-row .c-date')}`);
const sha0 = await run(`return ${widthOf('.graph-row .c-sha')}`);
await drag('.graph-header .c-msg .splitter', -40);
await drag('.graph-header .c-date .splitter', -30);
await waitFor(
  `${widthOf('.graph-row .c-date')} === ${date0 + 40} && ${widthOf('.graph-row .c-sha')} === ${sha0 + 30} && !document.querySelector('.graph-header .c-sha .splitter')`,
  'message and Date edges resize the next column',
);
await run(
  `$all('.graph-header .c-msg .splitter, .graph-header .c-date .splitter').forEach((h) => h.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))`,
);
await waitFor(`${widthOf('.graph-row .c-date')} === ${date0} && ${widthOf('.graph-row .c-sha')} === ${sha0}`, 'reset');
// A click on a SHA copies it and leaves the selection alone.
const selected0 = await run(`return document.querySelector('.graph-row.selected')?.id`);
const copyRow = await run(
  `const r = $all('.graph-row').find((x) => x.querySelector('.sha-copy') && !x.classList.contains('selected')); r.querySelector('.sha-copy').click(); return r.id`,
);
await waitFor(`$t('.toast, .sb-note', 'Copied to clipboard')`, 'SHA copied');
const selected1 = await run(`return document.querySelector('.graph-row.selected')?.id`);
if (selected1 !== selected0) throw new Error(`clicking ${copyRow}'s SHA changed the selection to ${selected1}`);
await toggleColumn('✓ Date / Time');
await toggleColumn('✓ SHA');
await waitFor(`!document.querySelector('.graph-row .c-sha')`, 'Date and SHA columns off');
ok('Commit message and the columns after it: an edge resizes the column to its right; a click on a SHA copies it');

// A long file's Inline View draws its rows a block at a time: the first ones
// at once, the rest as they scroll near.
{
  const long = path.join(demo, 'long.txt');
  fs.writeFileSync(long, Array.from({ length: 3000 }, (_, i) => `row ${i + 1}\n`).join(''));
  gitc(demo, 'add', 'long.txt');
  gitc(demo, 'commit', '-qm', 'Add long.txt');
  fs.writeFileSync(long, fs.readFileSync(long, 'utf8').replace('row 2990\n', 'row 2990 changed\n'));
  await refreshNow();
  await run(`$click('.graph-row.wip')`).catch(() => {});
  await waitFor(`$t('.file-row', 'long.txt')`, 'long.txt listed');
  await run(`$click('.file-row', 'long.txt')`);
  await waitFor(`document.querySelector('.view-btn[title="Hunk View"]')`, 'diff open');
  await run(`document.querySelector('.view-btn[title="Hunk View"]').click()`);
  await waitFor(`$t('.diff-table', 'row 2990 changed')`, 'hunk view');
  await run(`document.querySelector('.view-btn[title="Inline View"]').click()`);
  await waitFor(
    `$t('.diff-table', 'row 1') && document.querySelector('.diff-hold') && $all('.diff-table tr').length < 1000`,
    'first blocks drawn, the rest held',
  );
  await run(`$t('.diff-table', 'row 1').closest('.diff-body').scrollTop = 1e7`);
  await waitFor(`$t('.diff-table tr.add', 'row 2990 changed') && $t('.diff-table', 'row 3000')`, 'end drawn on scroll');
  await run(`document.querySelector('.view-btn[title="Hunk View"]').click()`);
  await run(`document.querySelector('.diff-view .icon-btn[title="Close (Esc)"]').click()`);
  gitc(demo, 'checkout', '--', 'long.txt');
  gitc(demo, 'reset', '-q', '--hard', 'HEAD~1');
  await refreshNow();
  ok('a 3,000-line Inline View draws the first rows at once and the rest as they scroll into view');
}

// A panel whose code fails to load shows a message with Close in its place,
// and the rest of the window keeps working. This suite never opens the pull
// request panels, so their chunk is hidden from dist/ until they're asked
// for. (A packaged build reads dist/ from its app.asar: skipped there.)
if (!process.env.GITOCTA_APP_BIN) {
  const assets = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'dist', 'assets');
  const chunk = path.join(
    assets,
    fs.readdirSync(assets).find((f) => /^HostingPanels-.*\.js$/.test(f)),
  );
  gitc(demo, 'remote', 'add', 'gh', 'https://github.com/ada/demo.git');
  const branch = gitc(demo, 'branch', '--show-current');
  fs.renameSync(chunk, `${chunk}.hidden`);
  const before = errors.length;
  try {
    await refreshNow();
    const item = `$all('.side-item').find((e) => e.title?.split(' ')[0] === ${JSON.stringify(branch)})`;
    await waitFor(item, 'current branch in the left panel');
    // The branch menu offers a pull request once the hosted remote is listed.
    const start = menuItem(`Start a pull request from ${branch}`);
    for (const end = Date.now() + 15000; ; await sleep(300)) {
      await run(`$ctx(${item})`);
      if (await run(`return !!${start}`)) break;
      await closeMenu();
      if (Date.now() > end) throw new Error('no "Start a pull request" in the branch menu');
    }
    await run(`${start}.click()`);
    await waitFor(`$t('.error-panel h3', "Git Octa couldn't show the new pull request")`, 'error panel');
    await shot('b99-error-panel');
    await run(`$click('.error-panel button', 'Close')`);
    await waitFor(`!document.querySelector('.error-panel') && $all('.graph-scroll .graph-row').length`, 'panel closed');
    // Asked again, it fails again until the window reloads, which loads it.
    await run(`$ctx(${item})`);
    await run(`${start}.click()`);
    await waitFor(`$t('.error-panel h3', "Git Octa couldn't show the new pull request")`, 'error panel again');
  } finally {
    fs.renameSync(`${chunk}.hidden`, chunk);
  }
  const loaded = await run(`return performance.timeOrigin`);
  await run(`$click('.error-panel button', 'Reload Window')`);
  // The page's helpers went with the reload: plain DOM from here.
  await waitFor(
    `performance.timeOrigin !== ${loaded} && document.querySelector('.graph-scroll .graph-row') && !document.querySelector('.error-panel')`,
    'window reloaded',
  );
  gitc(demo, 'remote', 'remove', 'gh');
  // The failed load and the boundary's own report are expected here.
  const expected = /HostingPanels|couldn't show|dynamically imported|Failed to load/i;
  errors.splice(before, Infinity, ...errors.slice(before).filter((e) => !expected.test(e)));
  ok('a panel that fails to load shows a message with Close and Reload Window instead of emptying the window');
}

const real = errors.filter((e) => !/Electron Security Warning|DevTools/.test(e));
if (real.length) {
  console.log('renderer errors:\n' + real.join('\n'));
  process.exit(1);
}
ok('no renderer errors or warnings');
console.log(`\nall ${step} UI checks passed`);
ws.close();
