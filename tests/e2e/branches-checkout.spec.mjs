// Checking out with local changes, rewording, label hover and double-click checkout.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, shot } = h;
const refresh = () => h.refresh();
let demo, main;
test.beforeAll(() => ({ demo, main } = h));

// Starts where staging and committing leave the demo: the edit to line 3 committed, the one to line 27 not.
test.beforeAll(async () => {
  const appFile = path.join(demo, 'app.txt');
  const edited = fs.readFileSync(appFile, 'utf8');
  fs.writeFileSync(appFile, edited.replace('line 27 EDITED', 'line 27'));
  gitc(demo, 'commit', '-qm', 'Edit line 3 from Git Octa', '--', 'app.txt');
  fs.writeFileSync(appFile, edited);
  await refresh();
  await waitFor(
    `$all('.graph-scroll .msg-text')[0]?.textContent === 'Edit line 3 from Git Octa'`,
    'commit in the graph',
  );
});

test('branch picker checkout with Stash & Checkout keeps local changes; Ctrl+Z undoes it', async () => {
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
  await h.undo('checkout feature/login', { key: true });
  await waitFor(`$t('.modal h3', 'Local changes')`, 'stash prompt on undo');
  await run(`$click('.modal button', 'Stash & Checkout')`);
  await waitFor(`$all('.tb-big')[1]?.textContent === '${main}'`, 'undo checkout');
  if (!fs.readFileSync(path.join(demo, 'app.txt'), 'utf8').includes('line 27 EDITED'))
    throw new Error('local change lost on undo');
});

test('click HEAD message to reword it; graph shows summary + description; working copy untouched; commits behind a merge are not editable', async () => {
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
});

test('hovering labels lists them all; double-click checks out instantly, carrying local changes over', async () => {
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
    await h.clickUntil(
      `$t('.graph-row .ref-label', '${main}').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`,
      `$all('.tb-big')[1]?.textContent === '${main}'`,
      'back on main',
    );
    gitc(demo, 'branch', '-D', 'hover-a', long);
  }
});
