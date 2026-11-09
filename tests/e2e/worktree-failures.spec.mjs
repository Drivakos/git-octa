// What the interface does when an action can't go ahead: no coding agent
// installed, or two to choose from; a repository without commits; a worktree
// that can't be removed as it is; a branch git won't delete; a checkout the
// local changes or another worktree are in the way of; and git asking who
// the user is.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor, palette, key, clickMenu } = h;
const x = actionHelpers(h);
const { check, toast } = x;
const worktree = (p) => `$all('.side-item').find((e) => e.title === ${JSON.stringify(p)})`;
const confirm = async (title, button) => {
  await waitFor(`$t('.modal h3', ${JSON.stringify(title)})`, `${title} dialog`);
  await run(`$click('.modal button', ${JSON.stringify(button)})`);
};
const setEnv = (name, value) => h.mainEval(`process.env.${name} = ${JSON.stringify(value)}`);
const command = async (name) => {
  await key('P', { ctrl: true, shift: true });
  await palette(name);
};
let codexLog;

test.beforeAll(async () => {
  // A stand-in Codex beside the stand-in Claude Code: each run is logged.
  codexLog = path.join(h.agents, 'codex.log');
  const codex = path.join(h.agents, 'codex');
  fs.writeFileSync(codex, `#!/bin/sh\n[ "$1" = mcp ] && exit 1\nprintf '%s|%s\\n' "$(pwd)" "$*" >> '${codexLog}'\n`, {
    mode: 0o755,
  });
  await setEnv('GITOCTA_CODEX_BIN', codex);
});

test('coding agents: none installed, or a choice of two, for a new task and in an existing worktree', async () => {
  await setEnv('GITOCTA_CLAUDE_BIN', 'none');
  await setEnv('GITOCTA_CODEX_BIN', 'none');
  await command('new agent task');
  await toast('Install Claude Code or Codex first', 'no agent installed');
  await setEnv('GITOCTA_CLAUDE_BIN', h.env.GITOCTA_CLAUDE_BIN);
  await setEnv('GITOCTA_CODEX_BIN', path.join(h.agents, 'codex'));
  await run(`$all('.toast').forEach((t) => t.click())`);

  await command('new agent task');
  await waitFor(`$t('.modal .field', 'Agent')?.querySelector('select')`, 'a choice of agents');
  await run(`$select($t('.modal .field', 'Agent').querySelector('select'), 'codex')`);
  await run(`$type('.modal textarea', 'Tidy the readme'); $click('.modal button[type=submit]')`);
  await toast('Started Codex', 'codex started');
  await h.until(
    () => fs.existsSync(codexLog) && fs.readFileSync(codexLog, 'utf8').includes('Tidy the readme'),
    'codex ran',
  );

  const wt = path.join(h.fixture, 'wt-agent');
  gitc(h.demo, 'worktree', 'add', '-q', '-b', 'wt-agent', wt);
  await h.refreshNow();
  await waitFor(worktree(wt), 'worktree listed');
  await run(`$ctx(${worktree(wt)})`);
  await clickMenu('Start a coding agent here…');
  await waitFor(`$t('.modal h3', 'Start a coding agent in wt-agent')`, 'agent dialog for the worktree');
  await run(`$select($t('.modal .field', 'Agent').querySelector('select'), 'codex')`);
  await run(`$type('.modal textarea', 'Add tests'); $click('.modal button[type=submit]')`);
  await h.until(
    () =>
      fs
        .readFileSync(codexLog, 'utf8')
        .split('\n')
        .some((l) => l.startsWith(fs.realpathSync(wt)) && l.endsWith('|Add tests')),
    'codex ran in the worktree',
  );
});

test('removing worktrees: changes, a lock, a branch that is not merged, and other refusals', async () => {
  // Changes in the worktree and a commit only its branch has.
  const dirty = path.join(h.fixture, 'wt-dirty');
  gitc(h.demo, 'worktree', 'add', '-q', '-b', 'wt-dirty', dirty);
  fs.writeFileSync(path.join(dirty, 'only-here.txt'), 'x\n');
  gitc(dirty, 'add', 'only-here.txt');
  gitc(dirty, 'commit', '-qm', 'Only on wt-dirty');
  fs.writeFileSync(path.join(dirty, 'app.txt'), 'changed\n');
  const locked = path.join(h.fixture, 'wt-locked');
  gitc(h.demo, 'worktree', 'add', '-q', '-b', 'wt-locked', locked);
  gitc(h.demo, 'worktree', 'lock', '--reason', 'on a USB drive', locked);
  const plain = path.join(h.fixture, 'wt-plain');
  gitc(h.demo, 'worktree', 'add', '-q', '-b', 'wt-plain', plain);
  await h.refreshNow();
  await waitFor(`${worktree(dirty)} && ${worktree(locked)} && ${worktree(plain)}`, 'worktrees listed');
  const remove = async (p, item) => {
    await x.menu(worktree(p), item);
    await confirm('Remove worktree', 'Remove');
  };

  // Changes: force it; then the branch isn't merged: kept once, then forced.
  await remove(dirty, 'Remove worktree and its branch');
  await confirm('Worktree has changes', 'Force Remove');
  await confirm('Branch not merged', 'Cancel');
  await h.until(() => !fs.existsSync(dirty), 'worktree removed');
  check(gitc(h.demo, 'branch', '--list', 'wt-dirty') !== '', 'the branch is kept');

  // Locked, with its reason: not removed.
  await remove(locked, 'Remove worktree');
  await waitFor(`$t('.modal p', 'is locked (on a USB drive)')`, 'the lock reason');
  await confirm('Worktree is locked', 'Cancel');
  check(fs.existsSync(locked), 'locked worktree kept');

  // git refuses for another reason: said as it is.
  await h.failGit('removeWorktree', 'fatal: the disk is read-only');
  await remove(plain, 'Remove worktree');
  await toast('fatal: the disk is read-only', 'other refusal shown');
  check(fs.existsSync(plain), 'worktree kept');

  // Removed, then the branch delete refused for another reason, then a branch not merged forced.
  await h.failGit('deleteBranch', 'error: the branch is protected');
  await remove(plain, 'Remove worktree and its branch');
  await toast('error: the branch is protected', 'branch refusal shown');
  check(!fs.existsSync(plain) && gitc(h.demo, 'branch', '--list', 'wt-plain') !== '', 'worktree gone, branch kept');

  gitc(h.demo, 'worktree', 'unlock', locked);
  gitc(locked, 'commit', '-q', '--allow-empty', '-m', 'Only on wt-locked');
  await h.refreshNow();
  await remove(locked, 'Remove worktree and its branch');
  await confirm('Branch not merged', 'Force delete');
  await toast('Deleted wt-locked', 'branch force-deleted');
  check(gitc(h.demo, 'branch', '--list', 'wt-locked') === '', 'branch deleted');
});

