// Whole-message search, the left panel, interactive rebase by keyboard, syntax highlighting, Revert Hunk, the tree view, detached HEAD, graph columns, label hovering and Auto-Focus Branches.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, until, never, waitFor, key, shot } = h;
const { menuItem, clickMenu, closeMenu, prompt, refreshNow, rowOf } = h;
let fixture, demo, shotsDir;
test.beforeAll(() => ({ fixture, demo, shotsDir } = h));
let sideItem, js, headRow, columnsMenu, graphW, wide, plain, autoFocusList, labelsPicked, autoFocusOn, eyeOf;

test('commit search looks through whole messages (bodies too) across the history; a single match is selected at once', async () => {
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
});

test('left panel: pick several branches (hide / show / delete N), branch folder menu, Pin to Left and jump to it, remote with a separate push URL, + for worktrees and submodules', async () => {
  // --- left panel: branches, pin, remotes, submodules, worktrees -------------------
  sideItem = (name) =>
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
  await waitFor(`$all('.side-item.group').some((e) => e.textContent.includes('mirror'))`, 'mirror listed');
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
});

test('interactive rebase: arrow keys pick the row, D drops it', async () => {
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
});

test('syntax highlighting in a commit diff, toggled from the command palette', async () => {
  // --- tenth round (T45–T48): syntax highlighting, Revert Hunk, Expand / Collapse All, detached HEAD ---
  js = (a, b) =>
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
  await h.clickUntil(
    `$click('.file-row', 'hello.js')`,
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
});

test('Revert Hunk on a commit diff undoes just that hunk in the working copy', async () => {
  await run(`$all('[data-test=revert-hunk]')[1].click()`);
  await waitFor(`$t('.toast, .sb-note', 'Hunk reverted in the working copy')`, 'hunk reverted');
  if (fs.readFileSync(path.join(demo, 'web', 'hello.js'), 'utf8') !== js('A', 'b'))
    throw new Error('only the second hunk should be reverted');
  gitc(demo, 'checkout', '--', 'web/hello.js');
});

test('tree view: Collapse All / Expand All', async () => {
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
});

test('detached HEAD: warning in the commit panel, Push and Pull disabled with tooltips (pull menu kept); the toolbar Pull button pulls', async () => {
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
  // The app has read the new upstream (the branch row names it) before Pull.
  await waitFor(`$all('.side-item').some((e) => e.title === 'irb → mirror/irb')`, 'irb tracks mirror/irb');
  await run(`$tool('Pull').querySelector('.tool-btn').click()`);
  await waitFor(`$t('.toast, .sb-note', 'Pull complete')`, 'toolbar Pull pulls');
});

test("graph columns: Changes column with the commit's numbers, Slim Graph Column, reset to compact and default layouts", async () => {
  // --- T49: Changes column, compact layout, row highlight and faded labels ---
  headRow = `$all('.graph-row').find((r) => r.querySelector('.c-refs .ref-label.current'))`;
  columnsMenu = async (item) => {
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
    const want = [
      `${lines.length} files changed`,
      sum(0) && `${sum(0)} lines added`,
      sum(1) && `${sum(1)} lines deleted`,
    ]
      .filter(Boolean)
      .join(', ');
    const got = await run(`return ${headRow}.querySelector('.c-changes').title`);
    if (got !== want) throw new Error(`changes tooltip: ${got} (expected ${want})`);
  }
  await shot('b07-changes-column');
  graphW = () => run(`return document.querySelector('.graph-header .c-graph').getBoundingClientRect().width`);
  wide = await graphW();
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
});

test("hovering a branch label dims other branches' rows; a selected commit shows its branch as a faded label; both can be turned off", async () => {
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
  plain = `$all('.graph-row').find((r) => r.querySelector('.faded-refs') && !r.matches(':hover, .show-faded'))`;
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
  await never(`document.querySelector('.graph-row.ref-dim')`, 'rows dimmed while row highlight is off', 300);
  await run(
    `${headRow}.querySelector('.c-refs .ref-label.current').dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))`,
  );
});

test('Auto-Focus Branches: the graph shows the branch, its upstream and base, follows HEAD, stops on a manual change; toggled from the column menu, Preferences and Turn Off', async () => {
  // --- T50: Auto-Focus Branches ---
  autoFocusList = () => run(`return (await window.octa.git('autoFocusBranches', ${JSON.stringify(demo)}, null)).data`);
  // Every branch label in the graph is one Auto-Focus Branches picked.
  labelsPicked = async () => {
    const want = (await autoFocusList()).map((r) => r.replace(/^refs\/(heads|remotes)\//, ''));
    const names = await run(
      `return $all('.graph-row .c-refs > .ref-label:not(.tag) .ref-name').map((e) => e.textContent)`,
    );
    return (
      names.length > 0 &&
      names.every((n) => want.includes(n)) &&
      want.every((n) => n.includes('/') || names.includes(n))
    );
  };
  autoFocusOn = `$t('.viewing', 'Auto-Focus')`;
  await columnsMenu('Auto-Focus Branches');
  await waitFor(autoFocusOn, 'Auto-Focus Branches on');
  await until(async () => await labelsPicked(), 'graph labels are the picked branches', 10000);
  if (!(await labelsPicked())) throw new Error('graph labels should be the picked branches');
  await shot('b11-auto-focus-branches');
  gitc(demo, 'checkout', '-q', 'main');
  await refreshNow();
  await waitFor(
    `${autoFocusOn} && $t('.graph-row .c-refs .ref-label.current', 'main')`,
    'Auto-Focus Branches follow HEAD',
  );
  await until(async () => await labelsPicked(), 'graph labels are the picked branches', 10000);
  if (!(await labelsPicked())) throw new Error('picked branches after switching');
  eyeOf = (name) =>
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
});
