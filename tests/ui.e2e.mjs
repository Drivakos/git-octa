// Drives the redesigned Electron app over the Chrome DevTools protocol.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import zlib from 'node:zlib';
import http from 'node:http';
import { createRequire } from 'node:module';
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
// A w×h PNG of one colour.
const png = (w, h, rgb) => {
  const chunk = (type, data) => {
    const td = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: w }, () => Buffer.from(rgb))]);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};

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
  // Commit options start collapsed; expand them before reading them.
  window.$commitOptions = () => { if (!document.querySelector('.commit-options .check')) $click('.commit-options .group-toggle'); return true; };
  window.$enter = (el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  window.$ctx = (el) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 300, clientY: r.top + 10 })); };
  // The app re-reads the working copy every few seconds while its window
  // has focus; a test window in the background must count as focused too.
  document.hasFocus = () => true;
`);

const openPrefs = async (section) => {
  await run(`$prefs()`);
  const nav = `$all('.pref-nav').find((b) => b.textContent.trim() === ${JSON.stringify(section)})`;
  await waitFor(nav, `preferences: ${section}`);
  await run(`${nav}.click()`);
};
// Preferences > Integrations > one host's page.
const openIntegration = async (id) => {
  await openPrefs('Integrations');
  await waitFor(`document.querySelector('[data-integration=${id}]')`, `integrations: ${id}`);
  await run(`$click('[data-integration=${id}]')`);
  await waitFor(`document.querySelector('[data-integration=${id}].on')`, `integration page: ${id}`);
};
// The main process, through the inspector run-ui.mjs starts it with: answers
// native dialogs, which the page can't reach.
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
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
  return result.result?.value;
};
// The next question box (showMessageBox) gets button `response`; its options
// are kept for questionAsked().
const answerNextQuestion = (response) =>
  mainEval(`(() => {
    const { dialog } = process.mainModule.require('electron');
    const real = dialog.showMessageBox;
    globalThis.__asked = null;
    dialog.showMessageBox = async (...a) => {
      dialog.showMessageBox = real;
      const { signal, ...options } = a.length > 1 ? a[1] : a[0];
      globalThis.__asked = options;
      return { response: ${response}, checkboxChecked: false };
    };
  })()`);
const questionAsked = () => mainEval('globalThis.__asked');
// The next Open dialog picks `file`.
const pickNextFile = (file) =>
  mainEval(`(() => {
    const { dialog } = process.mainModule.require('electron');
    const real = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = real;
      return { canceled: false, filePaths: [${JSON.stringify(file)}] };
    };
  })()`);
const demo = path.join(fixture, 'demo');
const main = gitc(demo, 'symbolic-ref', '--short', 'HEAD');
await waitFor(`$t('.recent-open', 'demo')`, 'new tab with recent repo');
await waitFor(
  `$t('.dash-repo', 'demo')?.querySelector('.dash-chip')?.textContent.includes(${JSON.stringify(main)}) && $t('.dash-repo', 'demo').querySelector('.dash-chip.wip')`,
  'repository summary on the dashboard',
);
await run(`$t('.dash-repo', 'demo').querySelector('.star').click()`);
await waitFor(`$t('.dash-group h3', 'Favorite') && !$t('.dash-group h3', 'Recent')`, 'starred into Favorite');
await run(`$click('.dash-actions button', 'Fetch all')`);
await waitFor(`$t('.toast, .sb-note', 'Fetched 1 repository')`, 'fetch all');
await shot('01-new-tab');
ok('starts on the dashboard: recent repos with branch and WIP summary, star to favorite, Fetch all');

await run(`$click('.recent-open', 'demo')`);
await waitFor(`$all('.graph-scroll .graph-row').length >= 9`, 'graph rows');
await waitFor(`!document.querySelector('[aria-label="Checking for conflicts"]')`, 'conflict check answered');
await sleep(300);
await shot('02-graph');
const g = await run(`return {
  tab: document.querySelector('.tab.active .tab-name')?.textContent,
  repo: $all('.tb-big')[0]?.textContent, branch: $all('.tb-big')[1]?.textContent,
  wip: !!document.querySelector('.graph-row.wip'), wipCounts: document.querySelector('.wip-counts')?.textContent,
  labels: $all('.ref-label .ref-name').map((e) => e.textContent), lines: $all('.ref-line').length,
  unstaged: $t('.group-toggle', 'Unstaged')?.textContent, desc: $all('.msg-desc').length, tools: $all('.tool-label').map((e) => e.textContent).join(','),
  viewing: document.querySelector('.viewing')?.textContent }`);
if (
  g.tab !== 'demo' ||
  g.repo !== 'demo' ||
  g.branch !== main ||
  !g.wip ||
  !g.labels.includes(main) ||
  (!g.labels.includes('v1.0') && !g.labels.length) ||
  g.lines < 3 ||
  g.unstaged !== 'Unstaged (2)' ||
  g.tools !== 'Undo,Redo,Pull,Push,Branch,Stash,Pop,Terminal,Search'
)
  throw new Error(JSON.stringify(g));
ok(
  `layout: tab "${g.tab}", repository/branch pickers, toolbar [${g.tools}], labels [${g.labels.join(', ')}] with ${g.lines} connectors, WIP ${g.wipCounts}, ${g.viewing}`,
);

// Copy context for AI chat, from the uncommitted changes row's menu. The copy
// is caught in the main process, so the tests leave the system clipboard alone.
await mainEval(`(() => {
  const { clipboard } = process.mainModule.require('electron');
  const real = clipboard.writeText;
  clipboard.writeText = (text) => {
    clipboard.writeText = real;
    globalThis.__copied = text;
  };
})()`);
await run(`$ctx(document.querySelector('.graph-row.wip'))`);
await waitFor(`$t('.context-menu .menu-item', 'Copy context for AI chat')`, 'uncommitted changes menu');
await run(`$click('.context-menu .menu-item', 'Copy context for AI chat')`);
await waitFor(`$t('.toast', 'Copied the branch and its changes')`, 'context copied');
const context = await mainEval('globalThis.__copied');
for (const part of [
  '# demo',
  `Branch: ${main} (not pushed)`,
  '## Recent commits',
  "Merge branch 'feature/login'",
  '0 staged, 1 unstaged, 1 untracked',
  '- notes.txt',
  '+line 3 EDITED',
])
  if (!context.includes(part)) throw new Error(`copied context lacks ${part}:\n${context}`);
if (context.includes('untracked\n```')) throw new Error('copied an untracked file’s contents');
ok('Copy context for AI chat: branch, recent commits, the uncommitted diff and new files by name');

await run(`$click('.file-row', 'app.txt')`);
await waitFor(`$all('.hunk').length === 2`, 'two hunks');
await waitFor(`document.querySelector('.sidebar.rail') && $all('.word').length >= 2`, 'rail + word highlights');
await shot('03-diff-hunk');
ok('hunk diff: 2 hunks, Stage Hunk buttons, changed words highlighted, left panel collapsed to icon strip');

await run(`document.querySelector('.view-btn[title="Split View"]').click()`);
await waitFor(`document.querySelector('.diff-table.split')`, 'split view');
await shot('04-diff-split');
await run(`document.querySelector('.view-btn[title="Inline View"]').click()`);
await waitFor(`document.querySelector('.hunk.inline') && $all('.hunk.inline tr').length >= 31`, 'inline full file');
ok('split view and inline (whole file) view render');
await run(`$click('.mode-seg button', 'Blame')`);
await waitFor(
  `$all('.blame tr').length === 31 && $t('.blame-gutter', 'Not committed yet') && $t('.blame-gutter', 'Ada Lovelace')`,
  'blame view',
);
await shot('04b-blame');
await run(`$click('.mode-seg button', 'History')`);
await waitFor(`$all('.history-item').length === 3 && document.querySelector('.history-diff .hunk')`, 'history view');
await shot('04c-history');
ok('Blame annotates 31 lines (incl. uncommitted) and History lists the 3 commits touching app.txt with diffs');
{
  // Line history: pick lines in Blame by their numbers, then Show History.
  const lineNo = (n) => `$all('.blame td.ln.pick').find((td) => td.textContent === '${n}')`;
  await run(`$click('.mode-seg button', 'Blame')`);
  await waitFor(`$all('.blame tr').length === 31`, 'blame again');
  await run(`${lineNo(31)}.click()`);
  await waitFor(`$t('[data-test=blame-pick]', 'Line 31')`, 'line 31 picked');
  await run(`$click('[data-test=blame-pick] button', 'Show History of This Line')`);
  await waitFor(
    `$t('[data-test=line-history]', 'Line 31') && $all('.history-item').length === 3 && $t('.history-diff .hunk', 'v3')`,
    'the 3 commits that changed line 31',
  );
  await shot('04d-line-history');
  // Line 3 has an uncommitted edit: lines 2–3 are line 2 at HEAD, which only the first commit wrote.
  await run(`$click('.mode-seg button', 'Blame')`);
  await waitFor(`$all('.blame tr').length === 31`, 'blame again');
  await run(`${lineNo(2)}.click()`);
  await run(`${lineNo(3)}.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))`);
  await waitFor(
    `$t('[data-test=blame-pick]', 'Lines 2–3') && $all('.blame tr.picked').length === 2`,
    'lines 2–3 picked',
  );
  await run(`$click('[data-test=blame-pick] button', 'Show History of These Lines')`);
  await waitFor(
    `$t('[data-test=line-history]', 'Lines 2–3') && $all('.history-item').length === 1 && $t('.history-item', 'Commit number 1')`,
    'only the commit that wrote line 2',
  );
  await run(`$click('[data-test=line-history] button', 'Whole File')`);
  await waitFor(
    `!document.querySelector('[data-test=line-history]') && $all('.history-item').length === 3`,
    'whole file again',
  );
  ok(
    'Line history: pick lines in Blame, Show History lists only the commits that changed them, numbered as in the working copy',
  );
}
await run(`$click('.mode-seg button', 'Diff View')`);
await run(`document.querySelector('.view-btn[title="Hunk View"]').click()`);
await waitFor(`$all('.hunk-actions button').length >= 2`, 'hunk buttons back');

// select single lines: just the added line first, then unstage it again
await run(`$all('.hunk')[0].querySelector('tr.add td.ln').click()`);
await waitFor(`$t('.hunk-actions button', 'Stage 1 line')`, 'line selected');
await shot('04d-line-selected');
await run(`$click('.hunk-actions button', 'Stage 1 line')`);
await waitFor(`$t('.group-head', 'Staged (1)')`, 'one line staged');
let cached = gitc(demo, 'diff', '--cached');
if (!/^\+line 3 EDITED$/m.test(cached) || /^-line 3$/m.test(cached)) throw new Error('wrong line staged:\n' + cached);
// Unstaging from outside changes only the index: the watcher refreshes the
// status alone, well before the 4 s status poll.
gitc(demo, 'reset', '-q');
await waitFor(`$t('.group-head', 'Staged (0)') && $all('.hunk').length === 2`, 'unstaged again', 2500);
// the del line, then Shift+click the add line: the whole change
await run(`$all('.hunk')[0].querySelector('tr.del td.ln').click()`);
await run(
  `$all('.hunk')[0].querySelector('tr.add td.ln').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))`,
);
await waitFor(`$t('.hunk-actions button', 'Stage 2 lines')`, 'range selected');
await run(`$click('.hunk-actions button', 'Stage 2 lines')`);
await waitFor(`$t('.group-head', 'Staged (1)')`, 'one staged file');
cached = gitc(demo, 'diff', '--cached');
if (!cached.includes('line 3 EDITED') || cached.includes('line 27 EDITED'))
  throw new Error('wrong lines staged:\n' + cached);
ok('stage single lines (click, Shift+click range) staged only those lines (verified with git diff --cached)');

