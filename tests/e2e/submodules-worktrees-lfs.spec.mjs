// Submodules, worktree menus and LFS.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, shot } = h;
const { menuItem, clickMenu, closeMenu, prompt, refreshNow } = h;
const refresh = () => h.refresh();
let fixture, demo, shotsDir;
test.beforeAll(() => ({ fixture, demo, shotsDir } = h));

// A repository to add as a submodule, and git allowed to clone it from a local path.
// A second remote, "mirror", as the left panel tests leave it.
test.beforeAll(async () => {
  const fresh = path.join(fixture, 'fresh');
  execFileSync('git', ['init', '-q', '-b', 'trunk', fresh]);
  fs.writeFileSync(path.join(fresh, 'README.md'), '# fresh\n');
  gitc(fresh, 'add', '-A');
  gitc(fresh, 'commit', '-qm', 'Initial commit');
  gitc(fixture, 'config', '--file', path.join(path.dirname(shotsDir), 'gitconfig'), 'protocol.file.allow', 'always');

  gitc(demo, 'remote', 'add', 'mirror', path.join(fixture, 'private.git'));
  gitc(demo, 'fetch', '-q', 'mirror');
  await refresh();
});

test('submodule panel: status line, commit the new submodule, discard its changes, edit its URL, delete and commit', async () => {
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
});

test('worktree menu: lock with a reason / unlock, open in a new tab, branch row worktree mark and menu, prune a missing one, remove and delete the branch locally and on the remote', async () => {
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
    await waitFor(
      `$t('.toast, .sb-note', 'Unlocked ${wt}') && !${item(wt)}.textContent.includes('locked')`,
      'unlocked',
    );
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
});

test('LFS: track a folder from the file menu, add a pattern from the section, LFS commands and View .gitattributes in its menu', async () => {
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
});
