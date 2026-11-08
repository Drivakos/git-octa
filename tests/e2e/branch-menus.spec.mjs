// The commit menu, interactive rebase, the inline branch field, the branch label menu, dragging branches onto each other, hiding branches, worktrees.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, shot } = h;
const refresh = () => h.refresh();
let fixture, demo, main;
test.beforeAll(() => ({ fixture, demo, main } = h));
let menuItems, expected, otherItems, rebaseRows, rebaseLog, labelMenu, wtPath;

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

test('commit menu in the expected order, with Reset ▸ Soft / Mixed / Hard submenu; no cherry-pick or rebase for commits the branch has', async () => {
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
  menuItems = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
  // Past the first merge below HEAD there is no interactive rebase.
  expected = [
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
  otherItems = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
  if (!otherItems.includes('Cherry pick commit') || !otherItems.includes(`Rebase ${main} onto this commit`))
    throw new Error('menu off the branch: ' + JSON.stringify(otherItems));
  await key('Escape');
});

test('interactive rebase panel lists the commits after the chosen one and refuses squashing the oldest', async () => {
  // interactive rebase panel: commits newest first, squashing the oldest is refused
  await run(
    `$ctx($all('.graph-scroll .graph-row').find((r) => r.textContent.includes("Merge branch 'feature/login'")))`,
  );
  await run(`$click('.context-menu .menu-item', 'Interactive rebase: the commit after this one')`);
  await waitFor(`$all('.rebase-row').length >= 1 && $t('.rebase-editor h3', 'Interactive Rebase')`, 'rebase editor');
  rebaseRows = await run(`return $all('.rebase-row .rebase-subject').map((e) => e.textContent)`);
  rebaseLog = gitc(demo, 'log', '--format=%s', 'HEAD^..HEAD').split('\n');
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
});

test('toolbar Branch opens an inline name field in the graph; Enter creates + checks out; Ctrl+Z removes it', async () => {
  await run(`$tool('Branch').querySelector('.tool-btn').click()`);
  await waitFor(`document.querySelector('.graph-row.wip .ref-input')`, 'inline branch input on WIP row');
  await run(
    `const i = document.querySelector('.ref-input'); $type(i, 'feature/inline'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`,
  );
  await waitFor(`$all('.tb-big')[1]?.textContent === 'feature/inline'`, 'inline branch checked out');
  await shot('07c-inline-branch');
  await h.undo('create branch feature/inline', { key: true });
  await waitFor(
    `$all('.tb-big')[1]?.textContent === '${main}' && !$t('.ref-label', 'feature/inline')`,
    'undo inline branch',
  );
  if (gitc(demo, 'branch', '--list', 'feature/inline')) throw new Error('undo did not delete branch');
});

test('branch label menu (Rebase / Fast-forward / Merge / Checkout / Rename / Delete); inline rename', async () => {
  await run(`$ctx($t('.ref-label', 'experiment'))`);
  labelMenu = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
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
});

test('drag a branch label (graph or left panel) onto another: merge / rebase / interactive rebase / reset / fast-forward menu; fast-forward moves a branch that is not checked out; merging into one merges there (merge commit) and comes back; with commits selected, "Rebase onto X" moves just those', async () => {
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
    if (gitc(demo, 'rev-parse', 'dnd-ff') !== gitc(demo, 'rev-parse', main))
      throw new Error('dnd-ff not fast-forwarded');
    if (gitc(demo, 'branch', '--show-current') !== main) throw new Error('fast-forward changed the checked-out branch');
    // a ref can't be dropped on one at the same commit
    await waitFor(
      `!${label('dnd-ff')} || ${label('dnd-ff')}.closest('.graph-row') === ${label(main)}?.closest('.graph-row')`,
      'dnd-ff moved up in the graph',
    );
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
    if (
      gitc(demo, 'status', '--porcelain') !== dirty ||
      gitc(demo, 'stash', 'list').includes('Auto stash before merge')
    )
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
  }
});

test('hide a branch from the graph from the left panel; Show all brings it back', async () => {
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
});

test('create a worktree from a branch, see it under Worktrees, remove it', async () => {
  // worktree from the branch menu, listed in the left panel, removed again
  await run(`$ctx($all('.side-item').find((e) => e.title === 'feature/login'))`);
  await run(`$click('.context-menu .menu-item', 'Create worktree from feature/login')`);
  await waitFor(`$t('.modal h3', 'Create worktree from feature/login')`, 'worktree dialog');
  wtPath = path.join(fixture, 'demo-feature-login');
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
});