await key('Escape');
await run(`$type('.summary', 'Edit line 3 from Git Octa')`);
await waitFor(
  `document.querySelector('.summary-count').textContent === String(72 - 'Edit line 3 from Git Octa'.length)`,
  'summary counter',
);
await run(`$click('.commit-btn')`);
await waitFor(`$t('.toast, .sb-note', 'Committed')`, 'commit toast');
await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'Edit line 3 from Git Octa'`, 'commit in graph');
const committed = gitc(demo, 'rev-parse', 'HEAD');
ok('commit via the green commit button, summary counter works');

await waitFor(`!$tool('Undo').querySelector('button').disabled`, 'undo enabled');
await run(`$tool('Undo').querySelector('button').click()`);
await waitFor(`$t('.toast, .sb-note', 'Undid commit')`, 'undo toast');
if (gitc(demo, 'rev-parse', 'HEAD') === committed) throw new Error('undo did not move HEAD');
if (!gitc(demo, 'diff', '--cached').includes('line 3 EDITED')) throw new Error('undo lost staged changes');
await run(`$tool('Redo').querySelector('button').click()`);
await waitFor(`$t('.toast, .sb-note', 'Redid commit')`, 'redo toast');
if (gitc(demo, 'rev-parse', 'HEAD') !== committed) throw new Error('redo did not restore commit');
ok('Undo commit (changes return to staged) and Redo commit');

// Discard is undoable: the change comes back
const appTxt = () => fs.readFileSync(path.join(demo, 'app.txt'), 'utf8');
if (!appTxt().includes('line 27 EDITED')) throw new Error('fixture: app.txt has no unstaged edit');
await run(`$t('.file-row', 'app.txt').querySelector('button[title="Discard changes"]').click()`);
await waitFor(`$t('.modal .dialog-msg', 'Discard unstaged changes to app.txt?')`, 'discard dialog');
await run(`$click('.modal button', 'Discard')`);
await waitFor(`$t('.toast, .sb-note', 'Discarded app.txt')`, 'discarded toast');
if (appTxt().includes('line 27 EDITED')) throw new Error('discard left the change');
await run(`$tool('Undo').querySelector('button').click()`);
await waitFor(`$t('.toast, .sb-note', 'Undid discard app.txt')`, 'undo discard toast');
if (!appTxt().includes('line 27 EDITED')) throw new Error('undo did not bring the change back');
await waitFor(`$t('.file-row', 'app.txt')`, 'app.txt unstaged again');
ok('Discard a file, then Undo brings the change back');

// A stale lock file: the error says so in plain words and Remove lock fixes it
const lockFile = path.join(demo, '.git', 'index.lock');
fs.writeFileSync(lockFile, '');
await waitFor(`!document.querySelector('.toast')`, 'toasts gone before the lock', 15000);
await run(`$click('.btn-outline', 'Stage All Changes')`);
await waitFor(
  `$t('.toast.error', 'left its lock file behind') && $t('.toast.error .toast-more', 'Show details')`,
  'lock error explained',
);
// Errors show over the graph, clear of the right panel's commit box.
if (
  !(await run(
    `return document.querySelector('.toasts').getBoundingClientRect().right <= document.querySelector('aside.right').getBoundingClientRect().left`,
  ))
)
  throw new Error('toasts cover the right panel');
await run(`$click('.toast.error .toast-more', 'Show details')`);
await waitFor(`$t('.toast.error .toast-details', 'index.lock')`, "git's own message under Show details");
await run(`$click('.toast.error .toast-action', 'Remove lock')`);
await waitFor(`$t('.toast, .sb-note', 'Removed the lock file')`, 'lock removed');
if (fs.existsSync(lockFile)) throw new Error('index.lock still there');
ok("a stale index.lock shows a plain-words error with Remove lock, which removes it; git's text is under Show details");

await run(`$all('.tb-picker')[1].click()`);
await waitFor(`$t('.picker-list button', 'feature/login')`, 'branch picker');
await shot('05-branch-picker');
await run(
  `$type('.picker input', 'feat'); await new Promise((r) => setTimeout(r, 50)); $click('.picker-list button', 'feature/login')`,
);
await waitFor(`$t('.modal h3', 'Local changes')`, 'stash & checkout prompt');
await shot('05b-stash-checkout');
await run(`$click('.modal button', 'Stash & Checkout')`);
await waitFor(`$all('.tb-big')[1]?.textContent === 'feature/login'`, 'checked out feature/login', 15000);
if (!fs.readFileSync(path.join(demo, 'app.txt'), 'utf8').includes('line 27 EDITED'))
  throw new Error('local change not reapplied after checkout');
if (gitc(demo, 'symbolic-ref', '--short', 'HEAD') !== 'feature/login') throw new Error('checkout failed');
await key('z', { ctrl: true });
await waitFor(`$t('.modal h3', 'Local changes')`, 'stash prompt on undo');
await run(`$click('.modal button', 'Stash & Checkout')`);
await waitFor(`$all('.tb-big')[1]?.textContent === '${main}'`, 'undo checkout');
if (!fs.readFileSync(path.join(demo, 'app.txt'), 'utf8').includes('line 27 EDITED'))
  throw new Error('local change lost on undo');
ok('branch picker checkout with Stash & Checkout keeps local changes; Ctrl+Z undoes it');

await run(`$click('.graph-scroll .graph-row', 'Edit line 3 from Git Octa')`);
await waitFor(`document.querySelector('.message-box.view.editable')`, 'editable HEAD message');
await run(`document.querySelector('.message-box.view').click()`);
await run(
  `$type('.message-box.editing .summary', 'Edit line 3 (reworded)'); $type('.message-box.editing textarea', 'Done from the commit panel')`,
);
await run(`$click('.reword-actions button', 'Update Message')`);
await waitFor(`$t('.toast, .sb-note', 'Commit message updated')`, 'reword toast');
if (gitc(demo, 'log', '-1', '--format=%s|%b') !== 'Edit line 3 (reworded)|Done from the commit panel')
  throw new Error('reword failed: ' + gitc(demo, 'log', '-1', '--format=%s|%b'));
await waitFor(`$t('.graph-scroll .msg-desc', 'Done from the commit panel')`, 'description in graph');
if (!/^ ?M app.txt$/m.test(gitc(demo, 'status', '--porcelain'))) throw new Error('reword touched the working copy');
await waitFor(`$t('.message-box.view .commit-subject', 'Edit line 3 (reworded)')`, 'panel follows reworded HEAD');
await shot('05c-reworded');
await run(`$click('.graph-scroll .graph-row', 'Hotfix readme')`);
await waitFor(
  `$t('.message-box.view .commit-subject', 'Hotfix readme') && !document.querySelector('.message-box.view.editable')`,
  'no reword past a merge',
);
ok(
  'click HEAD message to reword it; graph shows summary + description; working copy untouched; commits behind a merge are not editable',
);

// Hovering a commit's labels lists them all; double-click checks one out at once, stashing local changes around it
{
  const old = gitc(demo, 'rev-parse', ':/Commit number 2');
  const long = 'hover-b-with-a-rather-long-name-that-goes-on-and-on-past-the-old-popover-width';
  gitc(demo, 'branch', 'hover-a', old);
  gitc(demo, 'branch', long, old);
  await waitFor(`$t('.graph-row .c-refs', 'hover-')?.querySelector('.ref-more')`, 'two labels on one commit');
  await run(`$t('.graph-row .c-refs', 'hover-').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`);
  await waitFor(
    `$all('.ref-popover .ref-label').length === 2 && $t('.ref-popover .ref-label', '${long}')`,
    'hover lists every label',
  );
  // A long name stays on one line inside its pill instead of wrapping over the next row.
  if (
    !(await run(
      `return $all('.ref-popover .ref-name').every((n) => n.getClientRects().length === 1 && n.scrollHeight <= n.parentElement.clientHeight)`,
    ))
  )
    throw new Error('popover label wrapped');
  await shot('05d-ref-popover');
  await run(`$t('.ref-popover .ref-label', '${long}').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await waitFor(`$all('.tb-big')[1]?.textContent === '${long}'`, 'double-click checks out');
  // The toolbar clips a long branch name with an ellipsis and keeps the caret in view.
  if (
    !(await run(
      `const big = $all('.tb-big')[1], name = big.querySelector('.tb-name'), caret = big.querySelector('.icon');
       return name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === 'ellipsis'
         && caret.getBoundingClientRect().right <= big.getBoundingClientRect().right + 0.5
         && big.parentElement.title === '${long}'`,
    ))
  )
    throw new Error('long branch name not clipped with an ellipsis in the toolbar');
  if (await run(`return !!document.querySelector('.modal')`))
    throw new Error('double-click checkout asked about local changes');
  if (!fs.readFileSync(path.join(demo, 'app.txt'), 'utf8').includes('line 27 EDITED'))
    throw new Error('local change lost on auto-stash checkout');
  if (gitc(demo, 'stash', 'list')) throw new Error('auto-stash left behind');
  await run(`$t('.graph-row .ref-label', '${main}').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await waitFor(`$all('.tb-big')[1]?.textContent === '${main}'`, 'back on main');
  gitc(demo, 'branch', '-D', 'hover-a', long);
  ok('hovering labels lists them all; double-click checks out instantly, carrying local changes over');
}

await key('f', { ctrl: true });
await waitFor(`document.querySelector('.search-bar input')`, 'search bar');
await run(`$type('.search-bar input', 'login')`);
await waitFor(`$all('.graph-row.dim').length >= 4`, 'non-matches dimmed');
await run(
  `document.querySelector('.search-bar input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`,
);
await waitFor(`/1 of 3/.test(document.querySelector('.search-bar').textContent)`, 'first match selected');
const searchKey = (k) =>
  run(
    `document.querySelector('.search-bar input').dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', bubbles: true }))`,
  );
await searchKey('ArrowDown');
await waitFor(`/2 of 3/.test(document.querySelector('.search-bar').textContent)`, 'Down steps to the next match');
await searchKey('ArrowUp');
await searchKey('ArrowUp');
await waitFor(`/3 of 3/.test(document.querySelector('.search-bar').textContent)`, 'Up wraps to the last match');
await searchKey('ArrowDown');
await waitFor(`/1 of 3/.test(document.querySelector('.search-bar').textContent)`, 'Down wraps to the first match');
// ← → in the box step in and out of the match's files, as they do outside it.
{
  const cursor = `document.querySelector('.commit-panel .file-row.cursor')`;
  await waitFor(`document.querySelector('.commit-panel .file-row')`, "the match's files");
  await searchKey('ArrowRight');
  await waitFor(`${cursor} && !document.querySelector('.diff-view')`, '→ in the search box steps into the files');
  await searchKey('ArrowRight');
  await waitFor(`document.querySelector('.diff-view')`, '→ again opens the diff');
  await key('ArrowRight');
  await waitFor(
    `!document.querySelector('.diff-view') && document.activeElement === document.querySelector('.search-bar input')`,
    'closing the diff goes back to the search box',
  );
  await searchKey('ArrowLeft');
  await waitFor(`!${cursor}`, '← back to the match');
  await searchKey('ArrowDown');
  await waitFor(`/2 of 3/.test(document.querySelector('.search-bar').textContent)`, '↓ steps matches again');
  await searchKey('ArrowUp');
  await waitFor(`/1 of 3/.test(document.querySelector('.search-bar').textContent)`, '↑ back to the first match');
}
await shot('06-search');
await key('Escape');
ok(
  "Ctrl+F search dims non-matching commits and steps through 3 matches with Enter and the arrow keys; ← → step in and out of a match's files",
);

{
  // By change: only "Polish login" added a line with "more", so it is selected at once.
  await key('f', { ctrl: true });
  await waitFor(`document.querySelector('.search-bar input')`, 'search bar');
  await run(`$click('[data-test=search-by] button', 'Changes')`);
  await run(`$type('.search-bar input', 'MORE')`);
  await waitFor(
    `/1 of 1/.test(document.querySelector('.search-bar').textContent) && $t('.commit-panel', 'Polish login')`,
    'the commit that added the text',
  );
  await shot('06b-search-changes');
  // By path: the two commits that changed login.txt.
  await run(`$click('[data-test=search-by] button', 'Path')`);
  await run(`$type('.search-bar input', 'LOGIN.txt')`);
  await waitFor(`/ of 2/.test(document.querySelector('.search-bar').textContent)`, 'the commits that changed the file');
  await run(`$click('[data-test=search-by] button', 'Message')`);
  await key('Escape');
  ok('Ctrl+F searches by the text a commit added or removed, and by the path of a file it changed');
}

await run(`document.querySelector('.tool-caret').click()`);
await waitFor(`$t('.context-menu button', 'Pull (rebase)')`, 'pull menu');
await shot('07-pull-menu');
await key('Escape');
ok('Pull dropdown offers fetch and the three pull modes');

{
  // A fetch stuck on an ssh that never answers: Cancel in the status bar stops it.
  gitc(demo, 'remote', 'add', 'hung', 'ssh://example.invalid/x');
  gitc(demo, 'config', 'core.sshCommand', 'sleep 3138 #');
  await run(`document.querySelector('.tool-caret').click()`);
  await waitFor(`$t('.context-menu button', 'Fetch All')`, 'pull menu');
  await run(`$click('.context-menu button', 'Fetch All')`);
  await waitFor(`$t('.statusbar .sb-cancel', 'Cancel')`, 'Cancel in the status bar');
  await shot('07b-cancel-fetch');
  await run(`$click('.statusbar .sb-cancel', 'Cancel')`);
  await waitFor(
    `$t('.toast, .sb-note', 'Cancelled') && !document.querySelector('.statusbar .spinner')`,
    'fetch cancelled',
  );
  gitc(demo, 'config', '--unset', 'core.sshCommand');
  gitc(demo, 'remote', 'remove', 'hung');
  ok('a fetch stuck on ssh shows Cancel in the status bar, which stops it');
}

await waitFor(
  `document.querySelector('.viewing').textContent.includes('Viewing 4') && $t('.side-item.current', '${main}')`,
  'viewing counts + current branch row',
);
// branch names with "/" sit in folders
await waitFor(
  `$t('.side-item.folder', 'feature') && $all('.side-item').some((e) => e.title === 'feature/login' && e.querySelector('.item-name').textContent === 'login')`,
  'branch folders',
);

await run(`$ctx($t('.graph-scroll .graph-row', 'Commit number 2'))`);
const menuItems = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
// Past the first merge below HEAD there is no interactive rebase.
const expected = [
  'Checkout this commit',
  'Create branch here',
  'New worktree at this commit',
  'Create tag…',
  'Create annotated tag…',
  `Reset ${main} to this commit`,
  'Revert commit',
  'Bisect: find a bug that came in after this commit…',
  'Copy commit SHA',
  'Save as a patch',
];
if (JSON.stringify(menuItems) !== JSON.stringify(expected))
  throw new Error('commit menu: ' + JSON.stringify(menuItems));
await run(`$click('.context-menu .menu-item', 'Reset ${main} to this commit')`);
await waitFor(`$t('.context-menu.nested .menu-item', 'Mixed: changes stay, unstaged')`, 'reset submenu');
await shot('07b-reset-submenu');
await key('Escape');
// A commit the branch doesn't have yet can be cherry-picked and rebased onto.
await run(`$ctx($t('.graph-scroll .graph-row', 'Experiment'))`);
const otherItems = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
if (!otherItems.includes('Cherry pick commit') || !otherItems.includes(`Rebase ${main} onto this commit`))
  throw new Error('menu off the branch: ' + JSON.stringify(otherItems));
await key('Escape');
ok(
  'commit menu in the expected order, with Reset ▸ Soft / Mixed / Hard submenu; no cherry-pick or rebase for commits the branch has',
);

// interactive rebase panel: commits newest first, squashing the oldest is refused
await run(`$ctx($all('.graph-scroll .graph-row').find((r) => r.textContent.includes("Merge branch 'feature/login'")))`);
await run(`$click('.context-menu .menu-item', 'Interactive rebase: the commit after this one')`);
await waitFor(`$all('.rebase-row').length >= 1 && $t('.rebase-editor h3', 'Interactive Rebase')`, 'rebase editor');
const rebaseRows = await run(`return $all('.rebase-row .rebase-subject').map((e) => e.textContent)`);
const rebaseLog = gitc(demo, 'log', '--format=%s', 'HEAD^..HEAD').split('\n');
if (JSON.stringify(rebaseRows) !== JSON.stringify(rebaseLog))
  throw new Error(`rebase rows ${JSON.stringify(rebaseRows)} vs ${JSON.stringify(rebaseLog)}`);
await run(
  `const s = $all('.rebase-row select').at(-1); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'squash'); s.dispatchEvent(new Event('change', { bubbles: true }))`,
);
await waitFor(
  `$t('.rebase-editor .warn-text', 'no earlier commit') && $t('.rebase-editor button', 'Start Rebase').disabled`,
  'squash of oldest refused',
);
await shot('07c-interactive-rebase');
await run(`$click('.modal button', 'Cancel Rebase')`);
ok(`interactive rebase panel lists the commits after the chosen one and refuses squashing the oldest`);

await run(`$tool('Branch').querySelector('.tool-btn').click()`);
await waitFor(`document.querySelector('.graph-row.wip .ref-input')`, 'inline branch input on WIP row');
await run(
  `const i = document.querySelector('.ref-input'); $type(i, 'feature/inline'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`,
);
await waitFor(`$all('.tb-big')[1]?.textContent === 'feature/inline'`, 'inline branch checked out');
await shot('07c-inline-branch');
await key('z', { ctrl: true });
await waitFor(
  `$all('.tb-big')[1]?.textContent === '${main}' && !$t('.ref-label', 'feature/inline')`,
  'undo inline branch',
);
if (gitc(demo, 'branch', '--list', 'feature/inline')) throw new Error('undo did not delete branch');
ok('toolbar Branch opens an inline name field in the graph; Enter creates + checks out; Ctrl+Z removes it');

await run(`$ctx($t('.ref-label', 'experiment'))`);
const labelMenu = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
for (const want of [
  `Rebase ${main} onto experiment`,
  `Fast-forward ${main} to experiment`,
  `Merge experiment into ${main}`,
  'Checkout experiment',
  'Rename experiment',
  'Delete experiment',
  'Copy branch name',
]) {
  if (!labelMenu.includes(want)) throw new Error('branch menu missing ' + want + ': ' + JSON.stringify(labelMenu));
}
await run(`$click('.context-menu .menu-item', 'Rename experiment')`);
await waitFor(`document.querySelector('.ref-input')?.value === 'experiment'`, 'inline rename field');
await run(
  `const i = document.querySelector('.ref-input'); $type(i, 'experiment-2'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`,
);
await waitFor(`$t('.ref-label', 'experiment-2')`, 'renamed label');
if (!gitc(demo, 'branch', '--list', 'experiment-2')) throw new Error('rename failed');
ok('branch label menu (Rebase / Fast-forward / Merge / Checkout / Rename / Delete); inline rename');

// Drag and drop: drop a branch on another for merge / rebase / reset / fast-forward
{
  await run(`window.$drag = (src, dst) => {
    const dt = new DataTransfer(); const r = dst.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 10, clientY: r.top + 10 };
    src.dispatchEvent(new DragEvent('dragstart', at));
    dst.dispatchEvent(new DragEvent('dragenter', at)); dst.dispatchEvent(new DragEvent('dragover', at));
    const over = dst.classList.contains('drop-over');
    dst.dispatchEvent(new DragEvent('drop', at)); src.dispatchEvent(new DragEvent('dragend', at));
    return over;
  }; return true`);
  const label = (n) =>
    `$all('.graph-row .ref-label').find((e) => e.querySelector('.ref-name').textContent === ${JSON.stringify(n)})`;
  const items = () => run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
  if (!(await run(`return $drag(${label('experiment-2')}, ${label(main)})`)))
    throw new Error('drop target not highlighted');
  await waitFor(`$t('.context-menu .menu-item', 'Merge experiment-2 into ${main}')`, 'drop menu');
  let got = await items();
  for (const want of [
    `Merge experiment-2 into ${main}`,
    `Rebase experiment-2 onto ${main}`,
    `Interactive Rebase experiment-2 onto ${main}`,
  ]) {
    if (!got.includes(want)) throw new Error('drop menu missing ' + want + ': ' + JSON.stringify(got));
  }
  await shot('07d-drag-drop-menu');
  await key('Escape');
  // the checked-out branch dropped on another can also be reset there
  await run(`$drag(${label(main)}, ${label('experiment-2')})`);
  await waitFor(`$t('.context-menu .menu-item', 'Reset ${main} to this commit')`, 'reset on drop');
  got = await items();
  for (const want of [`Merge ${main} into experiment-2`, `Rebase ${main} onto experiment-2`])
    if (!got.includes(want)) throw new Error('drop menu missing ' + want + ': ' + JSON.stringify(got));
  await key('Escape');
  // fast-forward a branch that isn't checked out, from the left panel onto the graph
  gitc(demo, 'branch', 'dnd-ff', `${main}~1`);
  await waitFor(`${label('dnd-ff')} && $all('.side-item').find((e) => e.title === 'dnd-ff')`, 'dnd-ff branch shown');
  await run(`$drag($all('.side-item').find((e) => e.title === '${main}'), ${label('dnd-ff')})`);
  await waitFor(`$t('.context-menu .menu-item', 'Fast-forward dnd-ff to ${main}')`, 'fast-forward on drop');
  await run(`$click('.context-menu .menu-item', 'Fast-forward dnd-ff to ${main}')`);
  await waitFor(`$t('.toast, .sb-note', 'Fast-forwarded dnd-ff')`, 'fast-forwarded');
  if (gitc(demo, 'rev-parse', 'dnd-ff') !== gitc(demo, 'rev-parse', main)) throw new Error('dnd-ff not fast-forwarded');
  if (gitc(demo, 'branch', '--show-current') !== main) throw new Error('fast-forward changed the checked-out branch');
  // a ref can't be dropped on one at the same commit
  if (await run(`return $drag($all('.side-item').find((e) => e.title === 'dnd-ff'), ${label(main)})`))
    throw new Error('same-commit drop accepted');
  if (await run(`return !!document.querySelector('.context-menu')`)) throw new Error('menu for a same-commit drop');
  gitc(demo, 'branch', '-D', 'dnd-ff');

  // Merge into a branch that isn't checked out: it merges
  // there (a merge commit, though a fast-forward was possible) and comes back
  // with the uncommitted changes restored.
  gitc(demo, 'branch', 'dnd-into', `${main}~1`);
  const dirty = gitc(demo, 'status', '--porcelain');
  await waitFor(`${label('dnd-into')}`, 'dnd-into shown');
  await run(`$drag($all('.side-item').find((e) => e.title === '${main}'), ${label('dnd-into')})`);
  await waitFor(
    `$t('.context-menu .menu-item', 'Fast-forward dnd-into to ${main}') && $t('.context-menu .menu-item', 'Merge ${main} into dnd-into')`,
    'fast-forward and merge offered',
  );
  await run(`$click('.context-menu .menu-item', 'Merge ${main} into dnd-into')`);
  await waitFor(
    `$t('.toast, .sb-note', 'Merged ${main} into dnd-into')`,
    'merged into a branch that is not checked out',
    15000,
  );
  if (gitc(demo, 'branch', '--show-current') !== main) throw new Error('merge did not come back to ' + main);
  if (gitc(demo, 'rev-list', '--parents', '-n', '1', 'dnd-into').split(' ').length !== 3)
    throw new Error('merge fast-forwarded instead of making a merge commit');
  if (gitc(demo, 'status', '--porcelain') !== dirty || gitc(demo, 'stash', 'list').includes('Auto stash before merge'))
    throw new Error('uncommitted changes not restored');
  gitc(demo, 'branch', '-D', 'dnd-into');

  // Several commits selected, then the branch dropped: "Rebase onto X > 2 selected commits".
  // (The fixture's uncommitted edits are set aside, so they come back exactly.)
  gitc(demo, 'stash', 'push', '-q', '--include-untracked', '-m', 'ui test: set aside');
  gitc(demo, 'switch', '-q', '-c', 'dnd-sel');
  for (const n of [1, 2]) {
    fs.writeFileSync(path.join(demo, `sel-${n}.txt`), `${n}\n`);
    gitc(demo, 'add', `sel-${n}.txt`);
    gitc(demo, 'commit', '-q', '-m', `Select ${n}`);
  }
  const pick = (subject, mods = '') =>
    run(
      `$all('.graph-scroll .graph-row').find((r) => r.querySelector('.msg-text')?.textContent === '${subject}').dispatchEvent(new MouseEvent('click', { bubbles: true, ${mods} }))`,
    );
  await waitFor(
    `${label('dnd-sel')} && $all('.graph-scroll .msg-text').some((e) => e.textContent === 'Select 1')`,
    'selected-commit branch shown',
    10000,
  );
  await pick('Select 2');
  await pick('Select 1', 'ctrlKey: true');
  await waitFor(`$t('.commit-head', '2 commits selected')`, 'two commits selected');
  await run(`$drag(${label('dnd-sel')}, ${label('experiment-2')})`);
  await waitFor(
    `$t('.context-menu .menu-item', 'Rebase onto experiment-2') && $t('.context-menu .menu-item', 'Interactive Rebase onto experiment-2')`,
    'selected-commits rebase menus',
  );
  await run(`$click('.context-menu .menu-item', 'Rebase onto experiment-2')`);
  await waitFor(
    `$t('.context-menu.nested .menu-item', '2 selected commits') && $t('.context-menu.nested .menu-item', 'All of dnd-sel')`,
    'selected commits or all',
  );
  await shot('07e-drag-selected-commits');
  await run(`$click('.context-menu.nested .menu-item', '2 selected commits')`);
  await run(`$click('.modal button', 'Rebase')`);
  await waitFor(`$t('.toast, .sb-note', 'Rebased 2 commits onto experiment-2')`, 'selected commits rebased', 15000);
  if (gitc(demo, 'rev-parse', 'dnd-sel~2') !== gitc(demo, 'rev-parse', 'experiment-2'))
    throw new Error('only the selected commits should sit on experiment-2');
  if (gitc(demo, 'log', '--format=%s', '-2', 'dnd-sel') !== 'Select 2\nSelect 1')
    throw new Error('selected commits not kept');
  gitc(demo, 'switch', '-q', main);
  gitc(demo, 'branch', '-D', 'dnd-sel');
  gitc(demo, 'stash', 'pop', '-q');
  if (gitc(demo, 'status', '--porcelain') !== dirty)
    throw new Error('uncommitted changes not back after the rebase test');
  ok(
    'drag a branch label (graph or left panel) onto another: merge / rebase / interactive rebase / reset / fast-forward menu; fast-forward moves a branch that is not checked out; merging into one merges there (merge commit) and comes back; with commits selected, "Rebase onto X" moves just those',
  );
}

// hide a branch from the graph with the eye in the left panel, then show all
await waitFor(`$t('.graph-scroll .msg-text', 'Experiment')`, 'experiment commit visible');
await run(
  `$all('.side-item').find((e) => e.querySelector('.item-name')?.textContent.startsWith('experiment')).querySelector('.ref-view button').click()`,
);
await waitFor(
  `!$t('.graph-scroll .msg-text', 'Experiment') && $t('.viewing', 'Viewing 3/4') && $t('.viewing .show-all', 'Show All')`,
  'experiment hidden',
);
await shot('07a-hidden-branch');
await run(`$click('.viewing .show-all')`);
await waitFor(
  `$t('.graph-scroll .msg-text', 'Experiment') && !document.querySelector('.viewing .show-all')`,
  'experiment shown again',
);
ok('hide a branch from the graph from the left panel; Show all brings it back');

// worktree from the branch menu, listed in the left panel, removed again
await run(`$ctx($all('.side-item').find((e) => e.title === 'feature/login'))`);
await run(`$click('.context-menu .menu-item', 'Create worktree from feature/login')`);
await waitFor(`$t('.modal h3', 'Create worktree from feature/login')`, 'worktree dialog');
const wtPath = path.join(fixture, 'demo-feature-login');
await run(
  `const f = $all('.modal .field input').find((i) => i.value.endsWith('demo-feature-login')); if (!f) throw new Error('no folder field'); $all('.modal input[type=checkbox]').forEach((c) => c.checked && c.click()); $click('.modal button[type=submit]')`,
);
await waitFor(`$t('.side-head', 'Worktrees') && $t('.side-item', 'demo-feature-login')`, 'worktree listed');
if (!fs.existsSync(path.join(wtPath, 'login.txt'))) throw new Error('worktree not checked out');
await shot('07f-worktrees');
await run(`$ctx($t('.side-item', 'demo-feature-login'))`);
await run(`$click('.context-menu .menu-item', 'Remove worktree')`);
await run(`$click('.modal button', 'Remove')`);
await waitFor(`!$t('.side-item', 'demo-feature-login')`, 'worktree removed');
if (fs.existsSync(wtPath)) throw new Error('worktree folder left behind');
ok('create a worktree from a branch, see it under Worktrees, remove it');

// a real merge conflict, resolved in the app
gitc(demo, 'switch', '-q', '-c', 'clash');
fs.writeFileSync(path.join(demo, 'README.md'), 'clash version\n');
gitc(demo, 'commit', '-q', '-m', 'Clash README', '--', 'README.md');
gitc(demo, 'switch', '-q', `${main}`);
fs.writeFileSync(path.join(demo, 'README.md'), 'main version\n');
gitc(
  demo,
  'commit',
  '-q',
  '-m',
  'Main README',
  '-m',
  'Co-authored-by: Ann Lee <ann@example.com>',
  '--author',
  'Rae Author <rae@example.com>',
  '--',
  'README.md',
);
await run(`$click('.tb-right .icon-btn, .icon-btn[title="Refresh"]')`).catch(() => {});
await waitFor(`$t('.ref-label', 'clash')`, 'clash branch visible', 15000);
await run(`$ctx($t('.ref-label', 'clash'))`);
const dirtyBeforeMerge = gitc(demo, 'diff', '--name-only', 'HEAD').split('\n').filter(Boolean).length;
if (!dirtyBeforeMerge) throw new Error('fixture: expected uncommitted changes before the merge');
await run(`$click('.context-menu .menu-item', 'Merge clash into ${main}')`);
await waitFor(
  `document.querySelector('.conflict-banner')?.textContent.includes('merge clash into ${main}')`,
  'conflict banner',
  15000,
);
await run(`$click('.graph-row.wip')`);
await waitFor(
  `$t('.wip-title', 'Merge conflicts detected') && document.querySelector('.op-line').textContent.replace(/\\s+/g, ' ').includes('Merging clash into ${main}') && $t('.btn-outline', 'Mark all resolved')`,
  'conflict panel',
);
// --autostash set the uncommitted changes aside; the header says so.
await waitFor(
  `document.querySelector('[data-test=set-aside]')?.textContent.startsWith('${dirtyBeforeMerge} file')`,
  'set-aside note',
);
// The banner and panel tell the user; no error toast repeats it.
await sleep(1500);
if (await run(`return !!document.querySelector('.toast.error')`))
  throw new Error('conflict also shown as an error toast');
await shot('07d-conflict');
// three-way merge tool: take a line from each side, the output follows
await run(`$click('.file-row', 'README.md')`);
await waitFor(
  `$t('.merge-side-head.a', '${main}') && $t('.merge-side-head.b', 'clash') && $t('.merge-title', 'README.md')`,
  'merge editor',
);
// Before anything is taken the output still has conflict markers: counted,
// and their line numbers stand out.
await waitFor(
  `$t('[data-test=marker-count]', 'conflict marker line') && $all('.merge-gutter .marker').length >= 3`,
  'markers highlighted in the output',
);
await run(`$click('.merge-side:nth-child(1) .merge-line.pick', 'main version')`);
await run(`$click('.merge-side:nth-child(2) .merge-line.pick', 'clash version')`);
await waitFor(
  `document.querySelector('.merge-output').value === 'main version\\nclash version\\n' && $t('.merge-nav', '1 of 1 conflict resolved')`,
  'merge output built from taken lines',
);
if (await run(`return !!document.querySelector('[data-test=marker-count]')`)) throw new Error('markers still counted');
await shot('07e-merge-editor');
await run(`$click('.modal button', 'Cancel')`);
await run(`$ctx($t('.file-row', 'README.md'))`);
await run(`$click('.context-menu .menu-item', 'Take incoming (clash)')`);
await waitFor(`!document.querySelector('.conflict-banner') && $t('.group-head', 'Staged (1)')`, 'resolved');
// Mark conflicted undoes Mark resolved
await run(`$click('.file-action', 'Mark conflicted')`);
await waitFor(`$t('.group-head', 'Conflicted Files (1)')`, 'conflicted again');
await run(`$ctx($t('.file-row', 'README.md'))`);
await run(`$click('.context-menu .menu-item', 'Take incoming (clash)')`);
await waitFor(`!document.querySelector('.conflict-banner') && $t('.group-head', 'Staged (1)')`, 'resolved again');
if (fs.readFileSync(path.join(demo, 'README.md'), 'utf8') !== 'clash version\n')
  throw new Error('take incoming wrong content');
await waitFor(`document.querySelector('.summary').value.startsWith("Merge branch 'clash'")`, 'merge message prefilled');
await run(`$click('.commit-btn')`);
await waitFor(`$t('.toast, .sb-note', 'Committed') && !document.querySelector('.op-line')`, 'merge committed');
if (gitc(demo, 'log', '-1', '--format=%P').split(' ').length !== 2) throw new Error('not a merge commit');
ok(
  `merge conflict: orange WIP banner (no duplicate error toast), files set aside, "Merge conflicts detected", "Merging clash into ${main}", Take incoming, merge commit`,
);

// Undo of the commit that finished the merge undoes the whole merge (not a
// half-done one that would lose its second parent); Redo brings it back.
const mergeCommit = gitc(demo, 'rev-parse', 'HEAD');
const preMerge = gitc(demo, 'rev-parse', 'HEAD^1');
await waitFor(`$tool('Undo').querySelector('.tool-btn').title.startsWith('Undo merge clash')`, 'undo merge offered');
await run(`$tool('Undo').querySelector('.tool-btn').click()`);
await waitFor(`$t('.toast, .sb-note', 'Undid merge clash')`, 'merge undone');
if (gitc(demo, 'rev-parse', 'HEAD') !== preMerge) throw new Error('undo merge: HEAD not back before the merge');
if (fs.existsSync(path.join(demo, '.git', 'MERGE_HEAD'))) throw new Error('undo merge left a merge in progress');
if (fs.readFileSync(path.join(demo, 'README.md'), 'utf8') !== 'main version\n')
  throw new Error('undo merge kept its changes');
await run(`$tool('Redo').querySelector('.tool-btn').click()`);
await waitFor(`$t('.toast, .sb-note', 'Redid merge clash')`, 'merge redone');
if (gitc(demo, 'rev-parse', 'HEAD') !== mergeCommit) throw new Error('redo merge did not restore the merge commit');
ok('Undo after finishing a conflicted merge undoes the merge; Redo restores the merge commit');

await openPrefs('UI Customization');
await run(`$t('.pref-control .check', 'Show Gravatar profile pictures').querySelector('input').click()`);
await waitFor(`$t('.modal .dialog-msg', 'gravatar.com')`, 'gravatar consent dialog');
await run(`$click('.modal button', 'Turn on')`);
await waitFor(
  `$t('.pref-control .check', 'Show Gravatar profile pictures').querySelector('input').checked`,
  'gravatar enabled',
);
await key('Escape');
await waitFor(`!document.querySelector('.prefs')`, 'preferences closed');
ok('Preferences gear: Gravatar pictures are opt-in behind a consent prompt');
await run(`$click('.graph-scroll .graph-row', 'Merge branch')`);
await waitFor(`$t('.commit-subject', 'Merge branch') && document.querySelector('.change-counts')`, 'commit panel');
await run(`$click('.seg button', 'Tree')`);
await shot('08-commit-panel');
await run(`$click('.seg button', 'Path')`);
ok('commit context menu, commit panel with change counts and Path/Tree toggle');
await run(`$click('.graph-scroll .graph-row', 'Main README')`);
await waitFor(
  `$t('.commit-subject', 'Main README') && $t('.coauthors', 'Co-authors:') && $all('.coauthors .avatar').length === 1
  && $t('.coauthors .coauthor-name', 'Ann Lee') && $t('.author-people .person', 'committed')`,
  'co-author and committer rows',
);
await shot('08b-commit-coauthors');
ok('commit panel: co-author avatars and a committer row');

// --- private clone opens in a new tab ---
await run(`$all('.tb-picker')[0].click()`);
await run(`$click('.context-menu button', 'Clone repository')`);
await waitFor(`$t('.modal h3', 'Clone a repository')`, 'clone dialog');
await run(
  `const i = $all('.modal input'); $type(i[0], 'http://127.0.0.1:${gitPort}/private.git'); $type(i[1], ${JSON.stringify(fixture)}); $type(i[2], 'private-clone');`,
);
await shot('09-clone-dialog');
await run(`$click('.modal button[type=submit]')`);
for (const [label, value] of [
  ['Username', 'alice'],
  ['Password', 's3cret'],
]) {
  await waitFor(`$t('.modal .dialog-msg', '${label}')`, `askpass ${label}`);
  if (label === 'Password') await shot('10-askpass');
  await run(`$type('.modal input', '${value}'); $click('.modal button[type=submit]')`);
}
await waitFor(
  `$all('.tab').length === 2 && document.querySelector('.tab.active .tab-name')?.textContent === 'private-clone'`,
  'clone in new tab',
  30000,
);
await waitFor(`$all('.graph-scroll .graph-row').length >= 8`, 'cloned graph');
ok('private repo cloned through in-app login and opened in a second tab');

// --- the Clone dialog remembers the "Clone into" folder ---
{
  const parentField = `$t('.modal .field', 'Clone into').querySelector('input')`;
  await run(`$all('.tb-picker')[0].click()`);
  await run(`$click('.context-menu button', 'Clone repository')`);
  await waitFor(`${parentField}.value === ${JSON.stringify(fixture)}`, 'last clone folder filled in');
  await run(`$type(${parentField}, '/somewhere/else')`);
  await run(`$click('[data-test=clone-recent-parents]')`);
  await waitFor(`$t('.context-menu .menu-item', ${JSON.stringify(fixture)})`, 'recent folders listed');
  await shot('10b-clone-recent-folders');
  await run(`$click('.context-menu .menu-item', ${JSON.stringify(fixture)})`);
  await waitFor(
    `${parentField}.value === ${JSON.stringify(fixture)} && !document.querySelector('.context-menu')`,
    'recent folder picked',
  );
  await run(`$click('.modal button', 'Cancel')`);
  await waitFor(`!document.querySelector('.modal')`, 'clone dialog closed');
  ok('Clone dialog: the last "Clone into" folder is filled in, and recent folders can be picked from a dropdown');
}

const clone = path.join(fixture, 'private-clone');
fs.writeFileSync(path.join(clone, 'pushed.txt'), 'hello\n');
await waitFor(`$t('.group-head', 'Unstaged (1)')`, 'new file detected', 10000);
await run(`$click('.btn-outline', 'Stage All Changes')`);
await waitFor(`$t('.group-head', 'Staged (1)')`, 'staged');
await run(`$type('.summary', 'Push over authenticated HTTP')`);
await waitFor(`$commitOptions() && $t('.commit-options label', 'Push after committing')`, 'commit options open');
await run(`$t('.commit-options label', 'Push after committing').querySelector('input').click()`);
await waitFor(
  `document.querySelector('.commit-btn').textContent.includes('Commit Changes to 1 File and Push')`,
  'and Push label',
);
await shot('10b-commit-and-push');
await run(`$click('.commit-btn')`);
for (const value of ['alice', 's3cret']) {
  await waitFor(`document.querySelector('.modal input')`, 'push credentials');
  await run(`$type('.modal input', '${value}'); $click('.modal button[type=submit]')`);
}
await waitFor(`$t('.toast, .sb-note', 'Push complete')`, 'push complete', 30000);
if (gitc(path.join(fixture, 'private.git'), 'log', '-1', '--format=%s', 'main') !== 'Push over authenticated HTTP')
  throw new Error('push missing on remote');
await shot('11-private-tab');
ok('"Commit Changes to 1 File and Push" committed and pushed (with login) to the private remote');

// rejected push: the dialog says who pushed what, and force push replaces exactly that
const privateBare = path.join(fixture, 'private.git');
gitc(clone, 'remote', 'set-url', 'origin', privateBare);
const otherPusher = path.join(fixture, 'other-pusher');
gitc(fixture, 'clone', '-q', privateBare, otherPusher);
fs.writeFileSync(path.join(otherPusher, 'theirs.txt'), 'theirs\n');
gitc(otherPusher, 'add', '.');
gitc(otherPusher, 'commit', '-q', '--author=Bea <bea@example.com>', '-m', 'From Bea');
gitc(otherPusher, 'push', '-q', 'origin', 'HEAD');
gitc(clone, 'commit', '-q', '--allow-empty', '-m', 'Mine, pushed over Bea');
await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'Mine, pushed over Bea'`, 'local commit shown');
await waitFor(`!document.querySelector('.toast')`, 'earlier toasts gone', 15000);
await run(`$tool('Push').querySelector('.tool-btn').click()`);
await waitFor(`$t('.modal h3', 'Push rejected')`, 'push rejected dialog', 30000);
const rejected = await run(`return document.querySelector('.modal .dialog-msg').textContent`);
if (!rejected.includes("origin/main has 1 commit by Bea that your branch doesn't have")) throw new Error(rejected);
await run(`$click('.modal button', 'Force push')`);
await waitFor(`$t('.toast, .sb-note', 'Force push complete')`, 'force push complete', 30000);
if (gitc(privateBare, 'log', '-1', '--format=%s', 'main') !== 'Mine, pushed over Bea')
  throw new Error('force push missing on remote');
ok(`a rejected push names who pushed ("${rejected.split('\n')[0]}"), and force push replaces that commit`);

// Enter on a rejected push must never force: Pull and push has the focus, and keeps Bea's commit
fs.writeFileSync(path.join(otherPusher, 'theirs2.txt'), 'theirs again\n');
gitc(otherPusher, 'fetch', '-q');
gitc(otherPusher, 'reset', '-q', '--hard', 'origin/main');
gitc(otherPusher, 'add', '.');
gitc(otherPusher, 'commit', '-q', '--author=Bea <bea@example.com>', '-m', 'From Bea again');
gitc(otherPusher, 'push', '-q', 'origin', 'HEAD');
gitc(clone, 'commit', '-q', '--allow-empty', '-m', 'Mine, after Bea again');
await waitFor(
  `$all('.graph-scroll .msg-text')[0]?.textContent === 'Mine, after Bea again'`,
  'second local commit shown',
);
await waitFor(`!document.querySelector('.toast')`, 'force push toast gone', 15000);
await run(`$tool('Push').querySelector('.tool-btn').click()`);
await waitFor(`$t('.modal h3', 'Push rejected')`, 'second push rejected dialog', 30000);
const focusedChoice = await run(`return document.activeElement.textContent`);
if (focusedChoice !== 'Pull and push') throw new Error(`focused: ${focusedChoice}`);
await run(`$click('.modal button', 'Pull and push')`);
await waitFor(`$t('.toast, .sb-note', 'Push complete')`, 'pull and push complete', 30000);
const remoteLog = gitc(privateBare, 'log', '--format=%s', 'main');
if (!remoteLog.includes('From Bea again') || !remoteLog.includes('Mine, after Bea again')) throw new Error(remoteLog);
ok('a rejected push focuses "Pull and push", which keeps the other commit and pushes ours');

// An action keeps to the repository it started in: Commit and Push here, then
// switch to the demo tab while a slow hook holds up the commit. The push must
// still go to this repository's remote, not run in demo.
{
  const hook = path.join(clone, '.git', 'hooks', 'pre-commit');
  fs.writeFileSync(hook, '#!/bin/sh\nsleep 2\n', { mode: 0o755 });
  fs.writeFileSync(path.join(clone, 'raced.txt'), 'raced\n');
  await waitFor(`$t('.group-head', 'Unstaged (1)')`, 'raced file detected', 10000);
  await run(`$click('.btn-outline', 'Stage All Changes')`);
  await waitFor(`$t('.group-head', 'Staged (1)')`, 'raced file staged');
  await run(`$type('.summary', 'Pushed from the tab it started in')`);
  await waitFor(`$t('.commit-btn', 'and Push')`, 'push after committing still on');
  await run(`$click('.commit-btn'); $click('.tab', 'demo')`);
  await waitFor(`$all('.tb-big')[0]?.textContent === 'demo'`, 'on the demo tab while the commit runs');
  const end = Date.now() + 30000;
  while (gitc(privateBare, 'log', '-1', '--format=%s', 'main') !== 'Pushed from the tab it started in') {
    if (Date.now() > end) throw new Error('the push left its repository when the tab changed');
    await sleep(200);
  }
  fs.rmSync(hook);
  await run(`$click('.tab', 'private-clone')`);
  await waitFor(
    `$all('.tb-big')[0]?.textContent === 'private-clone' && $all('.graph-scroll .msg-text')[0]?.textContent === 'Pushed from the tab it started in'`,
    'back on private-clone',
  );
  ok('Commit and Push finishes in its own repository when the user switches tabs while it runs');
}

// Back on a tab seen before: its graph shows on the next frame, not a skeleton,
// and the status bar shows a spinner while it refreshes.
await run(`
  // A refresh may already be running (window focus, the file watcher).
  window.$sawUpdating = !!document.querySelector('[data-test=sb-updating]');
  window.$updatingObserver = new MutationObserver(() => {
    if (document.querySelector('[data-test=sb-updating]')) window.$sawUpdating = true;
  });
  window.$updatingObserver.observe(document.querySelector('.statusbar'), { childList: true, subtree: true });
`);
const backOnDemo = await run(
  `$click('.tab', 'demo'); await new Promise(requestAnimationFrame); return { name: $all('.tb-big')[0]?.textContent, rows: $all('.graph-scroll .graph-row').length, loading: !!document.querySelector('[aria-label="Loading repository"], [aria-label="Loading the branch"]') }`,
);
if (backOnDemo.name !== 'demo' || !backOnDemo.rows || backOnDemo.loading)
  throw new Error(`tab switch: ${JSON.stringify(backOnDemo)}`);
await waitFor(
  `$all('.tb-big')[0]?.textContent === 'demo' && $all('.graph-scroll .msg-text')[0]?.textContent.startsWith("Merge branch 'clash'")`,
  'switch back to demo tab',
);
await waitFor(`$sawUpdating && !document.querySelector('[data-test=sb-updating]')`, 'updating spinner came and went');
await run(`window.$updatingObserver.disconnect()`);
ok('switching back to a tab shows its repository at once, then refreshes it with a spinner in the status bar');

// tab groups: group a tab, name and colour it, add another tab, collapse, ungroup
await run(`$ctx($t('.tab', 'demo')); return true`);
await run(`$click('.context-menu .menu-item', 'Add tab to new group')`);
await waitFor(
  `document.activeElement?.dataset.test === 'tab-group-name' && document.querySelector('.tab-group .tab-group-label.empty')`,
  'group editor opens on the new group',
);
await run(
  `$type('[data-test=tab-group-name]', 'Work'); $click('.tab-group-swatch[title=Green]'); $enter(document.querySelector('[data-test=tab-group-name]'))`,
);
await waitFor(
  `!document.querySelector('.context-menu') && $t('.tab-group-label', 'Work') && $t('.tab.grouped', 'demo')?.style.getPropertyValue('--group-color') === 'var(--group-green)'`,
  'named green group',
);
await run(`$ctx($t('.tab', 'private-clone')); return true`);
await run(`$click('.context-menu .menu-item', 'Add tab to group')`);
await run(`$click('.context-menu.nested .menu-item', 'Work')`);
await waitFor(`$all('.tab.grouped').length === 2`, 'second tab joins the group');
await waitFor(`(await window.octa.uiPrefs()).data.tabs?.groups?.length === 1`, 'tab groups saved');
const savedTabs = await run(`return (await window.octa.uiPrefs()).data.tabs`);
if (
  JSON.stringify(savedTabs.groups) !== JSON.stringify([{ title: 'Work', color: 'green', collapsed: false }]) ||
  JSON.stringify(savedTabs.tabGroups) !== '[0,0]'
)
  throw new Error('tab groups not saved: ' + JSON.stringify(savedTabs));
await shot('11b-tab-group');
// Collapsing hides the group's tabs; with no other tab, a new one opens.
const tabsInGroup = await run(`return $all('.tab').length`);
await run(`$click('.tab-group')`);
await waitFor(
  `document.querySelector('.tab-group.collapsed .tab-group-count')?.textContent === '2' && !document.querySelector('.tab.grouped') && document.querySelector('.tab.active .tab-name')?.textContent === 'New tab'`,
  'collapsed group',
);
await run(`$click('.tab-group')`);
await waitFor(`$all('.tab.grouped').length === 2`, 'expanded group');
await run(`$all('.tab').find((t) => !t.classList.contains('grouped')).querySelector('.tab-close').click()`);
await waitFor(`$all('.tab').length === ${tabsInGroup}`, 'new tab closed');
await run(`$ctx(document.querySelector('.tab-group')); return true`);
await run(`$click('.context-menu .menu-item', 'Ungroup')`);
await waitFor(`!document.querySelector('.tab-group') && !document.querySelector('.tab.grouped')`, 'ungrouped');
// Dragging a tab onto the middle of another groups the two.
await run(`
  window.$drag = (type, el) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: window.$dt, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); };
  window.$dt = new DataTransfer();
  $drag('dragstart', $t('.tab', 'private-clone'));
  return true;
