// Git errors in plain words, each with the button that fixes it: trust a
// folder owned by someone else, the SSH settings for a refused key, pull with
// a merge when fast-forward isn't possible, and stash files in the way. A fix
// that fails says why.
import fs from 'node:fs';
import { test } from '@playwright/test';
import { useApp } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor } = h;
const x = actionHelpers(h);
const { check, toast } = x;
// Fetch fails with `message`; the toast's button `fix` is clicked.
const fails = async (message, fix) => {
  await run(`$all('.toast').forEach((t) => t.click())`);
  await h.failGit('fetch', message);
  await h.clickUntil(`document.querySelector('.tool-caret').click()`, h.menuItem('Fetch All'), 'Fetch All');
  await h.clickMenu('Fetch All');
  const button = `$all('.toast button').find((b) => b.textContent.trim() === ${JSON.stringify(fix)})`;
  await waitFor(button, `${fix} offered`);
  await run(`${button}.click()`);
};

test('a folder owned by another user: trusted from the toast, or why it could not be', async () => {
  await fails(`fatal: detected dubious ownership in repository at '${h.demo}'`, 'Trust this folder');
  await toast(`Git now trusts ${h.demo}.`, 'trusted');
  check(fs.readFileSync(h.env.GIT_CONFIG_GLOBAL, 'utf8').includes(h.demo), 'safe.directory written');
  await h.failMain('./git', 'trustFolder', 'could not lock config file');
  await fails(`fatal: detected dubious ownership in repository at '${h.demo}'`, 'Trust this folder');
  await toast('could not lock config file', 'trust failed');
});

test('a refused SSH key opens the SSH settings; a branch that diverged pulls with a merge', async () => {
  await fails('git@example.com: Permission denied (publickey).', 'SSH settings');
  await waitFor(`$t('.prefs-main', 'SSH')`, 'SSH settings open');
  await h.key('Escape');
  await run(`document.querySelector('.prefs-close, [aria-label="Close preferences"]')?.click()`);
  await fails('fatal: Not possible to fast-forward, aborting.', 'Pull with merge');
  // With no remote to pull from here, the pull itself says so.
  await waitFor(
    `document.querySelector('.modal') || $all('.toast').some((t) => !t.textContent.includes('fast-forward'))`,
    'pull with merge ran',
  );
  await run(`$all('.modal button').find((b) => /Cancel/.test(b.textContent))?.click()`);
});

test('untracked files in the way: Stash changes', async () => {
  await fails('error: The following untracked working tree files would be overwritten by merge:', 'Stash changes');
  await toast('Stashed', 'stashed');
  check(h.gitc(h.demo, 'stash', 'list') !== '', 'a stash made');
});
