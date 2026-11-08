// Repository preferences and encodings.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, until, waitFor, key, shot, openPrefs } = h;
const refresh = () => h.refresh();
let fixture, demo, main;
test.beforeAll(() => ({ fixture, demo, main } = h));

// Gitflow set up in the repository, as Initialize Gitflow leaves it.
// Two folders with a file each, for sparse checkout.
test.beforeAll(async () => {
  gitc(demo, 'branch', 'develop');
  gitc(demo, 'config', 'gitflow.branch.master', main);
  gitc(demo, 'config', 'gitflow.branch.develop', 'develop');
  for (const k of ['feature', 'release', 'hotfix', 'support']) gitc(demo, 'config', `gitflow.prefix.${k}`, `${k}/`);
  gitc(demo, 'config', 'gitflow.prefix.versiontag', '');
  await refresh();

  for (const f of ['sub/x.txt', 'other/y.txt']) {
    fs.mkdirSync(path.join(demo, path.dirname(f)), { recursive: true });
    fs.writeFileSync(path.join(demo, f), `${f}\n`);
  }
  gitc(demo, 'add', 'sub', 'other');
  gitc(demo, 'commit', '-qm', 'Add folders');
  await refresh();
});

test('Repository preferences: Squash merge stages the branch without a merge commit, comments are removed from the message, and hooks run from the chosen Git Hooks folder (listed, .sample ignored)', async () => {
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
    await waitFor(
      `$all('.graph-scroll .msg-text')[0]?.textContent.startsWith('Squash merge squashme')`,
      'squash commit',
    );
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
  }
});

test('Repository preferences: Gitflow prefixes edited in place, LFS patterns tracked / untracked, sparse checkout enabled and disabled from its page', async () => {
  // Repository preferences: Gitflow, LFS and Sparse Checkout as forms
  {
    await openPrefs('Gitflow');
    await waitFor(
      `document.querySelector('[data-test=gitflow-hotfix]')?.value === 'hotfix/' && $t('[data-test=gitflow-save]', 'Save Gitflow Settings')`,
      'gitflow form',
    );
    await run(
      `$type('[data-test=gitflow-hotfix]', 'fix/'); document.querySelector('[data-test=gitflow-save]').click()`,
    );
    await waitFor(`$t('.toast, .sb-note', 'Gitflow config updated')`, 'gitflow updated');
    if (gitc(demo, 'config', 'gitflow.prefix.hotfix') !== 'fix/') throw new Error('hotfix prefix not saved');
    await run(
      `$type('[data-test=gitflow-hotfix]', 'hotfix/'); document.querySelector('[data-test=gitflow-save]').click()`,
    );
    // The same success again only replaces the status bar note, so check git.
    await until(() => !(gitc(demo, 'config', 'gitflow.prefix.hotfix') !== 'hotfix/'), 'hotfix prefix saved', 15000);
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
    await run(
      `const b = $all('.modal button').find((x) => /Untrack|Remove|Stop/.test(x.textContent)); if (b) b.click()`,
    );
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
  }
});

test('Encoding: a Windows 1252 file reads correctly after picking its encoding in the diff header; saved for the repository and shown in Preferences > Encoding', async () => {
  // Encoding: the diff header picker and Preferences > Encoding
  {
    fs.writeFileSync(path.join(demo, 'latin.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
    gitc(demo, 'add', 'latin.txt');
    gitc(demo, 'commit', '-q', '--no-verify', '-m', 'latin-1 file');
    fs.writeFileSync(path.join(demo, 'latin.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x21, 0x0a]));
    await run(`$click('.graph-row.wip')`).catch(() => {});
    await waitFor(`$t('.file-row', 'latin.txt')`, 'latin.txt changed');
    await h.clickUntil(
      `$click('.file-row', 'latin.txt')`,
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
  }
});