`);
await run(`$drag('dragover', $t('.tab', 'demo')); return true`);
await waitFor(`$t('.tab', 'demo').classList.contains('drop-into')`, 'middle of a tab shows the group drop');
await run(`$drag('drop', $t('.tab', 'demo')); return true`);
await waitFor(
  `$all('.tab.grouped').length === 2 && document.activeElement?.dataset.test === 'tab-group-name'`,
  'drop groups the two tabs and opens the editor',
);
await key('Escape');
await run(`$ctx(document.querySelector('.tab-group')); return true`);
await run(`$click('.context-menu .menu-item', 'Ungroup')`);
await waitFor(`!document.querySelector('.tab-group')`, 'ungrouped again');
await run(`$click('.tab', 'demo')`);
await waitFor(`$all('.tb-big')[0]?.textContent === 'demo'`, 'demo active again');
ok(
  'tab groups: Add tab to new group opens the editor (name, colour), Add tab to group › Work, saved with the tabs, the label collapses and expands the group, Ungroup; a tab dropped on the middle of another groups them',
);

// image diff: old and new side by side, then the difference overlay
fs.writeFileSync(path.join(demo, 'logo.png'), png(4, 4, [200, 30, 30]));
gitc(demo, 'add', 'logo.png');
gitc(demo, 'commit', '-qm', 'Add logo');
fs.writeFileSync(path.join(demo, 'logo.png'), png(6, 3, [30, 30, 200]));
await waitFor(`$t('.file-row', 'logo.png')`, 'changed image listed', 10000);
await run(`$click('.file-row', 'logo.png')`);
await waitFor(
  `$all('.image-pane img').length === 2 && $all('.image-pane img').every((i) => i.naturalWidth > 0)`,
  'old and new images',
);
const dims = await run(`return $all('.image-pane .small').map((e) => e.textContent)`);
if (!/^4 × 4 px/.test(dims[0]) || !/^6 × 3 px/.test(dims[1])) throw new Error('image sizes: ' + dims);
await shot('12-image-diff');
await run(`$t('.image-diff label', 'Show the difference').querySelector('input').click()`);
await waitFor(`document.querySelector('.image-frame.overlay img.blend')`, 'overlay');
await key('Escape');
gitc(demo, 'checkout', '--', 'logo.png');
ok(`image diff shows the old and new image (${dims.join(' / ')}) and a difference overlay`);

// commit signing: set up SSH signing for this repository, commit signed by default
// In the SSH folder (GITOCTA_SSH_DIR), so the dialog lists it to pick.
const sshKey = path.join(path.dirname(shotsDir), 'ssh', 'signing-key');
fs.mkdirSync(path.dirname(sshKey), { recursive: true });
execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'ada@example.com', '-f', sshKey]);
await openPrefs('Commit Signing');
await waitFor(`$t('.pref-control button', 'Settings for demo')`, 'signing page');
await run(`$click('.pref-control button', 'Settings for demo')`);
await waitFor(`$t('.modal h3', 'Commit Signing')`, 'signing dialog');
await run(`$click('.modal .seg button', 'SSH')`);
await waitFor(`$t('.modal .warn-text', 'SSH signing needs a key')`, 'key required');
// The listed key fills the field when picked.
await waitFor(`$t('.modal .key-choice', 'signing-key.pub (ada@example.com)')`, 'ssh key listed');
await run(`$click('.modal .key-choice', 'signing-key.pub')`);
await waitFor(
  `$t('.modal .field', 'Signing key').querySelector('input').value === ${JSON.stringify(sshKey + '.pub')} && $t('.modal .key-choice.on', 'signing-key.pub')`,
  'ssh key picked',
);
await run(
  `$t('.modal .check', 'Sign every commit').querySelector('input').click(); $click('.modal .seg button', 'This repository')`,
);
await shot('13-signing-dialog');
await run(`$click('.modal button[type=submit]')`);
await waitFor(`$t('.toast, .sb-note', 'Saved commit signing settings for this repository')`, 'signing saved');
// Preferences search keeps the matching sections and marks the setting.
await run(`$type('[data-test=prefs-search]', 'word wrap')`);
await waitFor(
  `$all('.pref-nav').map((b) => b.textContent.trim()).join() === 'Editor' && $t('.prefs-page h2', 'Editor') && $t('.pref-row.pref-hit', 'Word Wrap')`,
  'search finds Word Wrap',
);
await run(`$type('[data-test=prefs-search]', 'no such setting')`);
await waitFor(`$t('.pref-none', 'No settings match') && !$all('.pref-nav').length`, 'search without matches');
await run(`$type('[data-test=prefs-search]', '')`);
await waitFor(`$all('.pref-nav').length > 10 && !document.querySelector('.pref-hit')`, 'search cleared');
await run(`$click('.pref-exit')`);
if (gitc(demo, 'config', 'gpg.format') !== 'ssh' || gitc(demo, 'config', 'commit.gpgsign') !== 'true')
  throw new Error('signing config not written');
await waitFor(
  `$commitOptions() && $t('.commit-options .check', 'Sign commit (SSH)')?.querySelector('input').checked`,
  'sign commit on by default',
);
fs.writeFileSync(path.join(demo, 'signed.txt'), 'signed\n');
gitc(demo, 'add', 'signed.txt');
await waitFor(`$t('.file-row', 'signed.txt')`, 'staged file');
await waitFor(`!document.querySelector('.toast')`, 'earlier toasts gone', 15000);
await waitFor(`$commitOptions() && $t('.commit-options label', 'Push after committing')`, 'commit options open');
await run(
  `const push = $t('.commit-options label', 'Push after committing').querySelector('input'); if (push.checked) push.click();`,
);
await run(`$type('.summary', 'Signed from Git Octa')`);
await waitFor(
  `$t('.commit-btn', 'Commit Changes to 1 File') && !document.querySelector('.commit-btn').disabled`,
  'commit button ready',
);
await run(`$click('.commit-btn')`);
await waitFor(
  `$all('.graph-scroll .msg-text')[0]?.textContent === 'Signed from Git Octa' || document.querySelector('.toast.error')`,
  'signed commit',
);
const signError = await run(`return document.querySelector('.toast.error')?.textContent`);
if (signError) throw new Error('signing failed: ' + signError);
if (!gitc(demo, 'cat-file', 'commit', 'HEAD').includes('BEGIN SSH SIGNATURE')) throw new Error('commit not signed');
await run(`$click('.graph-scroll .graph-row', 'Signed from Git Octa')`);
await waitFor(`$t('.sig-badge', 'Signed')`, 'unverified badge');
fs.writeFileSync(path.join(fixture, 'allowed-signers'), `ada@example.com ${fs.readFileSync(sshKey + '.pub', 'utf8')}`);
gitc(demo, 'config', 'gpg.ssh.allowedSignersFile', path.join(fixture, 'allowed-signers'));
await run(`$click('.graph-scroll .graph-row', 'Merge branch')`);
await run(`$click('.graph-scroll .graph-row', 'Signed from Git Octa')`);
await waitFor(`$t('.sig-badge', 'Verified')`, 'verified badge');
await run(`$click('.sig-badge')`);
await waitFor(
  `$t('.sig-details', 'SSH Signature Details') && $t('.sig-details', 'Good signature')`,
  'signature details',
);
await shot('14-signature');
for (const k of ['gpg.format', 'user.signingkey', 'commit.gpgsign', 'tag.gpgSign', 'gpg.ssh.allowedSignersFile']) {
  try {
    execFileSync('git', ['config', '--unset', k], { cwd: demo, stdio: 'ignore' });
  } catch {
    /* not set */
  }
}
ok(
  'Commit Signing preferences (SSH key picked from the list, sign by default, this repository), Preferences search → signed commit; badge goes from Signed to Verified with signature details',
);

// The Commit Signing page edits the global git config:
// Create a GPG Key (in the test's private GNUPGHOME) becomes the key.
await openPrefs('Commit Signing');
await waitFor(
  `document.querySelector('[data-test=signing-format]')?.value === 'openpgp' && document.querySelector('[data-test=gpg-generate]')`,
  'signing page',
);
await run(`document.querySelector('[data-test=gpg-generate]').click()`);
await waitFor(
  `$t('.toast, .sb-note', 'Created Ada Lovelace <ada@example.com>') || document.querySelector('.toast.error')`,
  'gpg key generated',
  60000,
);
const genError = await run(`return document.querySelector('.toast.error')?.textContent`);
if (genError) throw new Error('key generation: ' + genError);
await waitFor(
  `/^[0-9A-F]{16}$/.test(document.querySelector('[data-test=signing-key]').value)`,
  'generated key selected',
);
const genKey = await run(`return document.querySelector('[data-test=signing-key]').value`);
if (!execFileSync('gpg', ['--list-secret-keys', '--with-colons', genKey], { encoding: 'utf8' }).includes(':4096:'))
  throw new Error('generated key ' + genKey);
const globalGit = (k) => {
  try {
    return execFileSync('git', ['config', '--global', '--get', k], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};
if (globalGit('user.signingkey') !== genKey) throw new Error('key not in the global config');
await run(`document.querySelector('[data-test=sign-tags]').click()`);
for (let i = 0; i < 30 && globalGit('tag.gpgSign') !== 'true'; i++) await sleep(100);
if (globalGit('tag.gpgSign') !== 'true') throw new Error('sign tags not saved');
await run(`$select('[data-test=signing-format]', 'ssh')`);
await waitFor(
  `document.querySelector('[data-test=signing-key]').value === '' && $t('[data-test=signing-key] option', 'Browse for a key')`,
  'ssh keys',
);
for (let i = 0; i < 30 && globalGit('gpg.format') !== 'ssh'; i++) await sleep(100);
if (globalGit('gpg.format') !== 'ssh' || globalGit('user.signingkey')) throw new Error('format change not saved');
await run(`$select('[data-test=signing-format]', 'openpgp')`);
await waitFor(`$t('[data-test=signing-key] option', ${JSON.stringify(genKey)})`, 'gpg keys again');
await shot('14b-gpg-generated');
await run(`document.querySelector('[data-test=sign-tags]').click()`);
for (let i = 0; i < 30 && globalGit('tag.gpgSign') !== 'false'; i++) await sleep(100);
await run(`$click('.pref-exit')`);
ok(
  `Commit Signing page (global): GPG format, program, key list, Create a GPG Key sets the new 4096-bit key (${genKey}), sign tags by default`,
);

// multi-select files: Ctrl+click two, stage them; Shift+click a range, unstage it from the context menu
for (const n of ['m1', 'm2', 'm3']) fs.writeFileSync(path.join(demo, `${n}.txt`), `${n}\n`);
await run(`$click('.graph-row.wip')`);
await waitFor(`$t('.file-row', 'm3.txt')`, 'new files listed', 10000);
await waitFor(
  `$commitOptions() && $t('.commit-options .check', 'Sign commit (GPG)') && !$t('.commit-options .check', 'Sign commit').querySelector('input').checked`,
  'signing settings removed',
  10000,
);
const clickRow = (name, mods) =>
  run(`$t('.file-row', '${name}').dispatchEvent(new MouseEvent('click', { bubbles: true, ${mods} }))`);
await clickRow('m1.txt', 'ctrlKey: true');
await clickRow('m3.txt', 'ctrlKey: true');
await waitFor(
  `$t('.selection-bar', '2 files selected') && $all('.file-row.picked').length === 2`,
  'two files selected',
);
await shot('15-files-selected');
await run(`$click('.selection-bar button', 'Stage Selected')`);
await waitFor(`$t('.group-head', 'Staged (2)')`, 'two staged');
if (gitc(demo, 'diff', '--cached', '--name-only') !== 'm1.txt\nm3.txt')
  throw new Error('wrong files staged: ' + gitc(demo, 'diff', '--cached', '--name-only'));
const stagedRow = (name) =>
  `$all('.file-group').find((g) => g.textContent.includes('Staged')).querySelector('.file-row[title="${name}"]')`;
await run(`${stagedRow('m1.txt')}.click()`);
await run(`${stagedRow('m3.txt')}.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))`);
await waitFor(`$t('.selection-bar', '2 files selected')`, 'range selected');
await run(`$ctx(${stagedRow('m3.txt')})`);
const multiMenu = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
if (!multiMenu.includes('Unstage 2 files') || !multiMenu.includes('Stash 2 files'))
  throw new Error('multi menu: ' + multiMenu);
await run(`$click('.context-menu .menu-item', 'Unstage 2 files')`);
await waitFor(`$t('.group-head', 'Staged (0)')`, 'unstaged again');
await key('Escape');
for (const n of ['m1', 'm2', 'm3']) fs.rmSync(path.join(demo, `${n}.txt`));
ok(
  'multi-select files: Ctrl+click two and Stage Selected (only those staged); Shift+click a range and "Unstage 2 files" from the context menu',
);

// multi-select commits: Shift+click a range, combined diff, squash; Ctrl+click two and drop them
for (const n of ['A', 'B', 'C']) {
  fs.writeFileSync(path.join(demo, `multi-${n}.txt`), `${n}\n`);
  gitc(demo, 'add', `multi-${n}.txt`);
  gitc(demo, 'commit', '-qm', `Multi ${n}`);
}
await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'Multi C'`, 'new commits in graph', 10000);
const rowClick = (subject, mods = '') =>
  run(
    `$all('.graph-scroll .graph-row').find((r) => r.querySelector('.msg-text')?.textContent === '${subject}').dispatchEvent(new MouseEvent('click', { bubbles: true, ${mods} }))`,
  );
await rowClick('Multi C');
await rowClick('Multi A', 'shiftKey: true');
await waitFor(
  `$t('.commit-head', '3 commits selected') && $all('.graph-row.selected').length === 3`,
  'three commits selected',
);
await waitFor(
  `$t('.change-counts', '3 files changed') && $all('.multi-commit .file-row').length === 3`,
  'combined diff files',
);
await shot('16-commits-selected');
await run(`$click('.multi-commit .file-row', 'multi-B.txt')`);
await waitFor(`$t('.diff-table', 'B') && $t('.diff-head .pill', '→')`, 'range diff');
await key('Escape');
await waitFor(`$all('.graph-scroll .graph-row').length > 0`, 'graph back');
await rowClick('Multi B', 'ctrlKey: true');
await waitFor(`$t('.commit-head', '2 commits selected')`, 'ctrl removes one');
await rowClick('Multi B', 'ctrlKey: true');
await waitFor(`$t('.commit-head', '3 commits selected')`, 'ctrl adds it back');
await run(`$click('.multi-actions button', 'Squash 3 commits')`);
await waitFor(`$t('.modal h3', 'Squash 3 commits')`, 'squash confirm');
await run(`$click('.modal button', 'Squash')`);
await waitFor(`$t('.toast, .sb-note', 'Squashed 3 commits')`, 'squashed', 20000);
const squashedMsg = gitc(demo, 'log', '-1', '--format=%B');
if (
  !/^Multi A\n\nMulti B\n\nMulti C$/.test(squashedMsg) ||
  gitc(demo, 'log', '-1', '--format=%s', 'HEAD~1') === 'Multi B'
)
  throw new Error('squash result:\n' + squashedMsg);
for (const n of ['D', 'E']) {
  fs.writeFileSync(path.join(demo, `multi-${n}.txt`), `${n}\n`);
  gitc(demo, 'add', `multi-${n}.txt`);
  gitc(demo, 'commit', '-qm', `Multi ${n}`);
}
await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'Multi E'`, 'D and E in graph', 10000);
await rowClick('Multi D');
await rowClick('Multi E', 'ctrlKey: true');
await waitFor(`$t('.commit-head', '2 commits selected')`, 'two selected');
await run(
  `$ctx($all('.graph-scroll .graph-row').find((r) => r.querySelector('.msg-text')?.textContent === 'Multi E'))`,
);
const commitsMenu = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
for (const want of [
  '2 selected commits',
  'Cherry pick 2 commits',
  'Revert 2 commits',
  'Squash 2 commits',
  'Drop 2 commits',
  'Save commits as a patch',
])
  if (!commitsMenu.includes(want)) throw new Error('commits menu: ' + commitsMenu);
await run(`$click('.context-menu .menu-item', 'Drop 2 commits')`);
await waitFor(`$t('.modal h3', 'Drop 2 commits') || document.querySelector('.toast.error')`, 'drop confirm');
const dropError = await run(`return document.querySelector('.toast.error')?.textContent`);
if (dropError) throw new Error('drop refused: ' + dropError);
await run(`$click('.modal button', 'Drop')`);
await waitFor(`$t('.toast, .sb-note', 'Dropped 2 commits')`, 'dropped', 20000);
if (gitc(demo, 'log', '-1', '--format=%s') !== 'Multi A' || fs.existsSync(path.join(demo, 'multi-D.txt')))
  throw new Error('drop failed');
for (const n of [1, 2, 3]) {
  fs.writeFileSync(path.join(demo, `move-${n}.txt`), `${n}\n`);
  gitc(demo, 'add', `move-${n}.txt`);
  gitc(demo, 'commit', '-qm', `Move ${n}`);
}
await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'Move 3'`, 'move commits in graph', 10000);
await rowClick('Move 1');
await rowClick('Move 2', 'ctrlKey: true');
await waitFor(`$t('.multi-actions button', 'Move 2 commits up')`, 'move buttons');
await run(`$click('.multi-actions button', 'Move 2 commits up')`);
await waitFor(`$t('.toast, .sb-note', 'Moved 2 commits up')`, 'moved', 20000);
if (gitc(demo, 'log', '-3', '--format=%s') !== 'Move 2\nMove 1\nMove 3')
  throw new Error('move result: ' + gitc(demo, 'log', '-3', '--format=%s'));
ok(
  'multi-select commits: Shift+click range with combined diff, Ctrl+click toggles, Squash 3 commits (messages kept), "Drop 2 commits" from the context menu, "Move 2 commits up"',
);

// Gitflow: initialize from the repository menu, start a feature, finish it
await run(`$all('.tb-picker')[0].click()`);
await run(`$click('.context-menu button', 'Initialize Gitflow')`);
await waitFor(`$t('.modal h3', 'Initialize Gitflow')`, 'gitflow init dialog');
const flowDefaults = await run(`return $all('.modal input').map((i) => i.value)`);
if (flowDefaults.join('|') !== `${main}|develop|feature/|release/|hotfix/|support/|`)
  throw new Error('gitflow defaults: ' + flowDefaults);
await run(`$click('.modal button[type=submit]')`);
await waitFor(`$t('.toast, .sb-note', 'Gitflow is set up') && $t('.side-title', 'Gitflow')`, 'gitflow section');
if (gitc(demo, 'config', 'gitflow.branch.develop') !== 'develop' || !gitc(demo, 'branch', '--list', 'develop'))
  throw new Error('develop not created');
await run(
  `$all('.side-section').find((s) => s.textContent.includes('Gitflow')).querySelector('.side-item.group button[title="Start Feature"]').click()`,
);
await waitFor(`$t('.modal h3', 'Start Feature')`, 'start feature dialog');
await run(`$type('.modal input', 'search'); $click('.modal button[type=submit]')`);
await waitFor(
  `$t('.toast, .sb-note', "Started feature: 'search'") && $all('.tb-big')[1]?.textContent === 'feature/search'`,
  'feature started',
);
fs.writeFileSync(path.join(demo, 'search.txt'), 'search\n');
gitc(demo, 'add', 'search.txt');
gitc(demo, 'commit', '-qm', 'Add search');
await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'Add search'`, 'feature commit', 10000);
await shot('17-gitflow');
await run(
  `$ctx([...$all('.side-section').find((s) => s.textContent.includes('Gitflow')).querySelectorAll('.side-item.nested')].find((e) => e.textContent.trim() === 'search'))`,
);
await waitFor(`document.querySelector('.context-menu')`, 'gitflow branch menu');
const flowMenu = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
if (!flowMenu.includes('Gitflow: Finish feature search')) throw new Error('gitflow branch menu: ' + flowMenu);
await run(`$click('.context-menu .menu-item', 'Gitflow: Finish feature search')`);
await waitFor(`$t('.modal h3', 'Finish Feature')`, 'finish dialog');
await run(`$click('.modal button[type=submit]')`);
await waitFor(`$t('.toast, .sb-note', "Finished feature: 'search'")`, 'feature finished', 20000);
if (
  gitc(demo, 'symbolic-ref', '--short', 'HEAD') !== 'develop' ||
  gitc(demo, 'branch', '--list', 'feature/search') ||
  gitc(demo, 'log', '-1', '--format=%s') !== "Merge branch 'feature/search' into develop"
)
  throw new Error('finish feature result');
await run(
  `$all('.side-section').find((s) => s.textContent.includes('Gitflow')).querySelector('.side-item.group button[title="Start Support"]').click()`,
);
await waitFor(`$t('.modal h3', 'Start Support')`, 'start support dialog');
await run(
  `const i = $all('.modal input'); $type(i[0], '1.x'); $type(i[1], 'v1.0'); $click('.modal button[type=submit]')`,
);
await waitFor(
  `$t('.toast, .sb-note', "Started support: '1.x'") && $all('.tb-big')[1]?.textContent === 'support/1.x'`,
  'support started',
);
if (gitc(demo, 'rev-parse', 'HEAD') !== gitc(demo, 'rev-parse', 'v1.0^{commit}'))
  throw new Error('support branch not at v1.0');
gitc(demo, 'stash', '-q', '-u');
gitc(demo, 'switch', '-q', 'develop');
gitc(demo, 'stash', 'pop', '-q');
ok(
  'Gitflow: Initialize Gitflow (creates develop), Start Feature from the Gitflow section, "Gitflow: Finish feature" merges it into develop and deletes it, Start Support from the v1.0 tag',
);

// sparse checkout: enable for one folder from the repository menu, then disable it from the left panel
for (const f of ['sub/x.txt', 'other/y.txt']) {
  fs.mkdirSync(path.join(demo, path.dirname(f)), { recursive: true });
  fs.writeFileSync(path.join(demo, f), `${f}\n`);
}
gitc(demo, 'add', 'sub', 'other');
gitc(demo, 'commit', '-qm', 'Add folders');
await run(`$all('.tb-picker')[0].click()`);
await run(`$click('.context-menu button', 'Enable sparse checkout')`);
await waitFor(
  `$t('.modal h3', 'Enable sparse checkout') && document.querySelector('.modal textarea')`,
  'sparse dialog',
);
await run(`$type('.modal textarea', 'sub/'); $click('.modal button[type=submit]')`);
await waitFor(
  `$t('.toast, .sb-note', 'Sparse checkout: 1 folder') && $t('.side-title', 'Sparse Checkout') && $t('.side-item', 'sub/')`,
  'sparse enabled',
);
if (
  fs.existsSync(path.join(demo, 'other', 'y.txt')) ||
  !fs.existsSync(path.join(demo, 'sub', 'x.txt')) ||
  !fs.existsSync(path.join(demo, 'README.md'))
)
  throw new Error('sparse checkout files');
await shot('18-sparse');
await run(`$ctx($t('.side-item', 'sub/'))`);
await run(`$click('.context-menu .menu-item', 'Disable sparse checkout')`);
await run(`$click('.modal button', 'Disable')`);
await waitFor(
  `$t('.toast, .sb-note', 'Sparse checkout disabled') && !$t('.side-title', 'Sparse Checkout')`,
  'sparse disabled',
);
if (!fs.existsSync(path.join(demo, 'other', 'y.txt'))) throw new Error('files not restored');
await run(`$all('.tb-picker')[0].click()`);
await run(`$click('.context-menu button', 'Enable sparse checkout')`);
await waitFor(`document.querySelector('.modal textarea')`, 'sparse dialog again');
await run(
  `$type('.modal textarea', '/*.md\\nother/y.txt'); $t('.modal .check', 'Use patterns').querySelector('input').click(); $click('.modal button[type=submit]')`,
);
await waitFor(
  `$t('.toast, .sb-note', 'Sparse checkout: 2 patterns') && $t('.side-title', 'Sparse Checkout (patterns)')`,
  'sparse patterns',
);
if (
  fs.existsSync(path.join(demo, 'sub', 'x.txt')) ||
  !fs.existsSync(path.join(demo, 'other', 'y.txt')) ||
  !fs.existsSync(path.join(demo, 'README.md'))
)
  throw new Error('sparse pattern files');
gitc(demo, 'sparse-checkout', 'disable');
ok(
  'sparse checkout: enable for one folder (other folders leave the working copy, root files stay), shown in the left panel, disable restores everything; file patterns (non-cone)',
);

// AI with your own key, against a local mock provider (OpenAI-compatible and Anthropic shapes)
const aiRequests = [];
const aiServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => {
    body += d;
  });
  req.on('end', () => {
    aiRequests.push({ method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null });
    const send = (code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    const anthropic = !!req.headers['x-api-key'];
    if (
      anthropic
        ? req.headers['x-api-key'] !== 'sk-ant-test' || req.headers['anthropic-version'] !== '2023-06-01'
        : req.headers.authorization !== 'Bearer test-key'
    )
      return send(401, { error: { message: 'Invalid API key' } });
    if (req.method === 'GET' && req.url === '/v1/models')
      return send(200, { data: [{ id: anthropic ? 'claude-mock' : 'mock-model' }] });
    const prompt = anthropic
      ? body && JSON.parse(body).messages[0].content
      : body && JSON.parse(body).messages[0].content;
    // Regroup: one commit per file, in the order the files appear.
    const byFile = new Map();
    for (const m of (prompt ?? '').matchAll(/<change id="(\d+)" file="([^"]+)">/g))
      byFile.set(m[2], [...(byFile.get(m[2]) ?? []), m[1]]);
    const text = /Reorganise the changes/.test(prompt)
      ? [...byFile]
          .map(
            ([f, ids]) =>
              `<commit>\n<subject>feat: update ${f}</subject>\n<details></details>\n<changes>${ids.join(', ')}</changes>\n</commit>`,
          )
          .join('\n')
      : /git stash/.test(prompt)
        ? '<subject>Add AI notes</subject>'
        : '<subject>feat(notes): add ai notes</subject>\n<details>Keeps notes for the AI test.</details>';
    if (anthropic && req.url === '/v1/messages')
      return send(200, {
        content: [{ type: 'text', text: text.replace('feat(notes)', 'docs(notes)') }],
        stop_reason: 'end_turn',
      });
    if (!anthropic && req.url === '/v1/chat/completions')
      return send(200, { choices: [{ message: { role: 'assistant', content: text } }] });
    send(404, { error: { message: 'not found' } });
  });
});
await new Promise((r) => aiServer.listen(0, '127.0.0.1', r));
const aiUrl = `http://127.0.0.1:${aiServer.address().port}/v1`;
await openPrefs('AI');
await waitFor(`$t('.pref-row', 'Provider')?.querySelector('select')`, 'ai preferences');
await shot('19-ai-preferences');
await run(`$select($t('.pref-row', 'Provider').querySelector('select'), 'custom')`);
await waitFor(`$t('.pref-label', 'Custom (OpenAI-compatible URL) URL')`, 'custom provider');
await run(
  `const i = $t('.pref-row', 'Custom (OpenAI-compatible URL) URL').querySelector('input'); $type(i, ${JSON.stringify(aiUrl)}); $enter(i)`,
);
await run(`$type($t('.pref-row', 'API Key').querySelector('input'), 'test-key'); $click('.pref-row button', 'Save')`);
await waitFor(`$t('.toast, .sb-note', 'API key saved')`, 'key saved');
await waitFor(
  `(() => { const i = document.querySelector('[data-test=ai-key]'); return /^•+$/.test(i.placeholder) && i.value === ''; })()`,
  'a saved key shows as dots, never its value',
);
await run(`const i = $t('.pref-row', 'Model').querySelector('input'); $type(i, 'mock-model'); $enter(i)`);
await run(`$click('.pref-row button', 'Test Connection')`);
await waitFor(`$t('.pref-result', 'Connected: 1 model available')`, 'test connection');
await run(
  `$all('.pref-row').find((r) => r.textContent.startsWith('Commit messages')).querySelector('.snippet').click()`,
);
await waitFor(
  `$all('.pref-row').find((r) => r.textContent.startsWith('Commit messages')).querySelector('textarea').value.includes('Conventional Commits')`,
  'snippet added',
);
await shot('20-ai-configured');
const savedSettings = fs.readFileSync(path.join(path.dirname(shotsDir), 'userdata', 'settings.json'), 'utf8');
if (savedSettings.includes('test-key')) throw new Error('API key written to settings.json');
await run(`$click('.pref-exit')`);
fs.writeFileSync(path.join(demo, 'ai-notes.txt'), 'notes for the ai\n');
gitc(demo, 'add', 'ai-notes.txt');
await run(`$click('.graph-row.wip')`).catch(() => {});
await waitFor(
  `$t('.file-row', 'ai-notes.txt') && !document.querySelector('.summary-row .ai-btn').disabled`,
  'ai button enabled',
);
await run(`$click('.summary-row .ai-btn')`);
await waitFor(`$t('.modal h3', 'Send code to an AI provider')`, 'consent prompt');
await run(`$click('.modal button', 'Allow')`);
await waitFor(`document.querySelector('.summary').value === 'feat(notes): add ai notes'`, 'summary generated');
const aiBody = await run(`return document.querySelector('.message-box textarea').value`);
if (aiBody !== 'Keeps notes for the AI test.') throw new Error('ai body ' + aiBody);
const sent = aiRequests.find((r) => r.url === '/v1/chat/completions').body;
const prompt = sent.messages[0].content;
const curBranch = gitc(demo, 'branch', '--show-current');
const lastMain = gitc(demo, 'log', '-1', '--no-merges', '--format=%s', main);
if (
  sent.model !== 'mock-model' ||
  !prompt.includes('+notes for the ai') ||
  !prompt.includes(`<branch>\n${curBranch}\n</branch>`) ||
  !prompt.includes('Conventional Commits') ||
  !prompt.includes(lastMain)
)
  throw new Error('prompt:\n' + prompt);
await shot('21-ai-commit-message');
// The same through the Anthropic Messages API shape
await openPrefs('AI');
await waitFor(`$t('.pref-row', 'Provider')?.querySelector('select')`, 'ai preferences again');
await run(`$select($t('.pref-row', 'Provider').querySelector('select'), 'anthropic')`);
await waitFor(`$t('.pref-label', 'Anthropic URL (optional)')`, 'anthropic provider');
await run(
  `const i = $t('.pref-row', 'Anthropic URL').querySelector('input'); $type(i, ${JSON.stringify(aiUrl)}); $enter(i)`,
);
await run(
  `$type($t('.pref-row', 'API Key').querySelector('input'), 'sk-ant-test'); $click('.pref-row button', 'Save')`,
);
await waitFor(`$t('.toast, .sb-note', 'Anthropic API key saved')`, 'anthropic key saved');
await run(`$click('.pref-row button', 'Test Connection')`);
await waitFor(`$t('.pref-result', 'API key is valid')`, 'anthropic key valid');
await run(`$click('.pref-exit')`);
await run(`$click('.summary-row .ai-btn')`);
await waitFor(`document.querySelector('.summary').value === 'docs(notes): add ai notes'`, 'anthropic summary');
const antReq = aiRequests.find((r) => r.url === '/v1/messages');
if (antReq.body.model !== 'claude-opus-5-5' || !antReq.body.max_tokens || antReq.headers['anthropic-beta'])
  throw new Error('anthropic request ' + JSON.stringify(antReq.body).slice(0, 200));
await run(`$type('.summary', ''); $type('.message-box textarea', '')`);
gitc(demo, 'reset', '-q', 'ai-notes.txt');
fs.rmSync(path.join(demo, 'ai-notes.txt'));
// Regroup commit with AI: one commit touching two files becomes two commits; Undo brings it back
{
  fs.writeFileSync(path.join(demo, 'rc-one.txt'), 'one\n');
  fs.writeFileSync(path.join(demo, 'rc-two.txt'), 'two\n');
  gitc(demo, 'add', 'rc-one.txt', 'rc-two.txt');
  gitc(demo, 'commit', '-qm', 'Two things at once');
  const before = gitc(demo, 'rev-parse', 'HEAD');
  await waitFor(`$t('.graph-scroll .graph-row', 'Two things at once')`, 'commit to regroup');
  await run(`$click('.graph-scroll .graph-row', 'Two things at once')`);
  await waitFor(`$t('.commit-head .regroup-btn', 'Regroup commit with AI')`, 'regroup button');
  await shot('21b-regroup-button');
  await run(`$click('.commit-head .regroup-btn')`);
  await waitFor(
    `$t('.modal h3', 'Regroup commit with AI') && $all('.regroup-row').length === 2`,
    'regroup dialog with two commits',
  );
  await run(`$click('.regroup-unit', 'rc-one.txt')`);
  await waitFor(`$t('.regroup-hunk .add', '+one')`, 'hunk shown');
  await run(`$type(document.querySelector('.regroup-summary input'), 'feat: second file, edited')`);
  await shot('21c-regroup');
  await run(`$click('.modal button', 'Create 2 commits')`);
  await waitFor(`$t('.toast, .sb-note', 'Regrouped into 2 commits')`, 'regrouped');
  const log = gitc(demo, 'log', '-2', '--format=%s').split('\n');
  if (log[0] !== 'feat: second file, edited' || log[1] !== 'feat: update rc-one.txt')
    throw new Error('regrouped log ' + log);
  if (gitc(demo, 'show', '--format=', '--name-only', 'HEAD') !== 'rc-two.txt') throw new Error('newest commit files');
  if (gitc(demo, 'rev-parse', 'HEAD^{tree}') !== gitc(demo, 'rev-parse', `${before}^{tree}`))
    throw new Error('tree changed');
  await waitFor(`$all('[title]').some((e) => e.title.startsWith('Undo regroup'))`, 'regroup on the undo stack');
  await key('z', { ctrl: true });
  await waitFor(`$t('.toast, .sb-note', 'Undid regroup')`, 'undo regroup');
  if (gitc(demo, 'rev-parse', 'HEAD') !== before) throw new Error('undo did not restore the commit');
  gitc(demo, 'reset', '-q', '--soft', 'HEAD~1');
  gitc(demo, 'reset', '-q', 'rc-one.txt', 'rc-two.txt');
  fs.rmSync(path.join(demo, 'rc-one.txt'));
  fs.rmSync(path.join(demo, 'rc-two.txt'));
}
aiServer.close();
ok(
  'AI commit messages with your own key: custom OpenAI-compatible URL and Anthropic, key kept out of settings.json, one-time consent, prompt carries the diff, branch, recent messages and custom instructions; Regroup commit with AI (dialog, create, undo)',
);