test('checkout: a branch in another worktree, local changes in the way twice, and changes that clash afterwards', async () => {
  const wt = path.join(h.fixture, 'wt-agent');
  const dbl = (name) =>
    run(`${x.item(name)}.querySelector('.item-name').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await waitFor(x.item('experiment'), 'experiment listed');

  await h.failGit('checkout', `fatal: 'experiment' is already used by worktree at '${wt}'`);
  await dbl('experiment');
  await confirm('Branch is in another worktree', 'Open Worktree');
  await waitFor(`$t('.tab.active .tab-name', 'wt-agent')`, 'the worktree opened');
  await run(`$click('.tab .tab-name', 'demo')`);
  await waitFor(`$t('.tab.active .tab-name', 'demo')`, 'back on demo');

  const overwritten = 'error: Your local changes to the following files would be overwritten by checkout:\n\tapp.txt';
  const before = fs.readFileSync(path.join(h.demo, 'app.txt'), 'utf8');
  // Still in the way after stashing: the changes come back.
  await h.failGit('checkout', overwritten, 2);
  await dbl('experiment');
  await toast('would be overwritten by checkout', 'second refusal shown');
  check(fs.readFileSync(path.join(h.demo, 'app.txt'), 'utf8') === before, 'changes put back');
  check(gitc(h.demo, 'stash', 'list') === '', 'nothing left in the stash');

  // Checked out, but putting the changes back clashes.
  await h.failGit('checkout', overwritten);
  await h.failGit('stashPopSha', 'CONFLICT (content): Merge conflict in app.txt');
  await dbl('experiment');
  await toast('Checked out experiment, but reapplying your changes caused conflicts', 'clash shown');
  check(gitc(h.demo, 'branch', '--show-current') === 'experiment', 'on experiment');
  gitc(h.demo, 'switch', '-q', h.main);
  gitc(h.demo, 'stash', 'pop', '-q');
  await h.refreshNow();
});

test('git asks who the user is: saved to the profile and the action runs again, or nothing happens', async () => {
  const unknown = "Git doesn't know your name and email yet. Set them in Preferences.";
  await h.failGit('createTag', unknown);
  await x.menu(`$t('.side-head', 'Tags')`, 'Create tag at HEAD');
  await h.prompt(['who-1']);
  await waitFor(`$t('.modal h3', 'Who is making this commit?')`, 'identity asked');
  await h.prompt(['Grace Hopper', 'grace@example.com']);
  await toast('Created tag who-1', 'tag created after saving the identity');
  check(gitc(h.demo, 'tag', '--list', 'who-1') === 'who-1', 'tag exists');

  await h.failGit('createTag', unknown);
  await x.menu(`$t('.side-head', 'Tags')`, 'Create tag at HEAD');
  await h.prompt(['who-2']);
  await confirm('Who is making this commit?', 'Cancel');
  check(gitc(h.demo, 'tag', '--list', 'who-2') === '', 'nothing created');
});

test('a repository without commits: an agent task and a worktree need one first', async () => {
  const empty = path.join(h.fixture, 'empty');
  gitc(h.fixture, 'init', '-q', empty);
  h.launch(empty);
  await waitFor(`$t('.modal h3', 'Open') || $t('.tab.active .tab-name', 'empty')`, 'empty repository asked or opened');
  if (await run(`return !!$t('.modal h3', 'Open')`)) await run(`$click('.modal .dialog-actions button', 'Open')`);
  await waitFor(`$t('.tab.active .tab-name', 'empty')`, 'empty repository open');
  await waitFor(
    `document.querySelector('[aria-label="Commit summary"], textarea[placeholder*="ummary"], .wip')`,
    'its data loaded',
  );
  await command('new agent task');
  await toast('Make a commit first, then start an agent task', 'agent task refused');
  await command('add worktree');
  await toast('Make a commit first, then add a worktree', 'worktree refused');
});