// Preferences > Commit: a commit template fills the message box
await openPrefs('Commit');
await waitFor(`$t('.pref-sub', 'Commit Template')`, 'commit preferences');
await run(`const i = $t('.pref-row', 'Summary').querySelector('input'); $type(i, 'chore: '); $enter(i)`);
await waitFor(`$t('.toast, .sb-note', 'Saved')`, 'template summary saved');
await run(`document.querySelector('[data-test=template-apply]').click()`);
await sleep(400);
await run(`$click('.pref-exit')`);
await run(`$type('.summary', '')`);
await run(`$prefs()`);
await waitFor(`document.querySelector('.pref-exit')`, 'preferences open');
await run(`$click('.pref-exit')`);
await waitFor(`document.querySelector('.summary').value === 'chore: '`, 'template applied');
ok(
  'Preferences: full-window view with app-wide and repo-specific sections; commit template applied to the message box',
);

// Command palette (Ctrl+Shift+P) and keyboard shortcuts
const palette = async (text) => {
  await waitFor(`document.querySelector('.palette-input input')`, 'palette open');
  await run(`$type('.palette-input input', ${JSON.stringify(text)})`);
  await waitFor(`document.querySelector('.palette-item.on')`, `palette match for ${text}`);
  await run(`$enter(document.querySelector('.palette-input input'))`);
};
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
await waitFor(`$t('.palette-item', ${JSON.stringify(main)})`, 'branches listed');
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
  ok('Find File (Ctrl+P): pick a file, then History, Blame or, for a changed one, its changes first');
}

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
  await key('z', { ctrl: true });
  await waitFor(`$t('.toast, .sb-note', 'Undid apply notes.diff')`, 'diff undone');
  if (fs.existsSync(path.join(demo, 'patched.txt'))) throw new Error('undo left patched.txt');

  await applyPatch(mbox, 'Add as Commits');
  await waitFor(`$t('.toast, .sb-note', 'Added 1 commit from grace.patch')`, 'commits added');
  await waitFor(`$t('.graph-scroll .graph-row', 'Add patched notes')`, 'patch commit in the graph');
  if (gitc(demo, 'log', '-1', '--format=%an|%s') !== 'Grace Hopper|Add patched notes')
    throw new Error('author not kept');
  await shot('22c-apply-patch');
  await key('z', { ctrl: true });
  await waitFor(`!$t('.graph-scroll .graph-row', 'Add patched notes')`, 'patch commit undone');
  if (gitc(demo, 'rev-parse', 'HEAD') !== head) throw new Error('undo did not restore HEAD');
  ok('Apply Patch: a diff to the working copy and format-patch commits with their author; Undo takes each back');
}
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
  ok(
    "→ steps into a commit's changed files, ↑ ↓ move through them (and their diffs), → opens and closes a diff, ← goes back to the graph",
  );
}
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
  const cursorOn = (name) => `document.querySelector('.wip-panel .file-row.cursor')?.title === ${JSON.stringify(name)}`;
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
  ok("→ steps into the WIP's unstaged and staged files, → opens a diff, ← goes back to the WIP row");
}
const tabsBefore = await run(`return $all('.tab').length`);
await key('w', { ctrl: true });
await waitFor(`$all('.tab').length === ${tabsBefore - 1}`, 'tab closed');
await key('T', { ctrl: true, shift: true });
await waitFor(
  `$all('.tab').length === ${tabsBefore} && document.querySelector('.tab.active .tab-name')?.textContent === 'demo'`,
  'closed tab reopened',
);
ok(
  "command palette: Switch Theme sub-list, History (Ctrl+Shift+H) opens a file's history, Checkout lists branches (Esc steps back); Ctrl+/ shortcut sheet, ↓ moves through the graph, Ctrl+W / Ctrl+Shift+T close and reopen a tab",
);

// Name the WIP on the graph's "Work in progress" row, then stash it in one click
{
  const branchNow = gitc(demo, 'branch', '--show-current');
  fs.writeFileSync(path.join(demo, 'wip-name.txt'), 'named work\n');
  await run(`$click('.graph-row.wip')`).catch(() => {});
  await waitFor(`document.querySelector('.wip-input') && $t('.file-row', 'wip-name.txt')`, 'WIP row with an input');
  await run(`$type('.wip-input', 'Spike: new parser')`);
  await waitFor(`document.querySelector('.summary').value === 'Spike: new parser'`, 'WIP name is the commit summary');
  await run(`$type('.message-box textarea', 'Parses the new format.')`);
  await shot('23-wip-name');
  await run(`$tool('Stash').querySelector('.tool-btn').click()`);
  await waitFor(
    `$t('.toast, .sb-note', 'Stashed "Spike: new parser"') && !document.querySelector('.graph-row.wip')`,
    'stashed under the WIP name',
  );
  if (
    gitc(demo, 'stash', 'list', '-1', '--format=%B') !== `On ${branchNow}: Spike: new parser\n\nParses the new format.`
  )
    throw new Error('stash message ' + gitc(demo, 'stash', 'list', '-1', '--format=%B'));
  if (await run(`return !!document.querySelector('.modal')`)) throw new Error('stash asked for a message');
  await waitFor(
    `$t('.side-item', 'Spike: new parser') && !$t('.side-item', 'On ${branchNow}:') && $t('.graph-row.stash', 'Spike: new parser')`,
    'stash shown by its name',
  );
  await run(`$tool('Pop').querySelector('.tool-btn').click()`);
  await waitFor(
    `document.querySelector('.wip-input')?.value === 'Spike: new parser' && document.querySelector('.message-box textarea')?.value === 'Parses the new format.' && $t('.file-row', 'wip-name.txt')`,
    'pop brings the name and description back',
  );
  // With no summary, Stash still doesn't ask: the stash is "WIP on <branch>"
  await run(`$type('.wip-input', ''); $type('.message-box textarea', '')`);
  await run(`$tool('Stash').querySelector('.tool-btn').click()`);
  await waitFor(
    `$t('.toast, .sb-note', 'Stashed "WIP on ${branchNow}"') && $t('.side-item', 'WIP on ${branchNow}')`,
    'unnamed stash',
  );
  if (await run(`return !!document.querySelector('.modal')`)) throw new Error('unnamed stash asked for a message');
  if (gitc(demo, 'stash', 'list', '-1', '--format=%gs') !== `On ${branchNow}: WIP on ${branchNow}`)
    throw new Error('unnamed stash ' + gitc(demo, 'stash', 'list', '-1', '--format=%gs'));
  await run(`$tool('Pop').querySelector('.tool-btn').click()`);
  await waitFor(`$t('.toast, .sb-note', 'Stash popped') && $t('.file-row', 'wip-name.txt')`, 'unnamed stash popped');
  if (await run(`return document.querySelector('.wip-input').value`)) throw new Error('"WIP on" came back as a name');
  ok(
    'Stash in one click: the commit summary and description are the stash message ("WIP on <branch>" without a summary), shown without git\'s "On <branch>:" prefix; Pop puts them back',
  );

  // Click a stash's message to reword it; it keeps its place in the list
  await run(`$type('.wip-input', '')`);
  gitc(demo, 'stash', 'push', '-q', '-u', '-m', 'first');
  fs.writeFileSync(path.join(demo, 'second.txt'), 'second\n');
  gitc(demo, 'stash', 'push', '-q', '-u', '-m', 'second');
  await waitFor(`$t('.side-item', 'first')`, 'stashes in the left panel');
  // Stashes sit on the graph too, each on a dotted lane to its base commit
  await waitFor(`$all('.graph-row.stash').length === 2 && $t('.graph-row.stash', 'first')`, 'stashes in the graph');
  await run(`$click('.graph-row.stash', 'second')`);
  await waitFor(`$t('.side-item.selected', 'second')`, 'clicking a stash in the graph selects it');
  await run(`$click('.side-item', 'first')`);
  await waitFor(
    `document.querySelector('.message-box.view.editable')?.title === 'Click to rename this stash'`,
    'editable stash message',
  );
  await run(`document.querySelector('.message-box.view.editable').click()`);
  await waitFor(`document.querySelector('.message-box.editing .summary')`, 'stash message editor');
  await run(
    `$type('.message-box.editing .summary', 'first, renamed'); $click('.reword-actions button', 'Update Message')`,
  );
  await waitFor(
    `$t('.toast, .sb-note', 'Stash message updated') && $t('.side-item.selected', 'first, renamed')`,
    'stash renamed in place',
  );
  const list = gitc(demo, 'stash', 'list', '--format=%gs').split('\n');
  if (list[0] !== `On ${branchNow}: second` || list[1] !== `On ${branchNow}: first, renamed`)
    throw new Error('stash list ' + list);
  gitc(demo, 'stash', 'pop', '-q');
  fs.rmSync(path.join(demo, 'second.txt'));
  gitc(demo, 'stash', 'pop', '-q');
  fs.rmSync(path.join(demo, 'wip-name.txt'));
  ok("clicking a stash's message rewords it, and it stays at stash@{1}");
}

// Conflict warnings: the toolbar warns before a merge would conflict
{
  const startBranch = gitc(demo, 'branch', '--show-current');
  const cpo = path.join(fixture, 'cp-origin.git');
  const cpw = path.join(fixture, 'cp-work');
  gitc(fixture, 'clone', '-q', '--bare', demo, cpo);
  gitc(demo, 'stash', 'push', '-q', '-u', '-m', 'before conflict test');
  gitc(demo, 'remote', 'add', 'cp', cpo);
  gitc(demo, 'fetch', '-q', 'cp');
  gitc(demo, 'switch', '-q', '-c', 'topic', `cp/${main}`);
  fs.writeFileSync(path.join(demo, 'README.md'), '# Topic readme\n');
  gitc(demo, 'commit', '-qam', 'Topic readme');
  await waitFor(
    `$all('.tb-big')[1]?.textContent === 'topic' && document.querySelector('.tool.cd.clean .tool-btn')?.title === 'No conflicts detected against cp/${main}'`,
    'clean target check',
  );
  gitc(fixture, 'clone', '-q', '-b', main, cpo, cpw);
  fs.writeFileSync(path.join(cpw, 'README.md'), '# Upstream readme\n');
  gitc(cpw, 'commit', '-qam', 'Upstream readme');
  gitc(cpw, 'push', '-q', 'origin', `HEAD:${main}`);
  gitc(demo, 'fetch', '-q', 'cp');
  await waitFor(
    `$all('.tool.cd.conflict').length && $tool('Conflicts').querySelector('.badge')?.textContent === '1'`,
    'conflict detected',
  );
  await run(`$tool('Conflicts').querySelector('.tool-btn').click()`);
  await waitFor(
    `$t('.cd-title', 'Conflict Detected with Merge Target') && $t('.cd-explain', 'will cause conflicts') && $t('.cd-explain .branch-pill.from', 'cp/${main}')`,
    'conflict popover',
  );
  await run(`$click('.cd-files-toggle')`);
  await waitFor(`$t('.cd-files li', 'README.md')`, 'conflicting files');
  await shot('24-conflict-warnings');
  const options = await run(`return $all('.cd-option').map((b) => b.textContent.trim())`);
  if (
    options.join('|') !==
    `Rebase onto cp/${main}|Merge cp/${main} into this branch|Choose target branches in Preferences`
  )
    throw new Error('options ' + options);
  if (gitc(demo, 'status', '--porcelain')) throw new Error('the check touched the working tree');
  await run(`$click('.cd-option', 'Merge cp/')`);
  await waitFor(
    `$t('.wip-title', 'Merge conflicts detected') && $t('.file-row', 'README.md') && !$all('.tool.cd').length`,
    'merge stops on the predicted conflict',
  );
  await run(`$click('.abort-btn', 'Abort Merge')`);
  await waitFor(`$t('.modal h3', 'Abort merge')`, 'abort confirm');
  await run(`$click('.modal button', 'Abort')`);
  await waitFor(`$all('.tool.cd.conflict').length`, 'warning back after abort');
  await run(`$tool('Conflicts').querySelector('.tool-btn').click()`);
  await waitFor(`$t('.cd-option', 'Choose target branches in Preferences')`, 'popover again');
  await run(`$click('.cd-option', 'Choose target branches in Preferences')`);
  await waitFor(`$t('.pref-row', 'Target branches')?.querySelector('textarea')`, 'conflict preferences');
  await run(`$type($t('.pref-row', 'Target branches').querySelector('textarea'), '!cp/**')`);
  await run(
    `$t('.pref-row', 'Target branches').querySelector('textarea').dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`,
  );
  await waitFor(`$t('.pref-row', 'No branch matches these rules')`, 'remote excluded in preferences');
  await shot('25-conflict-prefs');
  await run(
    `const t = $t('.pref-row', 'Target branches').querySelector('textarea'); $type(t, ''); t.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`,
  );
  await waitFor(
    `$t('.pref-row', 'Current target')?.textContent.includes('cp/${main}') && $t('.pref-row', '1 conflicting file')`,
    'target found again',
  );
  await run(`$click('.pref-exit')`);
  await waitFor(`$all('.tool.cd.conflict').length`, 'warning back after clearing the rules');
  gitc(demo, 'switch', '-q', startBranch);
  gitc(demo, 'branch', '-q', '-D', 'topic');
  gitc(demo, 'remote', 'remove', 'cp');
  gitc(demo, 'stash', 'pop', '-q');
  // back on the starting branch, with local branches as possible targets now that cp is gone
  await waitFor(
    `$all('.tb-big')[1]?.textContent === ${JSON.stringify(startBranch)} && !$all('.tool.cd .tool-btn').some((b) => b.title.includes('cp/'))`,
    'cp no longer a target',
  );
  if (await run(`return $all('.tb-left .tool.cd').length !== $all('.tool.cd').length`))
    throw new Error('conflict indicator is not next to the branch');
  ok(
    'conflict warnings: target found from the reflog, warning with the conflicting file once the target moves, Merge from the popover hits that conflict, "Choose target branches in Preferences" opens the rules',
  );
}

// Preferences > UI Customization
{
  await openPrefs('UI Customization');
  await waitFor(`document.querySelector('[data-test=toast-position]') && $t('.pref-sub', 'Date/Time')`, 'ui page');
  await run(`$select('[data-test=toast-position]', 'top-left')`);
  await run(`$select('[data-test=date-locale]', 'el')`);
  await run(
    `const i = document.querySelector('[data-test=date-dateTime]'); $type(i, 'YYYY-MM-DD [at] HH:mm'); $enter(i)`,
  );
  await waitFor(
    `/^[0-9]{4}-[0-9]{2}-[0-9]{2} at [0-9]{2}:[0-9]{2}$/.test(document.querySelector('[data-test=date-dateTime-preview]').textContent)`,
    'live date preview',
  );
  await run(
    `$type(document.querySelector('[data-test=date-word]'), 'D MMMM YYYY'); $enter(document.querySelector('[data-test=date-word]'))`,
  );
  await waitFor(
    `/^[0-9]+ [^ ]*ου [0-9]{4}$/.test(document.querySelector('[data-test=date-word-preview]').textContent)`,
    'Greek month name in the genitive',
  );
  await run(
    `document.querySelector('[data-test=toolbar-labels]').click(); document.querySelector('[data-test=col-date]').click(); document.querySelector('[data-test=col-refs]').click()`,
  );
  await run(`$select('[data-test=col-desc]', 'never')`);
  await shot('28-ui-prefs');
  await run(`$click('.pref-exit')`);
  await waitFor(
    `document.querySelector('.toolbar.no-labels') && !document.querySelector('.graph-header .c-refs') && !document.querySelector('.msg-desc')`,
    'labels, refs and descriptions hidden',
  );
  await waitFor(
    `/^[0-9]{4}-[0-9]{2}-[0-9]{2} at [0-9]{2}:[0-9]{2}$/.test($all('.graph-row:not(.wip) .c-date')[0]?.textContent ?? '')`,
    'graph dates use the format',
  );
  await run(`$click('.graph-row:not(.wip)')`);
  await waitFor(
    `/authored [0-9]{4}-[0-9]{2}-[0-9]{2} at/.test(document.querySelector('aside.right')?.textContent ?? '')`,
    'commit panel date uses the format',
  );
  await run(`$click('.graph-row.wip')`).catch(() => {});
  await run(`$prefs()`);
  await waitFor(`document.querySelector('.pref-exit')`, 'prefs');
  await run(`$click('.pref-exit')`);
  await waitFor(`document.querySelector('.toasts.top-left')`, 'toasts at the top left');
  // back to the defaults for the rest of the run
  await openPrefs('UI Customization');
  await waitFor(`document.querySelector('[data-test=toast-position]')`, 'ui page again');
  await run(
    `$select('[data-test=toast-position]', 'bottom-right'); $select('[data-test=date-locale]', ''); $select('[data-test=col-desc]', 'always')`,
  );
  await run(
    `const i = document.querySelector('[data-test=date-dateTime]'); $type(i, ''); $enter(i); const w = document.querySelector('[data-test=date-word]'); $type(w, ''); $enter(w)`,
  );
  await run(
    `document.querySelector('[data-test=toolbar-labels]').click(); document.querySelector('[data-test=col-date]').click(); document.querySelector('[data-test=col-refs]').click()`,
  );
  await run(`$click('.pref-exit')`);
  await waitFor(
    `!document.querySelector('.toolbar.no-labels') && document.querySelector('.graph-header .c-refs')`,
    'defaults back',
  );
  ok(
    'UI Customization: notification location, date locale + formats with live preview (graph and commit panel use them), toolbar labels, graph columns and description mode',
  );
}

// Preferences > General
{
  await openPrefs('General');
  await waitFor(
    `document.querySelector('[data-test=auto-prune]')?.disabled === false && $t('.pref-label', 'Commits to load at first') && $t('.pref-label', 'Saved credentials')`,
    'general page',
  );
  const labels = await run(`return $all('.pref-label').map((l) => l.textContent)`);
  for (const l of [
    'Background fetch (minutes)',
    'Auto-Prune',
    'Update submodules automatically',
    'Initial branch for new repositories',
    'Delete ".orig" files after merging',
    'Load the whole history',
    'Load older commits while scrolling',
    'Remember tabs',
  ]) {
    if (!labels.includes(l)) throw new Error('missing ' + l + ' in ' + labels);
  }
  await run(`document.querySelector('[data-test=auto-prune]').click()`);
  const settingsFile = path.join(path.dirname(shotsDir), 'userdata', 'settings.json');
  for (let i = 0; i < 30 && JSON.parse(fs.readFileSync(settingsFile, 'utf8')).general?.autoPrune !== false; i++)
    await sleep(100);
  if (JSON.parse(fs.readFileSync(settingsFile, 'utf8')).general?.autoPrune !== false)
    throw new Error('auto-prune not saved');
  await run(`document.querySelector('[data-test=auto-prune]').click()`);
  await run(
    `const i = document.querySelector('[data-test=initial-commits]'); $type(i, '100'); i.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`,
  );
  await waitFor(`document.querySelector('[data-test=initial-commits]').value === '500'`, 'minimum 500 commits');
  await run(`document.querySelector('[data-test=show-all-commits]').click()`);
  await waitFor(`document.querySelector('[data-test=initial-commits]').disabled`, 'show all disables the limit');
  await shot('27-general-prefs');
  await run(`document.querySelector('[data-test=show-all-commits]').click()`);
  await run(`$click('.pref-exit')`);
  ok(
    'General: Auto-Prune (saved for the main process), submodules, .orig files, Show All / Initial (min 500) / Lazy Load commits, credential helper info',
  );
}

// Preferences > Experimental: choose the git executable
{
  const bin = path.join(fixture, 'alt-git');
  fs.mkdirSync(bin, { recursive: true });
  const calls = path.join(bin, 'calls.log');
  const wrapper = path.join(bin, 'git');
  // The app puts `-c key=value` pairs before every command; log the command.
  fs.writeFileSync(
    wrapper,
    `#!/bin/sh\ncmd=; skip=\nfor a in "$@"; do\n  if [ -n "$skip" ]; then skip=; continue; fi\n  if [ "$a" = -c ]; then skip=1; continue; fi\n  cmd=$a; break\ndone\necho "$cmd" >> '${calls}'\nexec "$(command -v git)" "$@"\n`,
    { mode: 0o755 },
  );
  await openPrefs('Experimental');
  await waitFor(
    `document.querySelector('[data-test=git-executable]') && $t('.pref-sub', 'Git Executable') && $t('.pref-label', 'OpenSSH')`,
    'experimental page',
  );
  const options = await run(`return $all('[data-test=git-executable] option').map((o) => o.textContent)`);
  if (
    !options.some((o) => o.includes('git on your PATH')) ||
    !options.some((o) => /^\d+\.\d+.*: \//.test(o)) ||
    !options.includes('Browse for a git executable…')
  )
    throw new Error('options ' + options);
  await run(`await window.octa.setGitExecutable(${JSON.stringify(wrapper)})`);
  await run(`$click('.pref-nav', 'General')`);
  await openPrefs('Experimental');
  await waitFor(
    `document.querySelector('[data-test=git-executable]')?.value === ${JSON.stringify(wrapper)}`,
    'custom git selected',
  );
  await shot('26-experimental');
  await run(`$click('.pref-exit')`);
  await run(`$click('.graph-row.wip')`).catch(() => {});
  // the app's status polling and refreshes now go through the wrapper
  for (let i = 0; i < 50 && !(fs.existsSync(calls) && /^status$/m.test(fs.readFileSync(calls, 'utf8'))); i++)
    await sleep(200);
  if (!fs.existsSync(calls) || !/^status$/m.test(fs.readFileSync(calls, 'utf8')))
    throw new Error('the chosen git was not used');
  await openPrefs('Experimental');
  await waitFor(`document.querySelector('[data-test=git-executable]')`, 'experimental again');
  await run(`$select('[data-test=git-executable]', '')`);
  await waitFor(`$t('.toast, .sb-note', 'Using the git on your PATH')`, 'back to PATH git');
  await run(`$click('.pref-exit')`);
  ok(
    "Experimental: the git executable picker lists installs with versions and OpenSSH; a chosen git runs the app's commands, and PATH git can be restored",
  );
}

// Preferences > External Tools, and a file's changes in the external diff
// tool from its context menu or Ctrl+D
{
  await openPrefs('External Tools');
  await waitFor(
    `['merge-tool', 'diff-tool', 'editor', 'terminal'].every((t) => document.querySelector('[data-test=' + t + ']')) && $t('.pref-sub', 'Diff Tool')`,
    'external tools page',
  );
  await run(`$select('[data-test=editor]', 'custom')`);
  await waitFor(`document.querySelector('[data-test=editor-file]')`, 'custom editor command');
  const settingsFile = path.join(path.dirname(shotsDir), 'userdata', 'settings.json');
  for (let i = 0; i < 30 && JSON.parse(fs.readFileSync(settingsFile, 'utf8')).tools?.editorId !== 'custom'; i++)
    await sleep(100);
  if (JSON.parse(fs.readFileSync(settingsFile, 'utf8')).tools?.editorId !== 'custom')
    throw new Error('editor choice not saved');
  await shot('29-external-tools');
  await run(`$select('[data-test=editor]', '')`);
  await run(`$click('.pref-exit')`);

  const seen = path.join(fixture, 'difftool-seen');
  const tool = path.join(fixture, 'fake-difftool.sh');
  fs.writeFileSync(tool, `#!/bin/sh\nprintf '%s|%s\\n' "$(cat "$1")" "$(cat "$2")" >> '${seen}'\n`, { mode: 0o755 });
  gitc(demo, 'config', 'difftool.fake.cmd', `'${tool}' "$LOCAL" "$REMOTE"`);
  await run(`await window.octa.settingsUpdate({ tools: { diffTool: 'fake' } })`);
  fs.writeFileSync(path.join(demo, 'tool.txt'), 'before');
  gitc(demo, 'add', 'tool.txt');
  gitc(demo, 'commit', '-q', '-m', 'add tool.txt');
  fs.writeFileSync(path.join(demo, 'tool.txt'), 'after');
  await run(`$click('.graph-row.wip')`).catch(() => {});
  await waitFor(`$t('.file-row', 'tool.txt')`, 'tool.txt changed');
  await run(`$ctx($t('.file-row', 'tool.txt'))`);
  await waitFor(
    `$t('.menu-item', 'Open in external diff tool')?.querySelector('.menu-keys')?.textContent === '${process.platform === 'darwin' ? '⌘D' : 'Ctrl+D'}'`,
    'diff tool menu item',
  );
  await run(`$click('.menu-item', 'Open in external diff tool')`);
  for (let i = 0; i < 50 && !fs.existsSync(seen); i++) await sleep(100);
  await run(`$click('.file-row', 'tool.txt')`);
  await waitFor(`$all('.hunk').length >= 1`, 'tool.txt diff');
  await key('d', { ctrl: true });
  for (let i = 0; i < 50 && (fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8') : '').split('\n').length < 3; i++)
    await sleep(100);
  const got = fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8') : '';
  if (got !== 'before|after\nbefore|after\n') throw new Error('diff tool saw ' + JSON.stringify(got));
  await run(`await window.octa.settingsUpdate({ tools: { diffTool: 'merge' } })`);
  ok(
    'External Tools: merge, diff, editor and terminal pickers (choices saved); a file opens in the external diff tool from its menu and with Ctrl+D',
  );
}

// Preferences > Editor: font, line numbers, end of line; Notifications
{
  await openPrefs('Editor');
  await waitFor(`$all('[data-test=editor-font] option').length > 1`, 'installed fonts listed');
  const mono = await run(`return $all('[data-test=editor-font] option').length`);
  await run(`document.querySelector('[data-test=mono-only]').click()`);
  await waitFor(`$all('[data-test=editor-font] option').length > ${mono}`, 'all fonts when not only monospace');
  await run(`document.querySelector('[data-test=mono-only]').click()`);
  const font = await run(`return $all('[data-test=editor-font] option')[1].value`);
  await run(`$select('[data-test=editor-font]', ${JSON.stringify(font)})`);
  await run(`document.querySelector('[data-test=line-numbers]').click()`);
  await run(`$select('[data-test=editor-eol]', 'crlf')`);
  await waitFor(`document.documentElement.classList.contains('no-line-numbers')`, 'line numbers hidden');
  await shot('30-editor-prefs');
  await openPrefs('Notifications');
  await waitFor(`document.querySelector('[data-test=desktop-notifications]')`, 'notifications page');
  await run(`document.querySelector('[data-test=desktop-notifications]').click()`);
  await waitFor(`(await window.octa.uiPrefs()).data.desktopNotifications === true`, 'notifications saved');
  await run(`$click('.pref-exit')`);
  // The tool.txt diff is still open behind Preferences; clicking it again would close it.
  await run(`if (!$t('.file-row.active', 'tool.txt')) $click('.file-row', 'tool.txt')`);
  await waitFor(
    `$all('.diff-table').length && getComputedStyle(document.querySelector('.diff-table')).fontFamily.includes(${JSON.stringify(font)})`,
    'diff uses the chosen font',
  );
  await waitFor(
    `$all('.diff-table td.ln').length && getComputedStyle(document.querySelector('.diff-table td.ln')).display === 'none'`,
    'diff without line numbers',
  );
  // Results reach the desktop while the window is in the background.
  await run(
    `window.__notes = []; window.Notification = class { constructor(title, o) { window.__notes.push(title + ': ' + o.body); } static permission = 'granted'; }; document.hasFocus = () => false`,
  );
  await key('l', { ctrl: true });
  await waitFor(`window.__notes.some((n) => /Fetched/.test(n))`, 'desktop notification for fetch');
  await run(`delete document.hasFocus`);
  await openPrefs('Editor');
  await run(
    `$select('[data-test=editor-font]', ''); document.querySelector('[data-test=line-numbers]').click(); $select('[data-test=editor-eol]', 'auto')`,
  );
  await openPrefs('Notifications');
  await run(`document.querySelector('[data-test=desktop-notifications]').click()`);
  await run(`$click('.pref-exit')`);
  ok(
    'Editor: installed fonts (monospace only or all) set the diff font, line numbers can be hidden, end of line saved; Notifications: results go to the desktop while the window is in the background',
  );
}

// Preferences > SSH: local agent, or a key pair generated here
{
  await openPrefs('SSH');
  await waitFor(
    `document.querySelector('[data-test=ssh-agent]')?.checked && document.querySelector('[data-test=ssh-private]').disabled`,
    'ssh page with the agent on',
  );
  await run(`document.querySelector('[data-test=ssh-generate]').click()`);
  await waitFor(`$t('.toast, .sb-note', 'git_octa_ed25519')`, 'ssh key generated', 30000);
  await waitFor(
    `!document.querySelector('[data-test=ssh-agent]').checked && $t('.ssh-file', 'git_octa_ed25519.pub')`,
    'key in use',
  );
  const sshDir = path.join(path.dirname(shotsDir), 'ssh');
  const pub = fs.readFileSync(path.join(sshDir, 'git_octa_ed25519.pub'), 'utf8');
  if (!pub.startsWith('ssh-ed25519 ') || !fs.existsSync(path.join(sshDir, 'git_octa_ed25519')))
    throw new Error('key pair not written');
  const saved = JSON.parse(fs.readFileSync(path.join(path.dirname(shotsDir), 'userdata', 'settings.json'), 'utf8')).ssh;
  if (saved.useAgent !== false || saved.privateKey !== path.join(sshDir, 'git_octa_ed25519'))
    throw new Error('ssh settings ' + JSON.stringify(saved));
  await run(`$click('.pref-control button', 'Copy Public Key')`);
  await waitFor(`$t('.toast, .sb-note', 'Public key copied')`, 'public key copied');
  await shot('31-ssh');
  await run(`document.querySelector('[data-test=ssh-agent]').click()`);
  await waitFor(`$t('.toast, .sb-note', 'Using the local SSH agent')`, 'agent back on');
  await run(`$click('.pref-exit')`);
  ok(
    'SSH: local agent by default; Generate creates an ed25519 pair and uses it (agent off), public key copied, agent back on',
  );
}

// Preferences > Profiles: switch author identities, kept in ~/.gitconfig or not
{
  const globalGit = (k) => {
    try {
      return execFileSync('git', ['config', '--global', '--get', k], { encoding: 'utf8' }).trim();
    } catch {
      return '';
    }
  };
  const until = async (fn, what) => {
    for (let i = 0; i < 40 && !fn(); i++) await sleep(100);
    if (!fn()) throw new Error(what);
  };
  const blur = (sel, value) =>
    run(
      `const i = document.querySelector(${JSON.stringify(sel)}); $type(i, ${JSON.stringify(value)}); i.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`,
    );
  await openPrefs('Profiles');
  await waitFor(
    `$all('[data-test=profile-row]').length === 1 && $t('.profile-item.active', 'Default Profile') && document.querySelector('[data-test=sync-gitconfig]').checked`,
    'default profile',
  );
  await run(`$click('.profile-item.active button', 'Edit')`);
  await waitFor(`document.querySelector('[data-test=profile-author]')`, 'profile form');
  // Two fields edited in quick succession both stick.
  await blur('[data-test=profile-author]', 'Ada Lovelace');
  await blur('[data-test=profile-email]', 'ada@example.com');
  await until(
    () => globalGit('user.name') === 'Ada Lovelace' && globalGit('user.email') === 'ada@example.com',
    'profile not written to .gitconfig',
  );
  await waitFor(
    `$t('.profile-item.active', 'Ada Lovelace') && $t('.profile-item.active', 'ada@example.com')`,
    'both fields kept',
  );
  await run(`document.querySelector('[data-test=add-profile]').click()`);
  await waitFor(
    `$all('[data-test=profile-row]').length === 2 && document.querySelector('[data-test=profile-name]')?.value === 'Profile 2'`,
    'new profile being edited',
  );
  await blur('[data-test=profile-name]', 'Work');
  await waitFor(`$t('.profile-item', 'Work')`, 'profile renamed');
  await blur('[data-test=profile-author]', 'Ada at Work');
  await waitFor(`$t('.profile-item', 'Ada at Work')`, 'work author');
  await blur('[data-test=profile-email]', 'ada@work.example');
  await waitFor(`$t('.profile-item', 'ada@work.example')`, 'work email');
  if (globalGit('user.email') !== 'ada@example.com') throw new Error('editing an inactive profile changed .gitconfig');
  await run(`$click('.profile-item:not(.active) button', 'Switch')`);
  await waitFor(`$t('.profile-item.active', 'Work') && $t('.pref-profile-name', 'Work')`, 'switched to Work');
  await until(
    () => globalGit('user.email') === 'ada@work.example' && globalGit('user.name') === 'Ada at Work',
    'switch not written',
  );
  await shot('32-profiles');
  await run(`document.querySelector('[data-test=sync-gitconfig]').click()`);
  await waitFor(`!document.querySelector('[data-test=sync-gitconfig]').checked`, 'sync off');
  await run(`$click('.profile-item:not(.active) button', 'Switch')`);
  await waitFor(`$t('.profile-item.active', 'Default Profile')`, 'switched back');
  await sleep(300);
  if (globalGit('user.email') !== 'ada@work.example') throw new Error('.gitconfig changed while not kept updated');
  await run(`document.querySelector('[data-test=sync-gitconfig]').click()`);
  await until(() => globalGit('user.email') === 'ada@example.com', 'turning sync back on writes the active profile');
  await run(`$click('.profile-item:not(.active) button', 'Delete')`);
  await waitFor(`$all('[data-test=profile-row]').length === 1`, 'profile deleted');
  await run(`$click('.pref-exit')`);
  ok(
    'Profiles: edit the default profile (written to .gitconfig), add "Work" and switch to it; with .gitconfig updates off switching leaves it alone; delete',
  );
}

// Repository preferences: Commit (squash merges, comments removed) and Git Hooks
{
  const cur = gitc(demo, 'symbolic-ref', '--short', 'HEAD');
  const blur = (sel, value) =>
    run(
      `const i = document.querySelector(${JSON.stringify(sel)}); $type(i, ${JSON.stringify(value)}); i.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`,
    );
  await openPrefs('Commit');
  await waitFor(
    `document.querySelector('[data-test=squash-merge]') && $t('.pref-sub', 'Merge Behavior')`,
    'commit page',
  );
  await run(`document.querySelector('[data-test=squash-merge]').click()`);
  await waitFor(`document.querySelector('[data-test=squash-merge]').checked`, 'squash on');
  await run(`document.querySelector('[data-test=strip-comments]').click()`);
  await waitFor(`document.querySelector('[data-test=strip-comments]').checked`, 'strip comments on');
  await shot('33-commit-prefs');
  const hooksDir = path.join(fixture, 'hooks');
  fs.mkdirSync(hooksDir);
  const ran = path.join(fixture, 'hook-ran');
  fs.writeFileSync(path.join(hooksDir, 'pre-commit'), `#!/bin/sh\necho ran >> '${ran}'\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(hooksDir, 'pre-push.sample'), '#!/bin/sh\n', { mode: 0o755 });
  await openPrefs('Git Hooks');
  await waitFor(
    `document.querySelector('[data-test=hooks-path]') && $t('[data-test=hooks-list]', 'None')`,
    'hooks page',
  );
  await blur('[data-test=hooks-path]', hooksDir);
  await waitFor(
    `document.querySelector('[data-test=hooks-list]').textContent === 'pre-commit'`,
    'custom hooks folder listed',
  );
  if (gitc(demo, 'config', '--local', 'core.hooksPath') !== hooksDir) throw new Error('core.hooksPath not set');
  await shot('34-git-hooks');
  await run(`$click('.pref-exit')`);
  await key('Escape');

  gitc(demo, 'switch', '-q', '-c', 'squashme');
  fs.writeFileSync(path.join(demo, 'sq.txt'), 'squashed\n');
  gitc(demo, 'add', 'sq.txt');
  gitc(demo, 'commit', '-q', '--no-verify', '-m', 'On squashme');
  gitc(demo, 'switch', '-q', cur);
  const before = gitc(demo, 'rev-parse', 'HEAD');
  await run(`$click('.tb-right .icon-btn, .icon-btn[title="Refresh"]')`).catch(() => {});
  // A refresh can land while squashme is still checked out; its menu only
  // offers Merge once the app shows it as not current.
  await waitFor(
    `$all('.ref-label').some((e) => e.textContent.includes('squashme') && !e.classList.contains('current'))`,
    'squashme branch visible, not checked out',
    15000,
  );
  await run(`$ctx($t('.ref-label', 'squashme'))`);
  await run(`$click('.context-menu .menu-item', 'Merge squashme into ${cur}')`);
  await waitFor(`$t('.toast, .sb-note', 'Staged the changes from squashme')`, 'squash merge staged', 15000);
  if (
    gitc(demo, 'rev-parse', 'HEAD') !== before ||
    !gitc(demo, 'diff', '--cached', '--name-only').split('\n').includes('sq.txt')
  )
    throw new Error('squash merge did not just stage');
  await run(`$click('.graph-row.wip')`).catch(() => {});
  await waitFor(`$t('.file-row', 'sq.txt')`, 'squashed file staged');
  await run(
    `$type('.summary', 'Squash merge squashme'); $type('textarea[placeholder=Description]', 'kept line\\n# a comment line')`,
  );
  await run(`$click('.commit-btn')`);
  await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent.startsWith('Squash merge squashme')`, 'squash commit');
  if (gitc(demo, 'log', '-1', '--format=%B') !== 'Squash merge squashme\n\nkept line')
    throw new Error('comments kept: ' + gitc(demo, 'log', '-1', '--format=%B'));
  if (gitc(demo, 'log', '-1', '--format=%P').split(' ').length !== 1) throw new Error('a merge commit was made');
  if (!fs.existsSync(ran)) throw new Error('the hook in the chosen folder did not run');
  gitc(demo, 'config', '--unset', 'core.hooksPath');
  gitc(demo, 'branch', '-q', '-D', 'squashme');
  await openPrefs('Commit');
  await waitFor(`document.querySelector('[data-test=squash-merge]')?.checked`, 'commit page again');
  await run(
    `document.querySelector('[data-test=squash-merge]').click(); document.querySelector('[data-test=strip-comments]').click()`,
  );
  await run(`$click('.pref-exit')`);
  ok(
    'Repository preferences: Squash merge stages the branch without a merge commit, comments are removed from the message, and hooks run from the chosen Git Hooks folder (listed, .sample ignored)',
  );
}

// Repository preferences: Gitflow, LFS and Sparse Checkout as forms
{
  await openPrefs('Gitflow');
  await waitFor(
    `document.querySelector('[data-test=gitflow-hotfix]')?.value === 'hotfix/' && $t('[data-test=gitflow-save]', 'Save Gitflow Settings')`,
    'gitflow form',
  );
  await run(`$type('[data-test=gitflow-hotfix]', 'fix/'); document.querySelector('[data-test=gitflow-save]').click()`);
  await waitFor(`$t('.toast, .sb-note', 'Gitflow config updated')`, 'gitflow updated');
  if (gitc(demo, 'config', 'gitflow.prefix.hotfix') !== 'fix/') throw new Error('hotfix prefix not saved');
  await run(
    `$type('[data-test=gitflow-hotfix]', 'hotfix/'); document.querySelector('[data-test=gitflow-save]').click()`,
  );
  // The same success again only replaces the status bar note, so check git.
  for (let i = 0; i < 100 && gitc(demo, 'config', 'gitflow.prefix.hotfix') !== 'hotfix/'; i++) await sleep(150);
  if (gitc(demo, 'config', 'gitflow.prefix.hotfix') !== 'hotfix/') throw new Error('hotfix prefix not restored');

  const attrs = path.join(demo, '.gitattributes');
  const hadAttrs = fs.existsSync(attrs);
  await openPrefs('LFS');
  await waitFor(
    `$t('.pref-intro', 'git-lfs is not installed') || $t('.pref-intro', 'LFS has not been initialized') || $t('.pref-intro', 'LFS is initialized')`,
    'lfs page',
  );
  await run(`$type('[data-test=lfs-pattern]', '*.psd'); document.querySelector('[data-test=lfs-track]').click()`);
  await waitFor(`$t('.lfs-pattern', '*.psd')`, 'pattern tracked');
  if (!fs.readFileSync(attrs, 'utf8').includes('*.psd filter=lfs diff=lfs merge=lfs -text'))
    throw new Error('.gitattributes not written');
  await shot('35-lfs');
  await run(`$click('.lfs-pattern button', 'Untrack')`);
  await waitFor(
    `$t('.modal button', 'Untrack') || $t('.modal button', 'Remove') || !$t('.lfs-pattern', '*.psd')`,
    'untrack',
  );
  await run(`const b = $all('.modal button').find((x) => /Untrack|Remove|Stop/.test(x.textContent)); if (b) b.click()`);
  await waitFor(`!$t('.lfs-pattern', '*.psd')`, 'pattern untracked');
  if (!hadAttrs) fs.rmSync(attrs, { force: true });

  await openPrefs('Sparse Checkout');
  await waitFor(
    `document.querySelector('[data-test=sparse-paths]') && document.querySelector('[data-test=sparse-disable]').disabled`,
    'sparse page',
  );
  await run(
    `$type(document.querySelector('[data-test=sparse-paths]'), 'other/'); document.querySelector('[data-test=sparse-enable]').click()`,
  );
  await waitFor(
    `$t('.toast, .sb-note', 'Sparse checkout: 1 folder') && $t('[data-test=sparse-enable]', 'Update sparse checkout')`,
    'sparse enabled from preferences',
  );
  if (fs.existsSync(path.join(demo, 'sub', 'x.txt')) || !fs.existsSync(path.join(demo, 'other', 'y.txt')))
    throw new Error('sparse checkout files');
  await shot('36-sparse-prefs');
  await run(`document.querySelector('[data-test=sparse-disable]').click()`);
  await waitFor(`$t('.modal button', 'Disable')`, 'disable confirm');
  await run(`$click('.modal button', 'Disable')`);
  await waitFor(
    `$t('.toast, .sb-note', 'Sparse checkout disabled') && document.querySelector('[data-test=sparse-disable]').disabled`,
    'sparse disabled from preferences',
  );
  await run(`$click('.pref-exit')`);
  ok(
    'Repository preferences: Gitflow prefixes edited in place, LFS patterns tracked / untracked, sparse checkout enabled and disabled from its page',
  );
}

// Encoding: the diff header picker and Preferences > Encoding
{
  fs.writeFileSync(path.join(demo, 'latin.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
  gitc(demo, 'add', 'latin.txt');
  gitc(demo, 'commit', '-q', '--no-verify', '-m', 'latin-1 file');
  fs.writeFileSync(path.join(demo, 'latin.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x21, 0x0a]));
  await run(`$click('.graph-row.wip')`).catch(() => {});
  await waitFor(`$t('.file-row', 'latin.txt')`, 'latin.txt changed');
  await run(`$click('.file-row', 'latin.txt')`);
  await waitFor(
    `$t('.diff-table', 'caf�!') && document.querySelector('[data-test=diff-encoding]')?.value === 'utf-8'`,
    'garbled as UTF-8',
  );
  await run(`$select('[data-test=diff-encoding]', 'windows-1252')`);
  await waitFor(
    `$t('.diff-table', 'café!') && document.querySelector('[data-test=diff-encoding]').value === 'windows-1252'`,
    'read as Windows 1252',
  );
  await shot('37-encoding');
  await openPrefs('Encoding');
  await waitFor(`document.querySelector('[data-test=repo-encoding]')?.value === 'windows-1252'`, 'encoding page');
  await run(`$select('[data-test=repo-encoding]', 'utf-8')`);
  await run(`$click('.pref-exit')`);
  await waitFor(`$t('.diff-table', 'caf�!')`, 'back to UTF-8');
  await key('Escape');
  gitc(demo, 'checkout', '--', 'latin.txt');
  ok(
    'Encoding: a Windows 1252 file reads correctly after picking its encoding in the diff header; saved for the repository and shown in Preferences > Encoding',
  );
}

// Coding Agents: allowing the repository in Preferences opens it to the MCP
// server, for reading and then for changes.
{
  const userData = path.join(path.dirname(shotsDir), 'userdata');
  const mcp = (name, args = {}) =>
    JSON.parse(
      execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'electron', 'mcp.js')], {
        cwd: demo,
        env: { ...process.env, GITOCTA_USER_DATA: userData },
        input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })}\n`,
        encoding: 'utf8',
      }),
    ).result;
  const prefs = () =>
    Object.values(JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).repos).find(
      (r) => 'agents' in r,
    ) ?? {};
  const saved = async (test, what) => {
    for (let i = 0; !test(prefs()); i++) {
      if (i > 100) throw new Error(`Coding Agents: ${what} not saved`);
      await sleep(50);
    }
  };
  if (!mcp('status').isError) throw new Error('the MCP server read a repository nobody allowed');
  await openPrefs('Coding Agents');
  const allow = `document.querySelector('[data-test=agents-allow]')`;
  const change = `document.querySelector('[data-test=agents-write]')`;
  const remote = `document.querySelector('[data-test=agents-remote]')`;
  const rewrite = `document.querySelector('[data-test=agents-rewrite]')`;
  await waitFor(
    `${allow} && !${allow}.checked && ${change}.disabled && ${remote}.disabled && ${rewrite}.disabled`,
    'coding agents page',
  );
  // Setup: the stand-in Claude Code (run-ui.mjs) gets the tests' own git-octa command, by its full path.
  const agentsDir = path.join(path.dirname(shotsDir), 'agents');
  const launcherFile = path.join(agentsDir, 'bin', 'git-octa');
  await waitFor(
    `document.querySelector('[data-test=agent-add-claude]')?.textContent === 'Add to Claude Code' && $t('.pref-row', 'Codex')?.textContent.includes('Not found') && document.querySelector('[data-test=agents-setup]').value === ${JSON.stringify(`${launcherFile} mcp`)}`,
    'agent setup rows',
  );
  await run(`$click('[data-test=agent-add-claude]')`);
  await waitFor(`document.querySelector('[data-test=agent-added-claude]')`, 'added to Claude Code');
  if (fs.readFileSync(path.join(agentsDir, 'claude.state'), 'utf8') !== launcherFile)
    throw new Error('Claude Code got ' + fs.readFileSync(path.join(agentsDir, 'claude.state'), 'utf8'));
  if (!fs.readFileSync(path.join(agentsDir, 'claude.log'), 'utf8').includes('mcp add --scope user git-octa --'))
    throw new Error('not added for every folder');
  if (!fs.existsSync(launcherFile)) throw new Error('the git-octa command was not installed');
  await waitFor(
    `!document.querySelector('[data-test=agent-repos]') && $t('.prefs-page', 'None yet')`,
    'no repositories yet',
  );
  await run(`$click('[data-test=agents-allow]')`);
  await saved((p) => p.agents, 'reading');
  await waitFor(`$t('[data-test=agent-repos] li', ${JSON.stringify(demo)})`, 'repository listed as allowed');
  const status = mcp('status');
  if (status.isError) throw new Error(`the MCP server refused the allowed repository: ${status.content[0].text}`);
  if (!JSON.parse(status.content[0].text).branch) throw new Error('the MCP server returned no status');
  const branch = { name: 'agent-e2e' };
  if (!/but not change it/.test(mcp('create_branch', branch).content[0].text))
    throw new Error('the MCP server changed a repository only allowed for reading');
  await waitFor(`!${change}.disabled`, 'changes can be allowed');
  await run(`$click('[data-test=agents-write]')`);
  await saved((p) => p.agentsWrite, 'changes');
  const made = mcp('create_branch', branch);
  if (made.isError) throw new Error(`the MCP server refused a change it was allowed: ${made.content[0].text}`);
  if (!/Let coding agents discard and rewrite/.test(mcp('delete_branch', { branch: 'agent-e2e' }).content[0].text))
    throw new Error('the MCP server deleted a branch without being allowed to rewrite');
  await waitFor(`!${remote}.disabled && !${rewrite}.disabled`, 'remotes and rewriting can be allowed');
  await run(`$click('[data-test=agents-rewrite]')`);
  await saved((p) => p.agentsRewrite, 'rewriting');
  // Ask before agents discard or rewrite: on by default, Don't Allow changes nothing.
  await waitFor(`document.querySelector('[data-test=agents-ask-first]')?.checked`, 'asking first is on');
  await answerNextQuestion(1);
  const refused = mcp('delete_branch', { branch: 'agent-e2e' });
  if (!refused.isError || !/didn't allow deleting branch agent-e2e/.test(refused.content[0].text))
    throw new Error(`Don't Allow: ${refused.content[0].text}`);
  if (!gitc(demo, 'branch', '--list', 'agent-e2e')) throw new Error("the branch was deleted after Don't Allow");
  const question = await questionAsked();
  if (!/wants to discard or rewrite something in demo/.test(question?.message ?? ''))
    throw new Error(`asked: ${question?.message}`);
  if (!question.detail.includes('deleting branch agent-e2e') || question.buttons[question.defaultId] !== "Don't Allow")
    throw new Error(`asked: ${JSON.stringify(question)}`);
  if (gitc(demo, 'for-each-ref', 'refs/git-octa/')) throw new Error("Don't Allow still saved a recovery point");
  await answerNextQuestion(0);
  const deleted = mcp('delete_branch', { branch: 'agent-e2e' });
  if (deleted.isError) throw new Error(`the MCP server refused a rewrite it was allowed: ${deleted.content[0].text}`);
  if (gitc(demo, 'branch', '--list', 'agent-e2e')) throw new Error('the MCP server did not delete the branch');
  for (const ref of gitc(demo, 'for-each-ref', '--format=%(refname)', 'refs/git-octa/').split('\n').filter(Boolean))
    gitc(demo, 'update-ref', '-d', ref);
  const askFirst = () => JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).agents?.askFirst;
  await run(`$click('[data-test=agents-ask-first]')`);
  for (let i = 0; askFirst() !== false; i++) {
    if (i > 100) throw new Error('turning asking first off was not saved');
    await sleep(50);
  }
  await waitFor(`!document.querySelector('[data-test=agents-ask-first]').checked`, 'asking first shows off');
  await run(`$click('[data-test=agents-ask-first]')`);
  for (let i = 0; askFirst() !== true; i++) {
    if (i > 100) throw new Error('turning asking first back on was not saved');
    await sleep(50);
  }
  await run(`$click('[data-test=agents-remote]')`);
  await saved((p) => p.agentsRemote, 'remotes');
  await shot('37b-coding-agents');
  // Turning changes off turns remotes and rewriting off; reading off turns everything off.
  await run(`$click('[data-test=agents-write]')`);
  await saved((p) => !p.agentsWrite && !p.agentsRemote && !p.agentsRewrite, 'turning changes off');
  await waitFor(`${remote}.disabled && !${remote}.checked && ${rewrite}.disabled`, 'remotes and rewriting off');
  await run(`$click('[data-test=agents-write]')`);
  await saved((p) => p.agentsWrite, 'changes again');
  await run(`$click('[data-test=agents-allow]')`);
  await saved((p) => !p.agents && !p.agentsWrite, 'turning off');
  await waitFor(`${change}.disabled && !${change}.checked`, 'changes off with reading');
  await run(`$click('.pref-exit')`);
  ok(
    'Coding Agents: Preferences allows reading, then changes; only then does the MCP server read or change the repository',
  );

  // Activity Log ▸ Agents: the calls above, from the MCP server's process,
  // with the commands they ran; refused calls fail; reads only when asked.
  await run(`$click('.statusbar .sb-btn[aria-label="Activity Log"]')`);
  await run(`$click('[data-test=activity-agents]')`);
  await waitFor(
    `$all('[data-test=agent-log-row]').some((r) => r.textContent.includes('Delete a branch') && r.textContent.includes('branch -D agent-e2e'))`,
    'the agent deleting the branch, with its git command',
  );
  await waitFor(
    `$all('[data-test=agent-log-row].failed').some((r) => r.textContent.includes("didn't allow deleting branch agent-e2e"))`,
    "the delete the user didn't allow, failed",
  );
  if (await run(`return $all('[data-test=agent-log-row]').some((r) => r.textContent.includes(': Status'))`))
    throw new Error('read-only tool calls are hidden by default');
  await run(`$click('.activity-reads input')`);
  await waitFor(`$all('[data-test=agent-log-row]').some((r) => r.textContent.includes(': Status'))`, 'reads shown');
  await shot('37c-activity-agents');
  await run(`$click('.activity-reads input')`);
  await run(`$click('.activity .dialog-actions button', 'Close')`);
  await waitFor(`!document.querySelector('.activity')`, 'activity log closed');
  ok(
    'Activity Log ▸ Agents: what coding agents did through Git Octa, with the git commands, refusals and reads on request',
  );
}

// The Clone dialog's list of the connected account's repositories on `host`.
const cloneFromHost = async (host, count) => {
  await run(`$all('.tb-picker')[0].click()`);
  await run(`$click('.context-menu button', 'Clone repository')`);
  await waitFor(`$t('.modal h3', 'Clone a repository')`, 'clone dialog');
  await run(`$click('[data-test=clone-from-${host}]')`);
  await waitFor(`$all('[data-test=clone-repos] .hosted-repo').length === ${count}`, `${host} repositories listed`);
};
const cloneField = (label) => `$t('.modal .field', '${label}').querySelector('input').value`;
const openInit = async (host) => {
  await run(`$all('.tb-picker')[0].click()`);
  await run(`$click('.context-menu button', 'Init repository')`);
  await waitFor(`$t('.modal h3', 'Initialize a repository')`, 'init dialog');
  await run(`$click('[data-test=init-${host}]')`);
};
const keyAdded = async (host, name) => {
  await openPrefs('SSH');
  await waitFor(`document.querySelector('[data-test=ssh-add-${host}]')`, 'Add public key to');
  await run(`$click('[data-test=ssh-add-${host}]')`);
  await waitFor(`$t('.toast, .sb-note', 'Public key added to your ${name} account')`, `key added to ${name}`);
  await run(`$click('.pref-exit')`);
};

// Pull Requests and GitHub Issues, from a mock GitHub API (GITOCTA_GITHUB_API)
{
  const assert = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };
  const loginSha = gitc(demo, 'rev-parse', 'feature/login');
  const pr = (number, title, author, head, extra = {}) => ({
    number,
    title,
    html_url: `https://github.com/ada/demo/pull/${number}`,
    user: { login: author },
    assignees: [],
    requested_reviewers: [],
    labels: [],
    draft: false,
    head: {
      ref: head.ref,
      sha: head.sha,
      repo: {
        full_name: head.repo,
        owner: { login: head.repo.split('/')[0] },
        clone_url: `https://github.com/${head.repo}.git`,
      },
    },
    base: { ref: main, repo: { full_name: 'ada/demo' } },
    ...extra,
  });
  const baseSha = gitc(demo, 'rev-parse', 'feature/login~2');
  const writes = [];
  const comments = [];
  let merged = false;
  let release = { tag_name: 'v99.0.0', html_url: 'https://github.com/Drivakos/git-octa-releases/releases/tag/v99.0.0' };
  const releaseAuth = [];
  const ghServer = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const json = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    if (req.url === '/repos/Drivakos/git-octa-releases/releases/latest') {
      releaseAuth.push(req.headers.authorization ?? null);
      return release ? json(200, release) : json(404, { message: 'Not Found' });
    }
    if (req.method !== 'GET') {
      const body = raw ? JSON.parse(raw) : null;
      writes.push({ method: req.method, url: req.url, body });
      if (req.url === '/repos/ada/demo/issues/1/comments') {
        const c = {
          id: comments.length + 10,
          user: { login: 'ada' },
          body: body.body,
          body_html: `<p>${body.body}</p>`,
          created_at: '2026-01-03T00:00:00Z',
        };
        comments.push(c);
        return json(201, c);
      }
      if (req.url === '/repos/ada/demo/pulls/1/merge') {
        merged = true;
        return json(200, { merged: true });
      }
      if (req.url === '/repos/ada/demo/pulls')
        return json(201, { number: 9, html_url: 'https://github.com/ada/demo/pull/9' });
      if (req.url === '/login/device/code')
        return json(200, {
          device_code: 'octa-device',
          user_code: 'WDJB-MJHT',
          verification_uri: 'http://127.0.0.1:9473/login/device',
          expires_in: 900,
          interval: 0.2,
        });
      if (req.url === '/login/oauth/access_token') {
        // Pending until the second poll, as while the user is still on GitHub.
        return json(
          200,
          writes.filter((x) => x.url === req.url).length < 2
            ? { error: 'authorization_pending' }
            : {
                access_token: 'gho_octatest',
                refresh_token: 'ghr_octatest',
                expires_in: 28800,
                refresh_token_expires_in: 15897600,
                token_type: 'bearer',
                scope: 'repo',
              },
        );
      }
      return json(req.method === 'DELETE' ? 204 : 200, req.method === 'DELETE' ? undefined : {});
    }
    if (req.url === '/repos/ada/demo')
      return json(200, {
        default_branch: main,
        permissions: { push: true },
        allow_merge_commit: true,
        allow_squash_merge: true,
        allow_rebase_merge: false,
      });
    if (req.url.startsWith('/repos/ada/demo/labels')) return json(200, [{ name: 'bug' }, { name: 'docs' }]);
    if (req.url.startsWith('/repos/ada/demo/assignees')) return json(200, [{ login: 'ada' }, { login: 'bob' }]);
    if (req.url === '/repos/ada/demo/pulls/1') {
      return json(200, {
        ...pr(1, 'Add login page', 'ada', { ref: 'feature/login', sha: loginSha, repo: 'ada/demo' }),
        body: 'Adds the login',
        body_html:
          '<p>Adds the <strong>login</strong></p><script>window.hacked = 1</script><img src=x onerror="window.hacked = 2">' +
          '<noscript><p title="</noscript><img src=x onerror=window.hacked=3>"></p></noscript>' +
          '<a href="java&#x09;script:window.hacked=4">js</a><a href="data:text/html,x">data</a><a href="https://example.com/ok">ok</a>' +
          '<form action="https://example.com"><button formaction="javascript:1">b</button><input name="q"></form>' +
          '<svg><a xlink:href="javascript:1"><text>s</text></a></svg><iframe srcdoc="<script>parent.hacked=5</script>"></iframe>' +
          '<ul><li class="task-list-item modal-backdrop"><input type="checkbox" checked> done</li></ul>' +
          '<p style="position:fixed;inset:0" class="modal">styled</p>',
        state: merged ? 'closed' : 'open',
        merged,
        mergeable: true,
        mergeable_state: 'clean',
        commits: 2,
        additions: 2,
        deletions: 0,
        changed_files: 1,
        base: { ref: main, sha: baseSha, repo: { full_name: 'ada/demo' } },
      });
    }
    if (req.url.startsWith('/repos/ada/demo/pulls/1/reviews'))
      return json(200, [
        { id: 1, user: { login: 'bob' }, state: 'APPROVED', body: '', submitted_at: '2026-01-01T00:00:00Z' },
      ]);
    if (req.url.startsWith('/repos/ada/demo/issues/1/comments')) return json(200, comments);
    if (req.url.startsWith('/repos/ada/demo/pulls/1/files'))
      return json(200, [{ filename: 'login.txt', status: 'added', additions: 2, deletions: 0 }]);
    if (req.url.startsWith(`/repos/ada/demo/commits/${loginSha}/check-runs`))
      return json(200, {
        check_runs: [{ name: 'build', status: 'completed', conclusion: 'success', html_url: 'https://ci.example/1' }],
      });
    if (req.url === `/repos/ada/demo/commits/${loginSha}/status`) return json(200, { statuses: [] });
    if (req.url === '/repos/ada/demo/issues/4')
      return json(200, {
        number: 4,
        title: 'Login fails',
        html_url: 'https://github.com/ada/demo/issues/4',
        user: { login: 'bob' },
        assignees: [{ login: 'ada' }],
        labels: [{ name: 'bug' }],
        state: 'open',
        body: 'It fails',
        body_html: '<p>It fails</p>',
        created_at: '2026-01-01T00:00:00Z',
      });
    if (req.url.startsWith('/repos/ada/demo/issues/4/comments')) return json(200, []);
    if (req.url === '/user')
      return json(
        200,
        req.headers.authorization === 'Bearer gho_octatest' ? { login: 'ada', name: 'Ada Lovelace' } : { login: 'ada' },
      );
    if (req.url === '/user/repos?per_page=100&sort=updated')
      return json(200, [
        {
          full_name: 'ada/tools',
          private: true,
          description: null,
          clone_url: 'https://github.com/ada/tools.git',
          ssh_url: 'git@github.com:ada/tools.git',
          updated_at: '2026-01-01T00:00:00Z',
        },
        {
          full_name: 'ada/demo',
          private: false,
          description: 'The demo',
          clone_url: 'https://github.com/ada/demo.git',
          ssh_url: 'git@github.com:ada/demo.git',
          updated_at: '2026-03-01T00:00:00Z',
        },
      ]);
    if (req.url.startsWith('/repos/ada/demo/pulls?')) {
      return json(200, [
        pr(1, 'Add login page', 'ada', { ref: 'feature/login', sha: loginSha, repo: 'ada/demo' }),
        pr(
          2,
          'Fix crash',
          'bob',
          { ref: 'crash', sha: 'b'.repeat(40), repo: 'ada/demo' },
          { requested_reviewers: [{ login: 'ada' }], labels: [{ name: 'bug' }] },
        ),
        pr(
          3,
          'Faster startup',
          'bob',
          { ref: 'fast', sha: 'c'.repeat(40), repo: 'bob/demo' },
          { assignees: [{ login: 'ada' }], draft: true },
        ),
      ]);
    }
    if (req.url.startsWith('/repos/ada/demo/issues?')) {
      return json(200, [
        {
          number: 4,
          title: 'Login fails',
          html_url: 'https://github.com/ada/demo/issues/4',
          user: { login: 'bob' },
          assignees: [{ login: 'ada' }],
          labels: [{ name: 'bug' }],
        },
        {
          number: 5,
          title: 'Write docs',
          html_url: 'https://github.com/ada/demo/issues/5',
          user: { login: 'bob' },
          assignees: [],
          labels: [],
        },
      ]);
    }
    json(404, { message: 'Not Found' });
  });
  await new Promise((r) => ghServer.listen(9473, '127.0.0.1', r));

  // Help > Check for Updates (here from the palette): asks for the latest release without the token.
  await key('P', { ctrl: true, shift: true });
  await palette('check for updates');
  await waitFor(
    `$t('.modal h3', 'Update available') && $t('.modal .dialog-msg', 'Git Octa 99.0.0 is available')`,
    'update offered',
  );
  await shot('39a-update-available');
  await run(`$click('.modal .dialog-actions button', 'Cancel')`);
  // A development build can't install it, so the status bar links to the release page.
  await waitFor(`$t('[data-test=update]', 'Git Octa 99.0.0 is available')`, 'update in the status bar');
  // It also gets a notification that stays up. Closing it only hides it until the next start.
  await waitFor(
    `$t('.toast', 'Git Octa 99.0.0 is available') && $t('.toast .toast-action', 'Download') && $t('.toast .toast-more', "Don't show again")`,
    'update notification',
  );
  await shot('39a-update-notification');
  await run(`$click('.toast', 'Git Octa 99.0.0 is available')`);
  await waitFor(`!$t('.toast', 'Git Octa 99.0.0 is available')`, 'update notification closed');
  await sleep(500);
  assert(
    (await run(`return (await window.octa.uiPrefs()).data.updateNoticeSkipped ?? null`)) === null,
    'closing skips nothing',
  );
  // Don't show again skips that version only: the next one notifies again.
  const newRelease = (tag) => ({ tag_name: tag, html_url: release.html_url });
  const checkNow = async () => {
    await key('P', { ctrl: true, shift: true });
    await palette('check for updates');
    await waitFor(`$t('.modal h3', 'Update available')`, 'update offered again');
    await run(`$click('.modal .dialog-actions button', 'Cancel')`);
  };
  release = newRelease('v99.1.0');
  await checkNow();
  await waitFor(`$t('.toast', 'Git Octa 99.1.0 is available')`, 'newer update notification');
  await run(`$click('.toast .toast-more', "Don't show again")`);
  await waitFor(`!$t('.toast', 'Git Octa 99.1.0 is available')`, 'update notification skipped');
  await waitFor(
    `(await window.octa.uiPrefs()).data.updateNoticeSkipped === '99.1.0'`,
    'skipped version remembered in the settings',
  );
  release = newRelease('v99.2.0');
  await checkNow();
  await waitFor(`$t('.toast', 'Git Octa 99.2.0 is available')`, 'next version notifies again');
  await run(`$click('.toast', 'Git Octa 99.2.0 is available')`);
  // A skipped version gets no notification again, only the status bar.
  release = newRelease('v99.3.0');
  await checkNow();
  await waitFor(`$t('.toast', 'Git Octa 99.3.0 is available')`, 'notification for 99.3.0');
  await run(`$click('.toast .toast-more', "Don't show again")`);
  await waitFor(`!$t('.toast', 'Git Octa 99.3.0 is available')`, '99.3.0 skipped');
  await checkNow();
  await waitFor(`$t('[data-test=update]', 'Git Octa 99.3.0 is available')`, 'status bar offers the skipped version');
  await sleep(500);
  assert(
    !(await run(`return !!$t('.toast', 'Git Octa 99.3.0 is available')`)),
    'no notification for a skipped version',
  );
  release = { tag_name: 'v0.5.0', html_url: release.html_url };
  await key('P', { ctrl: true, shift: true });
  await palette('check for updates');
  await waitFor(`$t('.toast, .sb-note', 'is the latest version')`, 'up to date');
  await waitFor(`!document.querySelector('[data-test=update]')`, 'status bar update cleared');
  // A failed check stays in the status bar, and clicking it checks again.
  const upToDate = release;
  release = null;
  await key('P', { ctrl: true, shift: true });
  await palette('check for updates');
  await waitFor(`$t('.toast', "Couldn't check for updates: No published release found")`, 'check error toast');
  await waitFor(
    `$t('[data-test=update]', "Couldn't check for updates") && document.querySelector('[data-test=update]').title.includes('git-octa-releases')`,
    'check error in the status bar',
  );
  await shot('39b-update-check-failed');
  release = upToDate;
  await run(`$click('[data-test=update]')`);
  await waitFor(`!document.querySelector('[data-test=update]')`, 'check error cleared after a retry');
  assert(
    releaseAuth.length === 8 && releaseAuth.every((a) => a === null),
    'no token sent: ' + JSON.stringify(releaseAuth),
  );
  const startBranch = gitc(demo, 'branch', '--show-current');
  gitc(demo, 'remote', 'add', 'origin', 'https://github.com/ada/demo.git');
  const section = (title) =>
    `$all('.side-section').find((s) => s.querySelector('.side-title')?.textContent === '${title}')`;
  const groups = (title) =>
    run(
      `return [...${section(title)}.querySelectorAll('.side-item.group')].filter((g) => !g.classList.contains('nested-group')).map((g) => g.querySelector('.item-name').textContent + ' ' + g.querySelector('.track').textContent)`,
    );
  await waitFor(
    `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '3'`,
    'pull requests section',
  );
  // Both start folded at the bottom of the panel.
  assert(
    await run(
      `return !${section('Pull Requests')}.classList.contains('open') && !${section('GitHub Issues')}.classList.contains('open')`,
    ),
    'hosting sections start collapsed',
  );
  await run(
    `${section('Pull Requests')}.querySelector('.side-head').click(); ${section('GitHub Issues')}.querySelector('.side-head').click()`,
  );
  assert(
    JSON.stringify(await groups('Pull Requests')) ===
      JSON.stringify(['My Pull Requests 1', 'Assigned To Me 1', 'Review Requested 1', 'All Pull Requests 3']),
    'default pull request filters: ' + (await groups('Pull Requests')),
  );
  await waitFor(
    `${section('GitHub Issues')}?.querySelector('.side-head .count')?.textContent === '2'`,
    'issues section',
  );
  assert(
    JSON.stringify(await groups('GitHub Issues')) === JSON.stringify(['All Open Issues 2', 'My Open Issues 1']),
    'default issue filters: ' + (await groups('GitHub Issues')),
  );
  await shot('38-pull-requests');

  // A pull request row opens the pull request view and highlights its head commit.
  await run(`$t('.side-item', '#1 Add login page').click()`);
  await waitFor(
    `document.querySelector('.graph-row.selected .msg-text')?.textContent === 'Polish login'`,
    'pull request head selected in the graph',
  );
  const prPanel = `document.querySelector('[data-test=pr-panel]')`;
  await waitFor(
    `${prPanel}?.textContent.includes('Every check passed') && ${prPanel}.querySelector('.md strong')?.textContent === 'login'`,
    'pull request view',
  );
  assert(
    await run(`const md = ${prPanel}.querySelector('.md');
      const links = [...md.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'));
      const box = md.querySelector('input');
      return !window.hacked && !md.querySelector('script, noscript, form, button, svg, iframe, [onerror], [style], [formaction], .modal, .modal-backdrop')
        && md.querySelectorAll('input').length === 1 && box.type === 'checkbox' && box.disabled && box.checked
        && md.querySelector('li').className === 'task-list-item'
        && links.length === 1 && links[0] === 'https://example.com/ok'
        && [...md.querySelectorAll('a')].every((a) => a.target === '_blank' && a.rel === 'noreferrer')`),
    'description sanitized',
  );
  assert(
    await run(
      `return ${prPanel}.textContent.includes('ada wants to merge feature/login into ${main}') && $t('.gh-reviewer', 'bob')?.textContent.includes('approved')`,
    ),
    'pull request summary and reviewers',
  );
  await run(`$click('[data-test=pr-panel] .file-row', 'login.txt')`);
  await waitFor(`$t('.diff-table', 'login')`, 'pull request file diff from the repository');
  await shot('40-pull-request-view');
  await run(`$click('[data-test=pr-panel] .file-row', 'login.txt')`);
  await waitFor(
    `!document.querySelector('.diff-table') && !$t('[data-test=pr-panel] .file-row.active', 'login.txt')`,
    'second click on the file closes its diff',
  );
  await run(`$click('[data-test=pr-panel] .file-row', 'login.txt')`);
  await waitFor(`$t('.diff-table', 'login')`, 'third click opens it again');
  await key('Escape');
  await waitFor(
    `!document.querySelector('.diff-table') && $t('.side-item', '#4 Login fails')`,
    'diff closed, left panel back',
  );
  await run(`$type(${prPanel}.querySelector('.gh-add-comment textarea'), 'Ship it')`);
  await run(`$click('[data-test=pr-panel] .gh-add-comment button', 'Add Comment')`);
  await waitFor(`$t('[data-test=pr-panel] .gh-comment', 'Ship it')`, 'comment added');
  await run(
    `$all('[data-test=pr-panel] .gh-radio').find((l) => l.textContent.includes('Approve')).querySelector('input').click()`,
  );
  await run(`$click('[data-test=pr-panel] button', 'Submit Review')`);
  await waitFor(`$t('.toast, .sb-note', 'Review submitted')`, 'review submitted');
  await run(`$select(${prPanel}.querySelector('.gh-block select'), 'squash')`);
  await waitFor(`$t('[data-test=pr-panel] button', 'Confirm Squash and merge')`, 'squash picked');
  assert(
    await run(`return ![...${prPanel}.querySelector('.gh-block select').options].some((o) => o.value === 'rebase')`),
    'disabled merge methods hidden',
  );
  await run(`$click('[data-test=pr-panel] button', 'Confirm Squash and merge')`);
  await waitFor(`$t('[data-test=pr-panel]', 'Pull request merged')`, 'merged');
  await run(`$click('[data-test=pr-panel] button', 'Delete branch')`);
  await waitFor(`$t('.toast, .sb-note', 'Deleted feature/login on GitHub')`, 'branch deleted on GitHub');
  const w = (url) => writes.find((x) => x.url === url);
  assert(w('/repos/ada/demo/issues/1/comments')?.body.body === 'Ship it', 'comment posted');
  assert(
    JSON.stringify(w('/repos/ada/demo/pulls/1/reviews')?.body) === JSON.stringify({ event: 'APPROVE', body: '' }),
    'review posted',
  );
  assert(
    JSON.stringify(w('/repos/ada/demo/pulls/1/merge')?.body) ===
      JSON.stringify({
        merge_method: 'squash',
        sha: loginSha,
        commit_title: 'Add login page (#1)',
        commit_message: '',
      }),
    'merge request: ' + JSON.stringify(w('/repos/ada/demo/pulls/1/merge')?.body),
  );
  assert(w('/repos/ada/demo/git/refs/heads/feature/login')?.method === 'DELETE', 'branch delete request');
  await run(`$all('[data-test=pr-panel] .gh-head button').find((b) => b.title === 'Close').click()`);
  await waitFor(`!${prPanel}`, 'pull request view closed');

  // An issue opens in the right panel; it can be closed from there.
  await run(`$t('.side-item', '#4 Login fails').click()`);
  await waitFor(
    `$t('[data-test=issue-panel]', 'Created by bob') && $t('[data-test=issue-panel] .md', 'It fails') && document.querySelector('[data-test=issue-branch-name]')?.value === '4-login-fails'`,
    'issue view',
  );
  await run(`$click('[data-test=issue-panel] button', 'Close issue')`);
  for (let i = 0; i < 50 && !writes.some((x) => x.url === '/repos/ada/demo/issues/4'); i++) await sleep(100);
  assert(
    JSON.stringify(writes.find((x) => x.url === '/repos/ada/demo/issues/4')?.body) ===
      JSON.stringify({ state: 'closed' }),
    'issue closed',
  );
  await run(`$all('[data-test=issue-panel] .gh-head button').find((b) => b.title === 'Close').click()`);

  // The Create Pull Request panel, from a pushed branch's menu.
  gitc(demo, 'update-ref', 'refs/remotes/origin/feature/login', loginSha);
  gitc(demo, 'update-ref', `refs/remotes/origin/${main}`, gitc(demo, 'rev-parse', main));
  gitc(demo, 'branch', '-q', '--set-upstream-to=origin/feature/login', 'feature/login');
  await waitFor(
    `$all('.side-item').some((e) => e.title === 'feature/login → origin/feature/login')`,
    'branch tracks origin',
  );
  await run(`$ctx($all('.side-item').find((e) => e.title === 'feature/login → origin/feature/login'))`);
  await run(`$click('.context-menu .menu-item', 'Start a pull request from feature/login')`);
  await waitFor(
    `document.querySelector('[data-test=pr-title]')?.value === 'Polish login' && document.querySelector('[data-test=pr-to-branch]')?.value === '${main}' && document.querySelector('[data-test=pr-from-branch]')?.value === 'feature/login'`,
    'create pull request panel',
  );
  await run(
    `$select($all('[data-test=create-pr] .gh-pick').find((p) => p.textContent.startsWith('Reviewers')).querySelector('select'), 'bob')`,
  );
  await run(`$all('[data-test=create-pr] .gh-draft input')[0].click()`);
  await shot('41-create-pull-request');
  await run(`$click('[data-test=create-pr] button', 'Create Pull Request')`);
  await waitFor(
    `$t('.toast, .sb-note', 'Pull request opened') && !document.querySelector('[data-test=create-pr]')`,
    'pull request created',
  );
  assert(
    JSON.stringify(w('/repos/ada/demo/pulls')?.body) ===
      JSON.stringify({ head: 'feature/login', base: main, title: 'Polish login', body: '', draft: true }),
    'create request: ' + JSON.stringify(w('/repos/ada/demo/pulls')?.body),
  );
  assert(
    JSON.stringify(w('/repos/ada/demo/pulls/9/requested_reviewers')?.body) === JSON.stringify({ reviewers: ['bob'] }),
    'reviewers requested',
  );
  await key('Escape');
  await run(`document.querySelector('[data-test=pr-panel] .gh-head button[title=Close]')?.click()`);

  // Its menu checks out a fork's branch through a new remote.
  await run(`$ctx($t('.side-item', '#3 Faster startup'))`);
  const prMenu = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
  assert(
    JSON.stringify(prMenu) ===
      JSON.stringify([
        'View pull request #3 on GitHub',
        'Copy link for pull request #3',
        'Go to fast in graph',
        'Add remote and checkout fast',
      ]),
    'pull request menu: ' + prMenu,
  );
  await key('Escape');

  // Away to a new tab and back: the pull requests show on the next frame, not a skeleton.
  await run(`$all('.tab-icon-btn').find((b) => b.title.startsWith('New tab')).click()`);
  await waitFor(`$t('.tab.active .tab-name', 'New tab')`, 'new tab');
  const prsBack = await run(
    `$click('.tab', 'demo'); await new Promise(requestAnimationFrame); return ${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent ?? null`,
  );
  assert(prsBack === '3', 'pull requests right after switching back: ' + prsBack);
  await run(
    `$all('.tab').find((t) => t.querySelector('.tab-name').textContent === 'New tab').querySelector('.tab-close').click()`,
  );
  await waitFor(`!$t('.tab .tab-name', 'New tab') && $t('.tab.active .tab-name', 'demo')`, 'new tab closed');
  // The new tab had no left panel, so the sections are folded again.
  for (const title of ['Pull Requests', 'GitHub Issues'])
    await run(
      `if (!${section(title)}.classList.contains('open')) ${section(title)}.querySelector('.side-head').click()`,
    );
  ok('switching back to a tab shows its pull requests at once');

  // The section's own search, then a custom filter saved for the repository, then removed.
  await run(`$type(${section('Pull Requests')}.querySelector('.side-search input'), '#2')`);
  await waitFor(
    `${section('Pull Requests')}.querySelector('.side-head .count').textContent === '1'`,
    'pull request search',
  );
  await run(`$type(${section('Pull Requests')}.querySelector('.side-search input'), '')`);
  await run(`${section('Pull Requests')}.querySelector('.side-search button').click()`);
  await waitFor(`$t('.modal h3', 'New Pull Request Filter')`, 'filter dialog');
  await run(
    `const [n, q] = $all('.modal .field input'); $type(n, 'Bugs'); $type(q, 'label:bug'); $click('.modal button[type=submit]')`,
  );
  await waitFor(`$all('.side-item.group').some((g) => g.textContent === 'Bugs1')`, 'custom filter row');
  const repoSettings = JSON.parse(
    fs.readFileSync(path.join(path.dirname(shotsDir), 'userdata', 'settings.json'), 'utf8'),
  ).repos[demo];
  assert(
    repoSettings.pullRequests.filters.map((f) => f.name).join() ===
      'My Pull Requests,Assigned To Me,Review Requested,All Pull Requests,Bugs',
    'filters saved for the repository',
  );
  await run(`$ctx($all('.side-item.group').find((g) => g.textContent === 'Bugs1'))`);
  await run(`$click('.context-menu .menu-item', 'Delete filter')`);
  await run(`$click('.modal button', 'Remove')`);
  await waitFor(`!$all('.side-item.group').some((g) => g.textContent === 'Bugs1')`, 'custom filter removed');

  // An issue's menu creates a branch named after it.
  await run(`$ctx($t('.side-item', '#4 Login fails'))`);
  await run(`$click('.context-menu .menu-item', 'Start a Branch for This Issue')`);
  await waitFor(`$all('.modal .field input')[0]?.value === '4-login-fails'`, 'issue branch name');
  await run(`$click('.modal button[type=submit]')`);
  await waitFor(`$t('.toast, .sb-note', 'Created branch 4-login-fails')`, 'issue branch created');
  assert(gitc(demo, 'branch', '--show-current') === '4-login-fails', 'issue branch checked out');

  await openIntegration('github');
  await waitFor(
    `$t('[data-test=github-status]', '@ada') && $t('[data-test=github-status]', 'From the GITHUB_TOKEN / GH_TOKEN environment variable') && !document.querySelector('[data-test=github-disconnect]')`,
    'integrations status',
  );
  await run(`$click('[data-test=github-connect]')`);
  await waitFor(`$t('[data-test=github-code]', 'WDJB-MJHT')`, 'device code shown');
  await shot('39-integrations');
  await waitFor(
    `$t('[data-test=github-status]', '@ada (Ada Lovelace)') && $t('[data-test=github-status]', 'Signed in through Git Octa') && $t('.toast, .sb-note', 'Connected to GitHub as @ada') && !document.querySelector('[data-test=github-device]')`,
    'connected through the browser',
    10000,
  );
  const device = writes.find((x) => x.url === '/login/device/code')?.body;
  assert(
    device?.client_id === 'octa-test-client' &&
      device.scope.split(' ').includes('repo') &&
      device.scope.split(' ').includes('offline_access'),
    'device code asked with the client ID and scopes ' + JSON.stringify(device),
  );
  assert(
    writes
      .filter((x) => x.url === '/login/oauth/access_token')
      .every(
        (x) =>
          x.body.device_code === 'octa-device' && x.body.grant_type === 'urn:ietf:params:oauth:grant-type:device_code',
      ),
    'token polled with the device code',
  );
  await shot('39b-integrations-connected');
  await run(`$click('.pref-exit')`);

  gitc(demo, 'switch', '-q', startBranch);
  gitc(demo, 'branch', '-q', '-D', '4-login-fails');
  gitc(demo, 'remote', 'remove', 'origin');
  await waitFor(`!${section('Pull Requests')}`, 'sections gone without a GitHub remote');
  // The connected account answers git's HTTPS login for the GitHub host, with no prompt,
  // ahead of the user's own credential helper (here one with another account's login).
  const ghOrigin = `http://127.0.0.1:${gitPort}`;
  gitc(
    fixture,
    'config',
    '--global',
    `credential.${ghOrigin}.helper`,
    '!f(){ echo username=other; echo password=wrong; }; f',
  );
  gitc(demo, 'remote', 'add', 'gh', `${ghOrigin}/private.git`);
  const fetched = await run(`return await Promise.race([window.octa.git('fetchRemote', ${JSON.stringify(demo)}, 'gh'),
    new Promise((r) => setTimeout(() => r({ ok: false, prompt: document.querySelector('.modal')?.textContent ?? 'timed out' }), 10000))])`);
  assert(fetched.ok, 'fetch with the connected token ' + JSON.stringify(fetched));
  assert(gitc(demo, 'rev-parse', '--verify', 'gh/main'), 'fetched from the token-protected host');
  gitc(demo, 'remote', 'remove', 'gh');
  const ghClone = path.join(fixture, 'gh-clone');
  const cloned =
    await run(`return await Promise.race([window.octa.cloneRepo('${ghOrigin}/private.git', ${JSON.stringify(ghClone)}, {}),
    new Promise((r) => setTimeout(() => r({ ok: false, prompt: document.querySelector('.modal')?.textContent ?? 'timed out' }), 10000))])`);
  assert(cloned.ok, 'clone with the connected token ' + JSON.stringify(cloned));
  gitc(fixture, 'config', '--global', '--unset', `credential.${ghOrigin}.helper`);
  // Opening the clone moved the watcher and the recent list to it: back to demo.
  await run(
    `await window.octa.openRepo(${JSON.stringify(demo)}); await window.octa.recentRemove(${JSON.stringify(ghClone)}); return true`,
  );

  // Clone dialog: the connected account's repositories, newest first, with a search.
  await cloneFromHost('github', 2);
  assert(
    (await run(`return $all('[data-test=clone-repos] .hosted-repo-name').map((e) => e.textContent).join()`)) ===
      'ada/demo,ada/tools',
    'github repositories, newest first',
  );
  await run(`$type('[data-test=clone-search]', 'tool')`);
  await waitFor(`$all('[data-test=clone-repos] .hosted-repo').length === 1`, 'repositories searched');
  await run(`$click('[data-test=clone-repos] .hosted-repo', 'ada/tools')`);
  await waitFor(
    `${cloneField('Repository URL')} === 'https://github.com/ada/tools.git' && ${cloneField('Folder name')} === 'tools'`,
    'the picked repository fills in the URL and folder',
  );
  await run(`$click('.hosted-repos .seg button', 'SSH')`);
  await waitFor(`${cloneField('Repository URL')} === 'git@github.com:ada/tools.git'`, 'its SSH address');
  await shot('39c-clone-from-github');
  await run(`$click('.modal button', 'Cancel')`);
  // Preferences > SSH: the generated public key added to the account.
  await keyAdded('github', 'GitHub');
  const ghKey = w('/user/keys')?.body;
  assert(
    ghKey?.key.startsWith('ssh-ed25519 ') && ghKey.title.startsWith('Git Octa ('),
    'github key request: ' + JSON.stringify(ghKey),
  );

  await openIntegration('github');
  await waitFor(`document.querySelector('[data-test=github-disconnect]')`, 'connected account shown');
  await run(`$click('[data-test=github-disconnect]')`);
  await waitFor(
    `$t('[data-test=github-status]', 'From the GITHUB_TOKEN / GH_TOKEN environment variable') && document.querySelector('[data-test=github-connect]')`,
    'disconnected, back to the environment token',
  );
  await run(`$click('.pref-exit')`);
  ghServer.close();
  ok(
    'Pull Requests and GitHub Issues: default filters with counts; pull request view (checks, reviewers, sanitized description, file diff, comment, review, squash merge, delete branch); issue view (close); Create Pull Request panel; fork checkout menu, section search, custom filter, branch from an issue; Connect to GitHub in the browser (device code), the connected token answers the HTTPS login for git, the Clone dialog lists the account’s repositories, the SSH key added to the account, Disconnect',
  );
}

// Bitbucket Cloud and Bitbucket Data Center, from mock servers
// (GITOCTA_BITBUCKET_API and the Data Center address saved in Preferences).
{
  const assert = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };
  const loginSha = gitc(demo, 'rev-parse', 'feature/login');
  const baseSha = gitc(demo, 'rev-parse', 'feature/login~2');
  const writes = [];
  const read = async (req) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    return raw ? JSON.parse(raw) : null;
  };
  const reply = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  const section = (title) =>
    `$all('.side-section').find((s) => s.querySelector('.side-title')?.textContent === '${title}')`;
  const groups = (title) =>
    run(
      `return [...${section(title)}.querySelectorAll('.side-item.group')].filter((g) => !g.classList.contains('nested-group')).map((g) => g.querySelector('.item-name').textContent + ' ' + g.querySelector('.track').textContent)`,
    );
  const w = (method, url) => writes.find((x) => x.method === method && x.url === url);
  const prPanel = `document.querySelector('[data-test=pr-panel]')`;
  // A remote branch for feature/login on `remote`, which feature/login tracks.
  const trackOn = (remote) => {
    gitc(demo, 'update-ref', `refs/remotes/${remote}/feature/login`, loginSha);
    gitc(demo, 'update-ref', `refs/remotes/${remote}/${main}`, gitc(demo, 'rev-parse', main));
    gitc(demo, 'branch', '-q', `--set-upstream-to=${remote}/feature/login`, 'feature/login');
  };
  const startPullRequest = async () => {
    await waitFor(
      `$all('.side-item').some((e) => e.title === 'feature/login → origin/feature/login')`,
      'branch tracks origin',
    );
    await run(`$ctx($all('.side-item').find((e) => e.title === 'feature/login → origin/feature/login'))`);
    await run(`$click('.context-menu .menu-item', 'Start a pull request from feature/login')`);
    await waitFor(
      `document.querySelector('[data-test=pr-title]')?.value === 'Polish login' && document.querySelector('[data-test=pr-to-branch]')?.value === '${main}'`,
      'create pull request panel',
    );
    await run(
      `$select($all('[data-test=create-pr] .gh-pick').find((p) => p.textContent.startsWith('Reviewers')).querySelector('select'), 'bob')`,
    );
  };

  // --- Bitbucket Cloud -------------------------------------------------------
  const bbAuth = 'Basic ' + Buffer.from('ada@example.com:bb-test-token').toString('base64');
  const person = (name) => ({
    nickname: name,
    display_name: name === 'ada' ? 'Ada Lovelace' : 'Bob',
    uuid: `{${name}}`,
    links: { avatar: { href: `https://evil.example/${name}.png` } },
  });
  let bbMerged = false;
  const bbComments = [];
  const cloudPr = (id, title, author, branch, hash, extra = {}) => ({
    id,
    title,
    state: 'OPEN',
    author: person(author),
    links: { html: { href: `https://bitbucket.org/ada/demo/pull-requests/${id}` } },
    source: { branch: { name: branch }, commit: { hash }, repository: { full_name: 'ada/demo' } },
    destination: {
      branch: { name: main, merge_strategies: ['merge_commit', 'squash', 'fast_forward'] },
      commit: { hash: baseSha.slice(0, 12) },
      repository: { full_name: 'ada/demo' },
    },
    reviewers: [],
    participants: [],
    created_on: '2026-01-01T00:00:00Z',
    ...extra,
  });
  const cloudPulls = () => [
    cloudPr(1, 'Add login page', 'ada', 'feature/login', loginSha.slice(0, 12), {
      reviewers: [person('bob')],
      participants: [
        {
          user: person('bob'),
          role: 'REVIEWER',
          approved: true,
          state: 'approved',
          participated_on: '2026-01-02T00:00:00Z',
        },
      ],
    }),
    cloudPr(2, 'Fix crash', 'bob', 'crash', 'b'.repeat(12), { reviewers: [person('ada')] }),
  ];
  const bbReads = [];
  const bbServer = http.createServer(async (req, res) => {
    const body = await read(req);
    const url = req.url;
    if (req.method === 'GET') bbReads.push(url);
    const json = (status, b) => reply(res, status, b);
    if (req.headers.authorization !== bbAuth && url.startsWith('/2.0/user'))
      return json(401, { error: { message: 'Unauthorized' } });
    if (req.method !== 'GET') {
      writes.push({ method: req.method, url, body, auth: req.headers.authorization });
      if (url === '/2.0/repositories/ada/demo/pullrequests/1/comments') {
        const c = {
          id: 50 + bbComments.length,
          user: person('ada'),
          content: { raw: body.content.raw, html: `<p>${body.content.raw}</p>` },
          created_on: '2026-01-03T00:00:00Z',
        };
        bbComments.push(c);
        return json(201, c);
      }
      if (url === '/2.0/repositories/ada/demo/pullrequests/1/merge') {
        bbMerged = true;
        return json(200, { ...cloudPulls()[0], state: 'MERGED' });
      }
      if (url === '/2.0/repositories/ada/demo/pullrequests')
        return json(201, { id: 9, links: { html: { href: 'https://bitbucket.org/ada/demo/pull-requests/9' } } });
      if (url === '/2.0/repositories/ada/made-on-bitbucket') {
        gitc(fixture, 'init', '-q', '--bare', 'ada/made-on-bitbucket.git');
        return json(200, {
          full_name: 'ada/made-on-bitbucket',
          links: { html: { href: 'https://bitbucket.org/ada/made-on-bitbucket' } },
        });
      }
      if (url === '/2.0/users/%7Bada%7D/ssh-keys') return json(201, { uuid: '{key}' });
      return json(req.method === 'DELETE' ? 204 : 200, req.method === 'DELETE' ? undefined : {});
    }
    const path = url.split('?')[0];
    if (path === '/2.0/user') return json(200, person('ada'));
    if (path === '/2.0/user/workspaces') return json(200, { values: [{ workspace: { slug: 'ada', name: 'Ada' } }] });
    if (url === '/2.0/repositories/ada?role=member&pagelen=100&sort=-updated_on')
      return json(200, {
        values: [
          {
            full_name: 'ada/demo',
            is_private: true,
            updated_on: '2026-02-01T00:00:00Z',
            links: { clone: [{ name: 'ssh', href: 'git@bitbucket.org:ada/demo.git' }] },
          },
          { full_name: 'ada/site', is_private: false, updated_on: '2026-01-01T00:00:00Z' },
        ],
      });
    if (path === '/2.0/workspaces/ada/projects') return json(200, { values: [{ key: 'PROJ', name: 'Project' }] });
    if (path === '/2.0/repositories/ada/demo/pullrequests') return json(200, { values: cloudPulls() });
    // Bitbucket Cloud removed its issue tracker; the live API answers 410.
    if (path.startsWith('/2.0/repositories/ada/demo/issues'))
      return json(410, { error: { message: 'Issue tracker has been removed' } });
    if (path === '/2.0/repositories/ada/demo/pullrequests/1')
      return json(200, {
        ...cloudPulls()[0],
        state: bbMerged ? 'MERGED' : 'OPEN',
        description: 'Adds the login',
        rendered: {
          description: {
            html: '<p>Adds the <strong>login</strong></p><script>window.hacked = 1</script><img src=x onerror="window.hacked = 2">',
          },
        },
      });
    if (path === '/2.0/repositories/ada/demo/pullrequests/2') return json(200, cloudPulls()[1]);
    if (/^\/2\.0\/repositories\/ada\/demo\/pullrequests\/2\/\w+$/.test(path)) return json(200, { values: [] });
    if (path === '/2.0/repositories/ada/demo/pullrequests/1/comments') return json(200, { values: bbComments });
    if (path === '/2.0/repositories/ada/demo/pullrequests/1/diffstat')
      return json(200, {
        values: [{ status: 'added', lines_added: 2, lines_removed: 0, old: null, new: { path: 'login.txt' } }],
      });
    if (path === '/2.0/repositories/ada/demo/pullrequests/1/commits')
      return json(200, { values: [{ hash: loginSha }, { hash: gitc(demo, 'rev-parse', 'feature/login~1') }] });
    if (path === '/2.0/repositories/ada/demo/pullrequests/1/statuses')
      return json(200, { values: [{ state: 'SUCCESSFUL', name: 'build', url: 'https://ci.example/1' }] });
    if (path === '/2.0/repositories/ada/demo') return json(200, { mainbranch: { name: main } });
    if (path === '/2.0/user/workspaces/ada/permissions/repositories')
      return json(200, { values: [{ permission: 'write' }] });
    if (path === '/2.0/workspaces/ada/members')
      return json(200, { values: [{ user: person('ada') }, { user: person('bob') }] });
    json(404, { error: { message: 'Not Found' } });
  });
  await new Promise((r) => bbServer.listen(9474, '127.0.0.1', r));

  // An API token with its account's email.
  await openIntegration('bitbucket');
  await waitFor(`$t('[data-test=bitbucket-status]', 'Not connected')`, 'bitbucket not connected');
  assert(
    await run(`return document.querySelector('[data-test=bitbucket-connect]').disabled`),
    'no OAuth client in tests',
  );
  await run(
    `$type('[data-test=bitbucket-email]', 'ada@example.com'); $type('[data-test=bitbucket-token]', 'bb-test-token')`,
  );
  await run(
    `document.querySelector('[data-test=bitbucket-token]').closest('.input-row').querySelector('button').click()`,
  );
  await waitFor(
    `$t('[data-test=bitbucket-status]', 'ada (Ada Lovelace)') && $t('[data-test=bitbucket-status]', 'With an API token for ada@example.com')`,
    'bitbucket connected',
  );
  await shot('42-bitbucket-integrations');
  await run(`$click('.pref-exit')`);

  // Clone dialog and Preferences > SSH on the connected account.
  await cloneFromHost('bitbucket', 2);
  await run(`$click('[data-test=clone-repos] .hosted-repo', 'ada/site')`);
  await waitFor(
    `${cloneField('Repository URL')} === 'http://127.0.0.1:${gitPort}/ada/site.git' && ${cloneField('Folder name')} === 'site'`,
    'bitbucket repository picked',
  );
  await run(`$click('.modal button', 'Cancel')`);
  await keyAdded('bitbucket', 'Bitbucket');
  const bbKey = w('POST', '/2.0/users/%7Bada%7D/ssh-keys')?.body;
  assert(
    bbKey?.key.startsWith('ssh-ed25519 ') && bbKey.label.startsWith('Git Octa ('),
    'bitbucket key request: ' + JSON.stringify(bbKey),
  );

  const startBranch = gitc(demo, 'branch', '--show-current');
  gitc(demo, 'remote', 'add', 'origin', 'https://bitbucket.org/ada/demo.git');
  await waitFor(
    `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '2'`,
    'bitbucket pull requests',
  );
  assert(
    !(await run(`return !!${section('Bitbucket Issues')}`)) && !bbReads.some((u) => u.includes('/issues')),
    'no issues for Bitbucket Cloud, and none asked for',
  );
  await run(
    `const s = ${section('Pull Requests')}; if (!s.classList.contains('open')) s.querySelector('.side-head').click()`,
  );
  // The filters saved above use @me, so they follow the account on each host.
  assert(
    JSON.stringify(await groups('Pull Requests')) ===
      JSON.stringify(['My Pull Requests 1', 'Assigned To Me 0', 'Review Requested 1', 'All Pull Requests 2']),
    'bitbucket pull request filters: ' + (await groups('Pull Requests')),
  );
  assert(
    await run(`return !!${section('Pull Requests')}.querySelector('.remote-avatar.hosted svg')`),
    'bitbucket mark on the remote',
  );
  await shot('43-bitbucket-pull-requests');

  // The pull request view: the abbreviated head id resolves to the graph's commit.
  await run(`$t('.side-item', '#1 Add login page').click()`);
  await waitFor(
    `document.querySelector('.graph-row.selected .msg-text')?.textContent === 'Polish login'`,
    'bitbucket pull request head selected in the graph',
  );
  await waitFor(
    `${prPanel}?.textContent.includes('Every check passed') && ${prPanel}.querySelector('.md strong')?.textContent === 'login'`,
    'bitbucket pull request view',
  );
  assert(await run(`return !window.hacked && !${prPanel}.querySelector('script, [onerror]')`), 'description sanitized');
  assert(
    await run(
      `return ${prPanel}.textContent.includes('ada wants to merge feature/login into ${main}') && $t('.gh-reviewer', 'bob')?.textContent.includes('approved') && ${prPanel}.textContent.includes('2 commits · 1 file changed · +2')`,
    ),
    'bitbucket summary, reviewers and stats',
  );
  assert(
    await run(
      `return !$t('[data-test=pr-panel] .gh-field-label', 'Labels') && !$t('[data-test=pr-panel] .gh-field-label', 'Assignees')`,
    ),
    'no labels or assignees on Bitbucket pull requests',
  );
  await run(`$click('[data-test=pr-panel] .file-row', 'login.txt')`);
  await waitFor(`$t('.diff-table', 'login')`, 'bitbucket pull request file diff');
  await key('Escape');
  await run(`$type(${prPanel}.querySelector('.gh-add-comment textarea'), 'Ship it')`);
  await run(`$click('[data-test=pr-panel] .gh-add-comment button', 'Add Comment')`);
  await waitFor(`$t('[data-test=pr-panel] .gh-comment', 'Ship it')`, 'bitbucket comment added');
  await run(
    `$all('[data-test=pr-panel] .gh-radio').find((l) => l.textContent.includes('Approve')).querySelector('input').click()`,
  );
  await run(`$click('[data-test=pr-panel] button', 'Submit Review')`);
  await waitFor(`$t('.toast, .sb-note', 'Review submitted')`, 'bitbucket review submitted');
  const options = await run(`return [...${prPanel}.querySelector('.gh-block select').options].map((o) => o.value)`);
  assert(
    JSON.stringify(options) === JSON.stringify(['merge', 'squash', 'ff']),
    'merge methods from the branch: ' + options,
  );
  await run(`$select(${prPanel}.querySelector('.gh-block select'), 'squash')`);
  await run(`$click('[data-test=pr-panel] button', 'Confirm Squash and merge')`);
  await waitFor(`$t('[data-test=pr-panel]', 'Pull request merged')`, 'bitbucket merged');
  await run(`$click('[data-test=pr-panel] button', 'Delete branch')`);
  await waitFor(`$t('.toast, .sb-note', 'Deleted feature/login on Bitbucket')`, 'branch deleted on Bitbucket');
  assert(
    JSON.stringify(w('POST', '/2.0/repositories/ada/demo/pullrequests/1/comments')?.body) ===
      JSON.stringify({ content: { raw: 'Ship it' } }),
    'bitbucket comment posted',
  );
  assert(w('POST', '/2.0/repositories/ada/demo/pullrequests/1/approve'), 'bitbucket approval posted');
  assert(
    JSON.stringify(w('POST', '/2.0/repositories/ada/demo/pullrequests/1/merge')?.body) ===
      JSON.stringify({
        type: 'pullrequest',
        merge_strategy: 'squash',
        message: 'Add login page (#1)',
        close_source_branch: false,
      }),
    'bitbucket merge request: ' + JSON.stringify(w('POST', '/2.0/repositories/ada/demo/pullrequests/1/merge')?.body),
  );
  assert(w('DELETE', '/2.0/repositories/ada/demo/refs/branches/feature/login'), 'bitbucket branch delete request');
  assert(
    writes.every((x) => x.auth === bbAuth),
    'every write sends the API token',
  );
  await run(`$all('[data-test=pr-panel] .gh-head button').find((b) => b.title === 'Close').click()`);

  // A declined pull request can't be reopened on Bitbucket Cloud.
  await run(`$t('.side-item', '#2 Fix crash').click()`);
  await waitFor(`$t('[data-test=pr-panel] button', 'Decline pull request')`, 'decline offered');
  assert(
    bbReads.includes(
      `/2.0/user/workspaces/ada/permissions/repositories?q=${encodeURIComponent('repository.full_name="ada/demo"')}`,
    ),
    'push permission from the workspace permissions',
  );
  await run(`$all('[data-test=pr-panel] .gh-head button').find((b) => b.title === 'Close').click()`);

  // Create Pull Request: reviewers by their workspace uuid, no labels or assignees.
  trackOn('origin');
  await startPullRequest();
  assert(
    await run(`return !$all('[data-test=create-pr] .gh-pick').some((p) => /^(Assignees|Labels)/.test(p.textContent))`),
    'no assignee or label pickers',
  );
  await run(`$all('[data-test=create-pr] .gh-draft input')[0].click()`);
  await run(`$click('[data-test=create-pr] button', 'Create Pull Request')`);
  await waitFor(
    `$t('.toast, .sb-note', 'Pull request opened') && !document.querySelector('[data-test=create-pr]')`,
    'bitbucket pull request created',
  );
  assert(
    JSON.stringify(w('POST', '/2.0/repositories/ada/demo/pullrequests')?.body) ===
      JSON.stringify({
        title: 'Polish login',
        description: '',
        source: { branch: { name: 'feature/login' }, repository: { full_name: 'ada/demo' } },
        destination: { branch: { name: main } },
        reviewers: [{ uuid: '{bob}' }],
        close_source_branch: false,
        draft: true,
      }),
    'bitbucket create request: ' + JSON.stringify(w('POST', '/2.0/repositories/ada/demo/pullrequests')?.body),
  );
  await key('Escape');
  await run(`document.querySelector('[data-test=pr-panel] .gh-head button[title=Close]')?.click()`);
  await run(`$ctx($t('.side-item', '#2 Fix crash'))`);
  assert(
    await run(`return $t('.context-menu .menu-item', 'View pull request #2 on Bitbucket') != null`),
    'menu names Bitbucket',
  );
  await key('Escape');
  gitc(demo, 'remote', 'remove', 'origin');
  await waitFor(`!${section('Pull Requests')}`, 'sections gone without a hosted remote');

  // The API token answers git's HTTPS login for bitbucket.org, with no prompt.
  gitc(demo, 'remote', 'add', 'bb', `http://127.0.0.1:${gitPort}/private.git`);
  const fetched = await run(`return await Promise.race([window.octa.git('fetchRemote', ${JSON.stringify(demo)}, 'bb'),
    new Promise((r) => setTimeout(() => r({ ok: false, prompt: document.querySelector('.modal')?.textContent ?? 'timed out' }), 10000))])`);
  assert(fetched.ok, 'fetch with the bitbucket token ' + JSON.stringify(fetched));
  assert(gitc(demo, 'rev-parse', '--verify', 'bb/main'), 'fetched with the bitbucket token');
  gitc(demo, 'remote', 'remove', 'bb');

  // Init on Bitbucket: a workspace and a project, created there, cloned here
  // and the first commit pushed (the API token answers git's login).
  await openInit('bitbucket');
  await waitFor(
    `document.querySelector('[data-test=init-owner]')?.value === 'ada' && document.querySelector('[data-test=init-project] option[value=PROJ]')`,
    'bitbucket workspaces and projects',
  );
  await run(`
    $select('[data-test=init-project]', 'PROJ');
    $type('[data-test=init-name]', 'made-on-bitbucket');
    $type($t('.modal .field', 'Clone into').querySelector('input'), ${JSON.stringify(fixture)});
  `);
  await waitFor(`!document.querySelector('[data-test=init-create]').disabled`, 'create enabled');
  await shot('43b-init-on-bitbucket');
  await run(`$click('[data-test=init-create]')`);
  await waitFor(
    `$t('.tab.active .tab-name', 'made-on-bitbucket') && $t('.graph-row .msg-text', 'Initial commit')`,
    'bitbucket repository cloned',
    30000,
  );
  await waitFor(`$t('.toast, .sb-note', 'Created ada/made-on-bitbucket on Bitbucket')`, 'created on Bitbucket');
  assert(
    JSON.stringify(w('POST', '/2.0/repositories/ada/made-on-bitbucket')?.body) ===
      JSON.stringify({
        scm: 'git',
        name: 'made-on-bitbucket',
        is_private: true,
        description: '',
        project: { key: 'PROJ' },
      }),
    'bitbucket create request: ' + JSON.stringify(w('POST', '/2.0/repositories/ada/made-on-bitbucket')?.body),
  );
  assert(
    gitc(path.join(fixture, 'ada', 'made-on-bitbucket.git'), 'log', '--all', '--format=%s') === 'Initial commit',
    'first commit pushed to Bitbucket',
  );
  await run(`$all('.tab').find((t) => t.querySelector('.tab-name').textContent === 'demo').click()`);
  await waitFor(`$t('.tab.active .tab-name', 'demo')`, 'back on demo');
  bbServer.close();

  // --- Bitbucket Data Center -------------------------------------------------
  const dcWrites = [];
  let dcApproved = false;
  let dcMerged = false;
  const dcRepo = { slug: 'demo', project: { key: 'ADA' } };
  const dcPr = () => ({
    id: 5,
    version: 3,
    title: 'Add login page',
    state: dcMerged ? 'MERGED' : 'OPEN',
    author: { user: { name: 'bob', displayName: 'Bob' } },
    reviewers: [{ user: { name: 'ada' }, status: dcApproved ? 'APPROVED' : 'UNAPPROVED' }],
    fromRef: { id: 'refs/heads/feature/login', displayId: 'feature/login', latestCommit: loginSha, repository: dcRepo },
    toRef: { id: `refs/heads/${main}`, displayId: main, latestCommit: baseSha, repository: dcRepo },
    links: { self: [{ href: 'http://127.0.0.1:9475/projects/ADA/repos/demo/pull-requests/5' }] },
    createdDate: Date.parse('2026-01-01T00:00:00Z'),
  });
  const page = (values) => ({ values, isLastPage: true });
  const repoApi = '/rest/api/1.0/projects/ADA/repos/demo';
  const dcServer = http.createServer(async (req, res) => {
    const body = await read(req);
    const json = (status, b) => reply(res, status, b);
    if (req.headers.authorization !== 'Bearer dc-test-token')
      return json(401, { errors: [{ message: 'Unauthorized' }] });
    const path = req.url.split('?')[0];
    if (req.method !== 'GET') {
      dcWrites.push({ method: req.method, url: req.url, body });
      if (path === '/rest/api/1.0/projects/ADA/repos')
        return json(201, {
          slug: 'dc-made',
          project: { key: 'ADA' },
          links: {
            self: [{ href: 'http://127.0.0.1:9475/projects/ADA/repos/dc-made/browse' }],
            clone: [{ name: 'http', href: 'http://ada@127.0.0.1:9475/scm/ada/dc-made.git' }],
          },
        });
      if (path === '/rest/ssh/1.0/keys') return json(201, { id: 1 });
      if (path === `${repoApi}/pull-requests/5/participants/ada`) dcApproved = true;
      if (path === `${repoApi}/pull-requests/5/merge`) dcMerged = true;
      if (path === `${repoApi}/pull-requests`)
        return json(201, {
          id: 6,
          links: { self: [{ href: 'http://127.0.0.1:9475/projects/ADA/repos/demo/pull-requests/6' }] },
        });
      return json(req.method === 'DELETE' ? 204 : 200, req.method === 'DELETE' ? undefined : {});
    }
    if (path === '/rest/api/1.0/users/ada') return json(200, { name: 'ada', slug: 'ada', displayName: 'Ada Lovelace' });
    if (path === '/rest/api/1.0/users') return json(200, page([{ name: 'ada' }, { name: 'bob' }]));
    if (req.url === '/rest/api/1.0/repos?permission=REPO_READ&limit=100&start=0')
      return json(
        200,
        page([
          {
            slug: 'demo',
            public: false,
            project: { key: 'ADA' },
            links: {
              clone: [
                { name: 'http', href: 'http://ada@127.0.0.1:9475/scm/ada/demo.git' },
                { name: 'ssh', href: 'ssh://git@127.0.0.1:7999/ada/demo.git' },
              ],
            },
          },
        ]),
      );
    if (req.url === '/rest/api/1.0/projects?permission=REPO_CREATE&limit=100&start=0')
      return json(200, page([{ key: 'ADA', name: 'Ada' }]));
    if (path === `${repoApi}/pull-requests`) return json(200, page(dcMerged ? [] : [dcPr()]));
    if (path === `${repoApi}/pull-requests/5`) return json(200, dcPr());
    if (path === `${repoApi}/pull-requests/5/activities`)
      return json(
        200,
        page([
          {
            id: 1,
            action: 'COMMENTED',
            commentAction: 'ADDED',
            createdDate: Date.parse('2026-01-02T00:00:00Z'),
            user: { name: 'bob' },
            comment: {
              id: 11,
              text: 'Looks good',
              author: { name: 'bob' },
              createdDate: Date.parse('2026-01-02T00:00:00Z'),
              comments: [
                { id: 12, text: 'Thanks', author: { name: 'ada' }, createdDate: Date.parse('2026-01-02T01:00:00Z') },
              ],
            },
          },
        ]),
      );
    if (path === `${repoApi}/pull-requests/5/changes`)
      return json(200, page([{ path: { toString: 'login.txt' }, type: 'ADD' }]));
    if (path === `${repoApi}/pull-requests/5/commits`) return json(200, page([{ id: loginSha }, { id: baseSha }]));
    if (path === `${repoApi}/pull-requests/5/merge`)
      return json(
        200,
        dcApproved
          ? { canMerge: true, vetoes: [] }
          : { canMerge: false, vetoes: [{ summaryMessage: 'Requires 1 approval' }] },
      );
    if (path === `/rest/build-status/1.0/commits/${loginSha}`)
      return json(200, page([{ state: 'INPROGRESS', name: 'ci', url: 'https://ci.example/2' }]));
    if (path === `${repoApi}/settings/pull-requests`)
      return json(200, {
        mergeConfig: {
          strategies: [
            { id: 'no-ff', enabled: true },
            { id: 'squash', enabled: true },
            { id: 'ff-only', enabled: false },
          ],
        },
      });
    if (path === `${repoApi}/default-branch`) return json(200, { displayId: main });
    if (path === repoApi) return json(200, dcRepo);
    json(404, { errors: [{ message: 'Not Found' }] });
  });
  await new Promise((r) => dcServer.listen(9475, '127.0.0.1', r));

  await openIntegration('bitbucket-dc');
  await waitFor(`$t('[data-test=bbdc-status]', 'Not set up')`, 'data center not set up');
  await run(
    `$type('[data-test=bbdc-url]', 'http://127.0.0.1:9475/'); $type('[data-test=bbdc-username]', 'ada'); $type('[data-test=bbdc-token]', 'dc-test-token')`,
  );
  await run(`document.querySelector('[data-test=bbdc-token]').closest('.input-row').querySelector('button').click()`);
  await waitFor(
    `$t('[data-test=bbdc-status]', 'ada (Ada Lovelace)') && $t('[data-test=bbdc-status]', 'On http://127.0.0.1:9475')`,
    'data center connected',
  );
  await run(`$click('.pref-exit')`);

  // Clone dialog, Preferences > SSH and Init (without cloning) on the server.
  const dcSent = (method, path) => dcWrites.find((x) => x.method === method && x.url.split('?')[0] === path);
  await cloneFromHost('bitbucket-dc', 1);
  await run(`$click('[data-test=clone-repos] .hosted-repo', 'ADA/demo')`);
  await run(`$click('.hosted-repos .seg button', 'SSH')`);
  await waitFor(
    `${cloneField('Repository URL')} === 'ssh://git@127.0.0.1:7999/ada/demo.git' && ${cloneField('Folder name')} === 'demo'`,
    'data center repository picked',
  );
  await run(`$click('.modal button', 'Cancel')`);
  await keyAdded('bitbucket-dc', 'Bitbucket Data Center');
  const dcKey = dcSent('POST', '/rest/ssh/1.0/keys')?.body;
  assert(
    dcKey?.text.startsWith('ssh-ed25519 ') && dcKey.label.startsWith('Git Octa ('),
    'data center key request: ' + JSON.stringify(dcKey),
  );
  await openInit('bitbucket-dc');
  await waitFor(
    `document.querySelector('[data-test=init-owner]')?.value === 'ADA' && document.querySelector('[data-test=init-owner] option[value="~ADA"]')`,
    'data center projects and the personal one',
  );
  await run(`
    $t('.modal .check', 'Clone after init').querySelector('input').click();
    $type('[data-test=init-name]', 'dc-made');
  `);
  await waitFor(
    `$t('[data-test=init-create]', 'Create Repository') && !$t('[data-test=init-create]', 'Clone') && !document.querySelector('[data-test=init-create]').disabled`,
    'create without cloning',
  );
  await run(`$click('[data-test=init-create]')`);
  await waitFor(`$t('.toast, .sb-note', 'Created ADA/dc-made on Bitbucket Data Center')`, 'created on Data Center');
  assert(
    JSON.stringify(dcSent('POST', '/rest/api/1.0/projects/ADA/repos')?.body) ===
      JSON.stringify({ name: 'dc-made', scmId: 'git' }),
    'data center create request: ' + JSON.stringify(dcSent('POST', '/rest/api/1.0/projects/ADA/repos')?.body),
  );

  gitc(demo, 'remote', 'add', 'origin', 'http://127.0.0.1:9475/scm/ada/demo.git');
  await waitFor(
    `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '1'`,
    'data center pull requests',
  );
  await run(
    `if (!${section('Pull Requests')}.classList.contains('open')) ${section('Pull Requests')}.querySelector('.side-head').click()`,
  );
  assert(
    JSON.stringify(await groups('Pull Requests')) ===
      JSON.stringify(['My Pull Requests 0', 'Assigned To Me 0', 'Review Requested 1', 'All Pull Requests 1']),
    'data center pull request filters: ' + (await groups('Pull Requests')),
  );
  assert(
    await run(`return !$all('.side-title').some((t) => /Issues$/.test(t.textContent))`),
    'no issues section for Data Center',
  );
  await run(`$t('.side-item', '#5 Add login page').click()`);
  await waitFor(
    `${prPanel}?.textContent.includes('Some checks are still running') && $t('[data-test=pr-panel] .gh-comment', 'Thanks')`,
    'data center pull request view',
  );
  assert(
    await run(
      `return ${prPanel}.textContent.includes('bob wants to merge feature/login into ${main}') && ${prPanel}.textContent.includes('2 commits · 1 file changed') && !${prPanel}.querySelector('.gh-stats .add-text') && $t('[data-test=pr-panel] .warn-text', 'Requires 1 approval') && $t('[data-test=pr-panel] button', 'Confirm Merge commit').disabled`,
    ),
    'data center summary, stats without line counts, merge blocked until approved',
  );
  await shot('44-bitbucket-data-center-pull-request');
  await run(
    `$all('[data-test=pr-panel] .gh-radio').find((l) => l.textContent.includes('Approve')).querySelector('input').click()`,
  );
  await run(`$click('[data-test=pr-panel] button', 'Submit Review')`);
  await waitFor(`$t('.toast, .sb-note', 'Review submitted')`, 'data center review submitted');
  await waitFor(`!$t('[data-test=pr-panel] button', 'Confirm Merge commit').disabled`, 'merge allowed after approval');
  await run(`$click('[data-test=pr-panel] button', 'Confirm Merge commit')`);
  await waitFor(`$t('[data-test=pr-panel]', 'Pull request merged')`, 'data center merged');
  await run(`$click('[data-test=pr-panel] button', 'Delete branch')`);
  const dw = (method, path) => dcWrites.find((x) => x.method === method && x.url.split('?')[0] === path);
  for (let i = 0; i < 50 && !dw('DELETE', '/rest/branch-utils/1.0/projects/ADA/repos/demo/branches'); i++)
    await sleep(100);
  assert(
    JSON.stringify(dw('PUT', `${repoApi}/pull-requests/5/participants/ada`)?.body) ===
      JSON.stringify({ user: { name: 'ada' }, status: 'APPROVED' }),
    'data center approval',
  );
  const merge = dw('POST', `${repoApi}/pull-requests/5/merge`);
  assert(
    merge?.url.endsWith('?version=3') &&
      JSON.stringify(merge.body) ===
        JSON.stringify({
          version: 3,
          message: 'Merged in feature/login (pull request #5)\n\nAdd login page',
          strategyId: 'no-ff',
        }),
    'data center merge request: ' + JSON.stringify(merge),
  );
  assert(
    JSON.stringify(dw('DELETE', '/rest/branch-utils/1.0/projects/ADA/repos/demo/branches')?.body) ===
      JSON.stringify({ name: 'refs/heads/feature/login', dryRun: false }),
    'data center branch delete: ' +
      JSON.stringify(dcWrites) +
      ' ' +
      (await run(`return $all('.toast, .sb-note').map((t) => t.textContent).join(' | ')`)),
  );
  await run(`$all('[data-test=pr-panel] .gh-head button').find((b) => b.title === 'Close').click()`);

  trackOn('origin');
  await startPullRequest();
  await run(`$click('[data-test=create-pr] button', 'Create Pull Request')`);
  // The toasts match the Cloud ones above, so wait for the request itself.
  for (let i = 0; i < 50 && !dw('POST', `${repoApi}/pull-requests`); i++) await sleep(100);
  await waitFor(`!document.querySelector('[data-test=create-pr]')`, 'data center pull request created');
  assert(
    JSON.stringify(dw('POST', `${repoApi}/pull-requests`)?.body) ===
      JSON.stringify({
        title: 'Polish login',
        description: '',
        fromRef: { id: 'refs/heads/feature/login', repository: { slug: 'demo', project: { key: 'ADA' } } },
        toRef: { id: `refs/heads/${main}`, repository: { slug: 'demo', project: { key: 'ADA' } } },
        reviewers: [{ user: { name: 'bob' } }],
      }),
    'data center create request: ' + JSON.stringify(dw('POST', `${repoApi}/pull-requests`)?.body),
  );
  await key('Escape');
  await run(`document.querySelector('[data-test=pr-panel] .gh-head button[title=Close]')?.click()`);

  await openIntegration('bitbucket-dc');
  await waitFor(`document.querySelector('[data-test=bbdc-disconnect]')`, 'data center account shown');
  await run(`$click('[data-test=bbdc-disconnect]')`);
  await waitFor(`$t('[data-test=bbdc-status]', 'Not set up')`, 'data center forgotten');
  await run(`$click('[data-integration=bitbucket]')`);
  await waitFor(`document.querySelector('[data-test=bitbucket-disconnect]')`, 'bitbucket account shown');
  await run(`$click('[data-test=bitbucket-disconnect]')`);
  await waitFor(`$t('[data-test=bitbucket-status]', 'Not connected')`, 'bitbucket disconnected');
  await run(`$click('.pref-exit')`);
  gitc(demo, 'remote', 'remove', 'origin');
  gitc(demo, 'switch', '-q', startBranch);
  dcServer.close();
  ok(
    'Bitbucket Cloud (API token): pull requests with filters and no issues (the tracker is gone), pull request view (abbreviated head resolved, checks, sanitized description, comment, approve, squash merge, delete branch), decline with the push permission from the workspace, Create Pull Request with reviewer uuids, the token answers the HTTPS login, Clone list, SSH key, Init with a project (created, cloned, pushed); Bitbucket Data Center: server setup, Clone list, SSH key, Init in a project, pull request view (replies, build status, merge vetoes), approve, merge with version and strategy, delete branch, Create Pull Request, Disconnect',
  );
}

// GitLab Self-Managed, from a mock server whose address is saved in
// Preferences: merge requests and issues in the sections, the merge request
// view and its merge, Disconnect. Azure DevOps' page asks for its settings.
{
  const assert = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };
  const loginSha = gitc(demo, 'rev-parse', 'feature/login');
  const baseSha = gitc(demo, 'rev-parse', 'feature/login~2');
  const section = (title) =>
    `$all('.side-section').find((s) => s.querySelector('.side-title')?.textContent === '${title}')`;
  const prPanel = `document.querySelector('[data-test=pr-panel]')`;
  const glWrites = [];
  const P = '/gitlab/api/v4/projects/team%2Fdemo';
  const person = (username, id) => ({ id, username, name: username === 'ada' ? 'Ada Lovelace' : 'Bob' });
  let merged = false;
  const mr = () => ({
    iid: 3,
    title: 'Polish login',
    description: 'Makes the login page nicer',
    web_url: 'http://127.0.0.1:9476/gitlab/team/demo/-/merge_requests/3',
    state: merged ? 'merged' : 'opened',
    author: person('bob', 2),
    assignees: [],
    reviewers: [person('ada', 1)],
    labels: ['ui'],
    draft: false,
    source_branch: 'feature/login',
    target_branch: main,
    sha: loginSha,
    source_project_id: 1,
    target_project_id: 1,
    detailed_merge_status: 'mergeable',
    diff_refs: { head_sha: loginSha, base_sha: baseSha },
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
  });
  const glServer = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const json = (status, b) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(b));
    };
    if (req.headers.authorization !== 'Bearer gl-test-token') return json(401, { message: '401 Unauthorized' });
    const path = req.url.split('?')[0];
    if (req.method !== 'GET') glWrites.push({ method: req.method, url: path, body: raw ? JSON.parse(raw) : null });
    if (path === '/gitlab/api/v4/user') return json(200, person('ada', 1));
    if (path === `${P}/merge_requests`) return json(200, merged ? [] : [mr()]);
    if (path === `${P}/issues`)
      return json(200, [
        {
          iid: 9,
          title: 'Login is slow',
          web_url: 'http://127.0.0.1:9476/gitlab/team/demo/-/issues/9',
          author: person('bob', 2),
          assignees: [person('ada', 1)],
          labels: ['perf'],
          user_notes_count: 0,
        },
      ]);
    if (path === `${P}/merge_requests/3`) return json(200, mr());
    if (path === `${P}/merge_requests/3/notes`)
      return json(200, [{ id: 1, body: 'Nice work', author: person('ada', 1), created_at: '2026-01-02T00:00:00Z' }]);
    if (path === `${P}/merge_requests/3/approvals`) return json(200, { approved_by: [] });
    if (path === `${P}/merge_requests/3/diffs`)
      return json(200, [
        { old_path: 'login.txt', new_path: 'login.txt', new_file: true, diff: '@@ -0,0 +1 @@\n+login\n' },
      ]);
    if (path === `${P}/merge_requests/3/commits`) return json(200, [{ id: loginSha }]);
    if (path === `${P}/merge_requests/3/merge`) {
      merged = true;
      return json(200, mr());
    }
    if (path === P)
      return json(200, {
        id: 1,
        default_branch: main,
        merge_method: 'merge',
        squash_option: 'default_off',
        permissions: { project_access: { access_level: 40 } },
      });
    if (path === `${P}/labels`) return json(200, [{ name: 'ui' }]);
    if (path === `${P}/members/all`) return json(200, [person('ada', 1), person('bob', 2)]);
    json(404, { message: '404 Not Found' });
  });
  await new Promise((r) => glServer.listen(9476, '127.0.0.1', r));

  await openIntegration('gitlab-sm');
  await waitFor(`$t('[data-test=gitlab-sm-status]', 'Not set up')`, 'gitlab not set up');
  await run(
    `$type('[data-test=gitlab-sm-url]', 'http://127.0.0.1:9476/gitlab/'); $type('[data-test=gitlab-sm-token]', 'gl-test-token')`,
  );
  await run(
    `document.querySelector('[data-test=gitlab-sm-token]').closest('.input-row').querySelector('button').click()`,
  );
  await waitFor(
    `$t('[data-test=gitlab-sm-status]', '@ada (Ada Lovelace)') && $t('[data-test=gitlab-sm-status]', 'On http://127.0.0.1:9476/gitlab') && $t('[data-test=gitlab-sm-status]', 'Connected')`,
    'gitlab connected',
  );
  await shot('45-gitlab-integrations');
  // Azure DevOps: its page, with the settings it needs and where SSH keys go.
  await run(`$click('[data-integration=azure]')`);
  await waitFor(
    `$t('[data-test=azure-status]', 'Not set up') && document.querySelector('[data-test=azure-org]') && document.querySelector('[data-test=azure-token]')`,
    'azure page',
  );
  await run(`$click('.pref-exit')`);

  gitc(demo, 'remote', 'add', 'origin', 'http://127.0.0.1:9476/gitlab/team/demo.git');
  await waitFor(
    `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '1' && ${section('GitLab Issues')}`,
    'gitlab merge requests and issues',
  );
  await run(
    `if (!${section('Pull Requests')}.classList.contains('open')) ${section('Pull Requests')}.querySelector('.side-head').click()`,
  );
  await run(`$t('.side-item', '#3 Polish login').click()`);
  await waitFor(
    `${prPanel}?.textContent.includes('bob wants to merge feature/login into ${main}') && $t('[data-test=pr-panel] .gh-comment', 'Nice work')`,
    'gitlab merge request view',
  );
  assert(
    await run(
      `return ${prPanel}.textContent.includes('1 commit · 1 file changed') && !$all('[data-test=pr-panel] .gh-radio').some((l) => l.textContent.includes('Request Changes'))`,
    ),
    'gitlab stats, and no Request Changes (its API has none)',
  );
  await shot('46-gitlab-merge-request');
  await run(`$click('[data-test=pr-panel] button', 'Confirm Merge commit')`);
  await waitFor(`$t('[data-test=pr-panel]', 'Pull request merged')`, 'gitlab merged');
  const merge = glWrites.find((x) => x.method === 'PUT' && x.url === `${P}/merge_requests/3/merge`)?.body;
  assert(
    merge?.squash === false &&
      merge.sha === loginSha &&
      merge.merge_commit_message.startsWith(`Merge branch 'feature/login' into '${main}'`),
    'gitlab merge request: ' + JSON.stringify(merge),
  );
  await key('Escape');
  await run(`document.querySelector('[data-test=pr-panel] .gh-head button[title=Close]')?.click()`);

  await openIntegration('gitlab-sm');
  await waitFor(`document.querySelector('[data-test=gitlab-sm-disconnect]')`, 'gitlab account shown');
  await run(`$click('[data-test=gitlab-sm-disconnect]')`);
  await waitFor(`$t('[data-test=gitlab-sm-status]', 'Not set up')`, 'gitlab forgotten');
  await run(`$click('.pref-exit')`);
  gitc(demo, 'remote', 'remove', 'origin');
  glServer.close();
  ok(
    'GitLab Self-Managed: server setup, merge requests and GitLab Issues sections, merge request view (comments, stats, no Request Changes), merge with the head commit and GitLab’s merge message, Disconnect; Azure DevOps page',
  );
}

// GitHub Enterprise Server, from a mock server whose address is saved in
// Preferences: REST under /api/v3, pull requests and issues in the sections,
// the pull request view, Disconnect.
{
  const assert = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };
  const loginSha = gitc(demo, 'rev-parse', 'feature/login');
  const section = (title) =>
    `$all('.side-section').find((s) => s.querySelector('.side-title')?.textContent === '${title}')`;
  const prPanel = `document.querySelector('[data-test=pr-panel]')`;
  const WEB = 'http://127.0.0.1:9477';
  const R = '/api/v3/repos/ada/demo';
  const person = (login) => ({ login, avatar_url: `${WEB}/avatars/u/${login}` });
  const pull = {
    number: 5,
    title: 'Polish login',
    body: 'Makes the login page nicer',
    html_url: `${WEB}/ada/demo/pull/5`,
    state: 'open',
    user: person('bob'),
    assignees: [],
    requested_reviewers: [person('ada')],
    labels: [{ name: 'ui' }],
    draft: false,
    head: { ref: 'feature/login', sha: loginSha, repo: { full_name: 'ada/demo', owner: { login: 'ada' } } },
    base: { ref: main, repo: { full_name: 'ada/demo' } },
    commits: 1,
    additions: 1,
    deletions: 0,
    changed_files: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
  };
  const ghePaths = [];
  const gheServer = http.createServer((req, res) => {
    const json = (status, b) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(b));
    };
    const path = req.url.split('?')[0];
    ghePaths.push(path);
    if (req.headers.authorization !== 'Bearer ghe-test-token') return json(401, { message: 'Bad credentials' });
    if (path === '/api/v3/user') return json(200, { ...person('ada'), name: 'Ada Lovelace' });
    if (path === `${R}/pulls`) return json(200, [pull]);
    if (path === `${R}/issues`)
      return json(200, [
        {
          number: 8,
          title: 'Login is slow',
          html_url: `${WEB}/ada/demo/issues/8`,
          user: person('bob'),
          assignees: [person('ada')],
          labels: [{ name: 'perf' }],
          comments: 0,
        },
        { number: 5, title: 'Polish login', pull_request: {} },
      ]);
    if (path === `${R}/pulls/5`) return json(200, { ...pull, mergeable: true, mergeable_state: 'clean' });
    if (path === `${R}/issues/5/comments`)
      return json(200, [{ id: 1, body: 'Nice work', user: person('ada'), created_at: '2026-01-02T00:00:00Z' }]);
    if (path === `${R}/pulls/5/reviews`) return json(200, []);
    if (path === `${R}/pulls/5/files`)
      return json(200, [{ filename: 'login.txt', status: 'added', additions: 1, deletions: 0 }]);
    if (path === `${R}/commits/${loginSha}/check-runs`) return json(200, { check_runs: [] });
    if (path === `${R}/commits/${loginSha}/status`) return json(200, { statuses: [] });
    if (path === R) return json(200, { default_branch: main, permissions: { push: true }, allow_merge_commit: true });
    if (path === `${R}/labels`) return json(200, [{ name: 'ui' }]);
    if (path === `${R}/assignees`) return json(200, [person('ada'), person('bob')]);
    json(404, { message: 'Not Found' });
  });
  await new Promise((r) => gheServer.listen(9477, '127.0.0.1', r));

  await openIntegration('github-es');
  await waitFor(`$t('[data-test=github-es-status]', 'Not set up')`, 'github enterprise not set up');
  await run(`$type('[data-test=github-es-url]', '${WEB}/'); $type('[data-test=github-es-token]', 'ghe-test-token')`);
  await run(
    `document.querySelector('[data-test=github-es-token]').closest('.input-row').querySelector('button').click()`,
  );
  await waitFor(
    `$t('[data-test=github-es-status]', '@ada (Ada Lovelace)') && $t('[data-test=github-es-status]', 'On ${WEB}') && $t('[data-test=github-es-status]', 'Connected')`,
    'github enterprise connected',
  );
  assert(
    await run(`return !document.querySelector('[data-test=github-es-status] img')`),
    'no avatar from the server (the CSP blocks it)',
  );
  await shot('47-github-enterprise-integrations');
  await run(`$click('.pref-exit')`);

  gitc(demo, 'remote', 'add', 'origin', `${WEB}/ada/demo.git`);
  await waitFor(
    `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '1' && ${section('GitHub Issues')}?.querySelector('.side-head .count')?.textContent === '1'`,
    'github enterprise pull requests and issues',
  );
  await run(
    `if (!${section('Pull Requests')}.classList.contains('open')) ${section('Pull Requests')}.querySelector('.side-head').click()`,
  );
  await run(`$t('.side-item', '#5 Polish login').click()`);
  await waitFor(
    `${prPanel}?.textContent.includes('bob wants to merge feature/login into ${main}') && $t('[data-test=pr-panel] .gh-comment', 'Nice work')`,
    'github enterprise pull request view',
  );
  assert(
    ghePaths.includes(`${R}/pulls/5`) && !ghePaths.some((p) => p.startsWith('/repos/')),
    'REST goes to /api/v3: ' + JSON.stringify(ghePaths),
  );
  await shot('48-github-enterprise-pull-request');
  await key('Escape');
  await run(`document.querySelector('[data-test=pr-panel] .gh-head button[title=Close]')?.click()`);

  await openIntegration('github-es');
  await waitFor(`document.querySelector('[data-test=github-es-disconnect]')`, 'github enterprise account shown');
  await run(`$click('[data-test=github-es-disconnect]')`);
  await waitFor(`$t('[data-test=github-es-status]', 'Not set up')`, 'github enterprise forgotten');
  await run(`$click('.pref-exit')`);
  gitc(demo, 'remote', 'remove', 'origin');
  gheServer.close();
  ok(
    'GitHub Enterprise Server: server setup (no server avatar), pull requests and GitHub Issues sections from /api/v3, pull request view with comments, Disconnect',
  );
}

// Web permissions: the page gets desktop notifications and nothing else.
{
  const states = await run(
    `return Promise.all(['notifications', 'geolocation', 'camera', 'microphone'].map((name) => navigator.permissions.query({ name }).then((s) => s.state)))`,
  );
  if (JSON.stringify(states) !== JSON.stringify(['granted', 'denied', 'denied', 'denied']))
    throw new Error('permission states ' + states);
  const media = await run(
    `return navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'granted'; }, (e) => e.name)`,
  );
  if (media !== 'NotAllowedError') throw new Error('microphone request ' + media);
  ok('web permissions: notifications granted; geolocation, camera and microphone denied');
}

// Keyboard and screen readers: roles, names, a dialog keeps the focus,
// menus and rows work from the keyboard.
{
  const realKey = async (key, code, vk, modifiers = 0) => {
    for (const type of ['rawKeyDown', 'keyUp'])
      await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, modifiers });
  };
  await run(`$click('.graph-row.wip')`).catch(() => {});
  const roles = await run(`return {
    graph: document.querySelector('.graph-scroll').getAttribute('role'),
    selected: document.querySelector('.graph-row.wip').getAttribute('aria-selected'),
    tabs: document.querySelector('.tabs').getAttribute('role') + '/' + document.querySelector('.tab.active').getAttribute('role'),
    fileRow: document.querySelector('.file-row:not(.dir)')?.getAttribute('role') + '/' + document.querySelector('.file-row:not(.dir)')?.tabIndex,
    sideItem: document.querySelector('.side-item')?.getAttribute('role') + '/' + document.querySelector('.side-item')?.tabIndex,
    sideHead: document.querySelector('.side-head').getAttribute('role'),
    summary: document.querySelector('.summary').getAttribute('aria-label'),
    toasts: document.querySelector('.toasts').getAttribute('aria-live'),
  }`);
  const want = {
    graph: 'listbox',
    selected: 'true',
    tabs: 'tablist/tab',
    fileRow: 'listitem/0',
    sideItem: 'listitem/0',
    sideHead: 'button',
    summary: 'Commit summary',
    toasts: 'polite',
  };
  if (JSON.stringify(roles) !== JSON.stringify(want)) throw new Error('roles ' + JSON.stringify(roles));
  // A dialog is named by its heading and Tab stays inside it.
  await key('/', { ctrl: true });
  await waitFor(`document.querySelector('.modal[role=dialog][aria-modal=true]')`, 'shortcuts dialog');
  const named = await run(
    `const m = document.querySelector('.modal'); return document.getElementById(m.getAttribute('aria-labelledby'))?.textContent`,
  );
  if (named !== 'Keyboard shortcuts') throw new Error('dialog name ' + named);
  await run(`document.querySelector('.modal .dialog-actions button').focus()`);
  await realKey('Tab', 'Tab', 9);
  if (!(await run(`return document.querySelector('.modal').contains(document.activeElement)`)))
    throw new Error('Tab left the dialog');
  await key('Escape');
  await waitFor(`!document.querySelector('.modal')`, 'shortcuts dialog closed');
  // A context menu takes the focus; ↓ moves through its items.
  await run(`$ctx($t('.graph-scroll .graph-row', 'Commit number 2'))`);
  await waitFor(`document.activeElement?.getAttribute('role') === 'menuitem'`, 'menu focused');
  const first = await run(`return document.activeElement.textContent`);
  await realKey('ArrowDown', 'ArrowDown', 40);
  const second = await run(`return document.activeElement.textContent`);
  if (
    first === second ||
    !(await run(`return document.querySelector('.context-menu[role=menu]').contains(document.activeElement)`))
  )
    throw new Error(`menu keys: ${first} → ${second}`);
  await key('Escape');
  await waitFor(`!document.querySelector('.context-menu')`, 'menu closed');
  // Enter on a file row opens its diff.
  await run(`document.querySelector('.file-row:not(.dir)').focus()`);
  await realKey('Enter', 'Enter', 13);
  await waitFor(`document.querySelector('.file-row.active')`, 'Enter opened the file');
  await key('Escape');
  ok(
    'accessibility: list, tab and dialog roles with names, Tab kept in dialogs, keyboard context menus, Enter opens a file row',
  );
}

// The smallest window (1000 × 600): the side panels give way so commit
// messages keep room, and the commit button stays above the status bar.
{
  await run(`$click('.graph-row.wip')`).catch(() => {});
  await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 600, deviceScaleFactor: 1, mobile: false });
  await waitFor(
    `document.querySelector('.main.compact') && window.innerWidth === 1000`,
    'left panel folded in a narrow window',
  );
  const fits = await run(`
    const center = document.querySelector('main.center').getBoundingClientRect().width;
    const btn = document.querySelector('.commit-btn').getBoundingClientRect();
    const aside = document.querySelector('aside.right').getBoundingClientRect();
    return { center, btnInside: btn.bottom <= aside.bottom + 0.5 };
  `);
  await shot('70-small-window');
  await send('Emulation.clearDeviceMetricsOverride');
  if (fits.center < 540 || !fits.btnInside) throw new Error('small window ' + JSON.stringify(fits));
  await waitFor(`!document.querySelector('.main.compact')`, 'left panel back at full size');
  ok('in a 1000 × 600 window the left panel folds, the graph keeps 540 px and the commit button stays in view');
}

// Preferences > Privacy: no report while Report errors is off; with it on, a
// fetch that fails on the network offers Report…, whose dialog shows the
// exact data and sends it (to a local stand-in for Sentry, GITOCTA_REPORT_DSN).
{
  const reports = [];
  const sentry = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      reports.push({ url: req.url, auth: req.headers['x-sentry-auth'], body });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise((r) => sentry.listen(9476, '127.0.0.1', r));
  gitc(demo, 'remote', 'add', 'broken', 'http://127.0.0.1:9/secret-project.git');
  const fetchAll = async () => {
    await run(`$all('.toast').forEach((t) => t.click())`);
    await run(`document.querySelector('.tool-caret').click()`);
    await waitFor(`$t('.context-menu button', 'Fetch All')`, 'pull menu');
    await run(`$click('.context-menu button', 'Fetch All')`);
    await waitFor(`$t('.toast.error', "Fetch failed for 'broken'")`, 'fetch failed');
  };
  await fetchAll();
  await sleep(300);
  if (await run(`return !!$t('.toast.error .toast-action', 'Report')`)) throw new Error('Report offered while off');

  await openPrefs('Privacy');
  await waitFor(`document.querySelector('[data-test=report-enabled]:not(:disabled)')`, 'privacy page');
  await run(`document.querySelector('[data-test=report-enabled]').click()`);
  await waitFor(`document.querySelector('[data-test=report-choose]:not(:disabled)')?.checked`, 'reports on');
  await shot('75-privacy-prefs');
  await run(`$click('.pref-exit')`);

  await fetchAll();
  await waitFor(`$t('.toast.error .toast-action', 'Report')`, 'Report… on the error');
  await run(`$click('.toast.error .toast-action', 'Report')`);
  await waitFor(`document.querySelector('.report [data-test=report-field-error]')`, 'report dialog');
  await run(`document.querySelector('[data-test=report-data-toggle]').click()`);
  await waitFor(
    `document.querySelector('[data-test=report-data]')?.textContent.includes('GitNetworkError')`,
    'exact data',
  );
  const shown = await run(`return document.querySelector('.report').textContent`);
  if (/secret-project|ada@example\.com/.test(shown) || !shown.includes('http://127.0.0.1:9/…'))
    throw new Error('report not scrubbed: ' + shown);
  await shot('76-report-dialog');
  await run(`document.querySelector('[data-test=report-send]').click()`);
  await waitFor(`$t('.toast', 'Report sent')`, 'report sent');
  if (reports.length !== 1 || reports[0].url !== '/api/1/envelope/' || !/sentry_key=testkey/.test(reports[0].auth))
    throw new Error('report request ' + JSON.stringify(reports));
  const event = JSON.parse(reports[0].body.split('\n')[2]);
  if (event.exception.values[0].type !== 'GitNetworkError' || /secret-project/.test(reports[0].body))
    throw new Error('report body ' + reports[0].body);
  await run(`$all('.toast').forEach((t) => t.click())`);

  await openPrefs('Privacy');
  await waitFor(`document.querySelector('[data-test=report-enabled]')`, 'privacy page');
  await run(`document.querySelector('[data-test=report-enabled]').click()`);
  await waitFor(`document.querySelector('[data-test=report-choose]:disabled')`, 'reports off');
  await run(`$click('.pref-exit')`);
  gitc(demo, 'remote', 'remove', 'broken');
  sentry.close();
  ok(
    'Privacy: nothing offered while reports are off; a fetch that fails on the network offers Report…, whose dialog shows scrubbed data and sends it',
  );
}

// A coding agent's recovery point: listed in the left panel, files restored one by one, the branch put back, deleted
{
  const { ops } = createRequire(import.meta.url)('../electron/git.js');
  const branchNow = gitc(demo, 'branch', '--show-current');
  const before = gitc(demo, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(demo, 'agent-work.txt'), 'careful work\n');
  await waitFor(`$t('.file-row', 'agent-work.txt')`, 'untracked work shown');
  await ops.recoveryPoint(demo, `reset --hard to ${before.slice(0, 8)}`);
  // The agent throws the file away and commits something else.
  fs.rmSync(path.join(demo, 'agent-work.txt'));
  fs.writeFileSync(path.join(demo, 'later.txt'), 'later\n');
  gitc(demo, 'add', 'later.txt');
  gitc(demo, '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Agent commit');
  const point = `$t('.side-item', 'Before reset --hard to ${before.slice(0, 8)}')`;
  await waitFor(point, 'recovery point in the left panel');
  await run(`${point}.click()`);
  await waitFor(
    `$t('.recovery-panel .commit-subject', 'Before reset --hard') && $t('.recovery-panel .file-row', 'agent-work.txt') && $t('.recovery-panel', '1 file is new since')`,
    'recovery point details',
  );
  if (await run(`return !!$t('.recovery-panel .file-row', 'later.txt')`)) throw new Error('a file new since is listed');
  await shot('77-recovery-point');

  await run(
    `[...$t('.recovery-panel .file-row', 'agent-work.txt').querySelectorAll('button')].find((b) => b.textContent.includes('Restore')).click()`,
  );
  await waitFor(`$t('.modal h3', 'Restore files')`, 'restore confirmation');
  await run(`$click('.modal button', 'Restore')`);
  await waitFor(`$t('.toast, .sb-note', 'Restored 1 file')`, 'file restored');
  if (fs.readFileSync(path.join(demo, 'agent-work.txt'), 'utf8') !== 'careful work\n')
    throw new Error('agent-work.txt not restored');
  if (gitc(demo, 'rev-parse', 'HEAD') === before) throw new Error('restoring files moved the branch');

  if (branchNow) {
    await waitFor(`$t('.recovery-panel button', 'Put ${branchNow} Back')`, 'put back button');
    await run(`$click('.recovery-panel button', 'Put ${branchNow} Back')`);
    await waitFor(`$t('.modal button', 'Put ${branchNow} Back')`, 'put back confirmation');
    await run(`$click('.modal button', 'Put ${branchNow} Back')`);
    await waitFor(`$t('.toast, .sb-note', '${branchNow} is back to before')`, 'branch put back');
    if (gitc(demo, 'rev-parse', 'HEAD') !== before) throw new Error('branch not put back');
    if (fs.existsSync(path.join(demo, 'later.txt'))) throw new Error('the agent commit is still checked out');
    // Putting it back saved a point of its own, which keeps the agent's commit.
    await waitFor(
      `$t('.side-item', 'Before putting ${branchNow} back to before reset --hard')`,
      'point of the put back',
    );
  }

  await run(`${point}.click()`);
  await waitFor(`$t('.recovery-panel button', 'Delete')`, 'point selected again');
  await run(`$click('.recovery-panel button', 'Delete')`);
  await waitFor(`$t('.modal h3', 'Delete recovery point')`, 'delete confirmation');
  await run(`$click('.modal button', 'Delete')`);
  await waitFor(`!${point} && !document.querySelector('.recovery-panel')`, 'point deleted');

  // Clean up: an old point and today's ones; first the old one, then all.
  const tree = gitc(demo, 'write-tree');
  const old = execFileSync('git', ['commit-tree', '-m', 'Recovery point: before something old', tree], {
    cwd: demo,
    env: { ...process.env, GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z' },
    encoding: 'utf8',
  }).trim();
  gitc(demo, 'update-ref', 'refs/git-octa/recovery/2000-01-01', old);
  await ops.recoveryPoint(demo, 'trying something');
  const oldPoint = `$t('.side-item', 'Before something old')`;
  await waitFor(`${oldPoint} && $t('.side-item', 'Before trying something')`, 'old and new points listed');
  const total = gitc(demo, 'for-each-ref', 'refs/git-octa/recovery/').split('\n').length;
  await run(`$t('.side-item', 'Before trying something').click()`);
  await waitFor(`$t('.recovery-panel', 'Kept until you delete it')`, 'kept until deleted');
  await run(`$click('[data-test=recovery-clean-up]')`);
  await waitFor(
    `$t('.modal h3', 'Clean up recovery points') && $t('.modal', 'on disk') && $t('.modal', "can't be undone") && $t('.modal button', 'Delete 1 Older Than 30 Days') && $t('.modal button', 'Delete All ${total}')`,
    'clean up dialog',
  );
  await shot('78-recovery-clean-up');
  await run(`$click('.modal button', 'Delete 1 Older Than 30 Days')`);
  await waitFor(`$t('.toast, .sb-note', 'Deleted 1 recovery point') && !${oldPoint}`, 'old point deleted');
  if (gitc(demo, 'for-each-ref', 'refs/git-octa/recovery/2000-01-01')) throw new Error('the old point is still there');
  await run(`$ctx($t('.side-head', 'Recovery Points'))`);
  await waitFor(`$t('.context-menu button', 'Clean up recovery points')`, 'section menu');
  await run(`$click('.context-menu button', 'Clean up recovery points')`);
  await waitFor(`$t('.modal button', 'Delete All') || $t('.modal button', 'Delete It')`, 'clean up dialog again');
  await run(`($t('.modal button', 'Delete All') || $t('.modal button', 'Delete It')).click()`);
  await waitFor(`!$t('.side-item', 'Before ')`, 'every point deleted');
  if (gitc(demo, 'for-each-ref', 'refs/git-octa/recovery/')) throw new Error('points left after Delete All');

  fs.rmSync(path.join(demo, 'agent-work.txt'), { force: true });
  if (!branchNow) gitc(demo, 'reset', '-q', '--hard', before);
  await waitFor(`!$t('.side-item', 'Before ')`, 'Recovery Points section gone');
  await run(`$all('.toast').forEach((t) => t.click())`);
  ok(
    "Recovery points: a coding agent's point shows in the left panel with what changed since; Restore brings one file back, Put back resets the branch and files (saving a point first), Delete removes it; Clean Up deletes the ones older than 30 days, then all",
  );
}

// --- Reflog ------------------------------------------------------------------
{
  // A commit on a branch that was then deleted: only the reflog still has it.
  const back = gitc(demo, 'symbolic-ref', '--short', 'HEAD');
  gitc(demo, 'stash', 'push', '-q', '--include-untracked', '-m', 'reflog test');
  gitc(demo, 'switch', '-qc', 'throwaway');
  fs.writeFileSync(path.join(demo, 'lost.txt'), 'only in the reflog\n');
  gitc(demo, 'add', 'lost.txt');
  gitc(demo, 'commit', '-qm', 'Lost work');
  const lost = gitc(demo, 'rev-parse', 'HEAD');
  gitc(demo, 'switch', '-q', back);
  gitc(demo, 'branch', '-qD', 'throwaway');
  gitc(demo, 'stash', 'pop', '-q');
  await run(`$click('.side-head', 'Reflog')`);
  await waitFor(`$t('[data-test=reflog-item]', 'Checkout ${back} (from throwaway)')`, 'reflog entries');
  const lostRow = `$all('[data-test=reflog-item]').find((e) => e.textContent.includes('Commit: Lost work'))`;
  await waitFor(`${lostRow}?.querySelector('.reflog-lost')`, 'the lost commit is marked');
  await run(`${lostRow}.click()`);
  await waitFor(
    `$t('.reflog-about', 'Commit: Lost work') && document.querySelector('[data-test=reflog-lost-note]') && $t('.file-row', 'lost.txt')`,
    'the lost commit in the details panel',
  );
  await shot('79-reflog');
  await run(`$click('.stash-actions button', 'Create Branch')`);
  await waitFor(`document.querySelector('.modal input')`, 'branch name');
  await run(`$type('.modal input', 'rescued'); $click('.modal button[type=submit]')`);
  await waitFor(`$t('.toast, .sb-note', 'Created rescued')`, 'branch created');
  if (gitc(demo, 'rev-parse', 'refs/heads/rescued') !== lost) throw new Error('rescued is not at the lost commit');
  await waitFor(`!${lostRow}?.querySelector('.reflog-lost')`, 'no longer marked once on a branch');
  gitc(demo, 'branch', '-qD', 'rescued');
  await run(`$click('.side-head', 'Reflog')`);
  ok(
    'Reflog: lists where HEAD pointed in plain words, marks a commit on no branch, shows it and makes a branch to keep it',
  );
}

// --- Bisect ------------------------------------------------------------------
{
  // The "bug" came in with Polish login: a commit is bad when it has that commit.
  const back = gitc(demo, 'symbolic-ref', '--short', 'HEAD');
  gitc(demo, 'stash', 'push', '-q', '--include-untracked', '-m', 'bisect test');
  const culprit = gitc(demo, 'log', '-1', '--format=%H', '--grep=^Polish login$', 'HEAD');
  const good = gitc(demo, 'log', '-1', '--format=%H', '--grep=^Commit number 1$', 'HEAD');
  if (!culprit || !good) throw new Error('fixture commits missing');
  await waitFor(
    `$all('.graph-row').find((r) => r.textContent.includes('Commit number 1'))`,
    'the good commit in the graph',
  );
  await run(`$ctx($all('.graph-row').find((r) => r.textContent.includes('Commit number 1')))`);
  await run(`$click('.context-menu .menu-item', 'Bisect: find a bug that came in after this commit')`);
  await waitFor(`$t('.modal h3', 'Start bisect')`, 'start bisect dialog');
  await run(`$click('.modal button', 'Start Bisect')`);
  const bar = `document.querySelector('[data-test=bisect-bar]')`;
  await waitFor(
    `${bar} && /Bisecting, about \\d+ steps? left/.test(${bar}.textContent)`,
    'the bisect bar with steps left',
  );
  await shot('81-bisect');
  for (let i = 0; i < 12; i++) {
    const text = await run(`return ${bar}?.textContent ?? ''`);
    if (/First bad commit/.test(text)) break;
    const head = gitc(demo, 'rev-parse', 'HEAD');
    let bad = true;
    try {
      gitc(demo, 'merge-base', '--is-ancestor', culprit, head);
    } catch {
      bad = false;
    }
    await run(`$click('[data-test=bisect-bar] button', '${bad ? 'Bad' : 'Good'}')`);
    await waitFor(`${bar} && ${bar}.textContent !== ${JSON.stringify(text)}`, 'the next step');
  }
  await waitFor(
    `$t('[data-test=bisect-bar]', 'First bad commit: ${culprit.slice(0, 7)}') && $t('[data-test=bisect-bar]', 'Polish login')`,
    'the first bad commit found',
  );
  await shot('81b-bisect-found');
  await run(`$click('[data-test=bisect-bar] button', 'Stop Bisecting')`);
  await waitFor(`!${bar} && $all('.tb-big')[1]?.textContent === '${back}'`, 'back on the branch');
  gitc(demo, 'stash', 'pop', '-q');
  ok(
    'Bisect: start from a good commit, mark the commit Git Octa checks out Good or Bad until it names the first bad one, then stop and go back to the branch',
  );
}

// --- Agent tasks ---------------------------------------------------------------
if (process.platform !== 'win32') {
  // The stand-in Claude Code records each task run in tasks.log (tests/run-ui.mjs).
  const tasksLog = path.join(path.dirname(shotsDir), 'agents', 'tasks.log');
  fs.rmSync(tasksLog, { force: true });
  const task = 'Rename the "login" helper\nand update its callers';
  const wt = path.join(fixture, 'demo-rename-the-login-helper-and');
  await key('P', { ctrl: true, shift: true });
  await palette('new agent task');
  await waitFor(`$t('.modal h3', 'New agent task') && document.querySelector('.modal textarea')`, 'agent task dialog');
  await shot('80-agent-task');
  await run(`$type('.modal textarea', ${JSON.stringify(task)}); $click('.modal button[type=submit]')`);
  await waitFor(`$t('.toast, .sb-note', 'Started Claude Code')`, 'agent started');
  if (gitc(wt, 'symbolic-ref', '--short', 'HEAD') !== 'agent/rename-the-login-helper-and')
    throw new Error('the worktree is not on the task branch');
  await waitFor(
    `$t('.side-head', 'Worktrees') && $t('.side-item', 'demo-rename-the-login-helper-and')?.querySelector('.agent-chip')`,
    'the worktree shows the agent',
  );
  const runs = fs.existsSync(tasksLog)
    ? fs
        .readFileSync(tasksLog, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l))
    : [];
  if (runs.length !== 1 || fs.realpathSync(runs[0].cwd) !== fs.realpathSync(wt) || runs[0].args.join(' ') !== task)
    throw new Error('the agent ran as ' + JSON.stringify(runs));
  await run(`$all('.toast').forEach((t) => t.click())`);
  await run(`$ctx($t('.side-item', 'demo-rename-the-login-helper-and'))`);
  await run(`$click('.context-menu .menu-item', 'Remove worktree and its branch')`);
  await run(`$click('.modal button', 'Remove')`);
  await waitFor(`!$t('.side-item', 'demo-rename-the-login-helper-and')`, 'worktree removed');
  ok(
    'New Agent Task: a branch and worktree for the task, the agent run there with the task word for word, its name on the worktree',
  );
}

const real = errors.filter((e) => !/Electron Security Warning|DevTools/.test(e));
if (real.length) {
  console.log('renderer errors:\n' + real.join('\n'));
  process.exit(1);
}
ok('no renderer errors or warnings');
console.log(`\nall ${step} UI checks passed`);
ws.close();
