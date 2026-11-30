// Pure renderer helpers: shortcut labels per system, plain-words git errors,
// and what a refresh keeps of the repository's previous data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyLabel } from '../../src/keys.js';
import { explainGitError } from '../../src/git-errors.js';
import { RAIL, fitPanels } from '../../src/layout.js';
import { pathCrumbs, reflogAction } from '../../src/util.js';
import { patchSummary } from '../../src/diff.js';
import { keepUnchanged, loadRepoData, sameCommits } from '../../src/repo-data.js';
import { AGENT_LEVELS } from '../../src/agent-levels.js';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

test('shortcut labels: Ctrl+… on Windows and Linux, ⌥⇧⌘ symbols on macOS', () => {
  assert.equal(keyLabel('Ctrl+Shift+P', false), 'Ctrl+Shift+P');
  assert.equal(keyLabel('Filter (Ctrl+Alt+f)', false), 'Filter (Ctrl+Alt+F)');
  assert.equal(keyLabel('Ctrl+Shift+P', true), '⇧⌘P');
  assert.equal(keyLabel('Ctrl+Alt+1 … 9', true), '⌥⌘1 … 9');
  assert.equal(keyLabel('Keyboard Shortcuts (Ctrl+/)', true), 'Keyboard Shortcuts (⌘/)');
  assert.equal(keyLabel('Ctrl+T / Ctrl+W', true), '⌘T / ⌘W');
  assert.equal(keyLabel('Ctrl+,', true), '⌘,');
  assert.equal(keyLabel('Ctrl+Enter (Ctrl+Shift+Enter first)', true), '⌘↩ (⇧⌘↩ first)');
  assert.equal(keyLabel('S / U', true), 'S / U');
});

test('git errors: common failures get plain words and a fix; others stay as git wrote them', () => {
  const lock = explainGitError("fatal: Unable to create '/r/.git/index.lock': File exists.");
  assert.equal(lock.action.id, 'removeLock');
  assert.deepEqual(
    explainGitError("fatal: detected dubious ownership in repository at '/srv/a b'\nTo add an exception").action,
    { id: 'trustFolder', label: 'Trust this folder', arg: '/srv/a b' },
  );
  assert.equal(explainGitError('git@github.com: Permission denied (publickey).').action.arg, 'ssh');
  assert.equal(explainGitError("fatal: Authentication failed for 'https://x/y.git/'").action.arg, 'integrations');
  assert.equal(explainGitError('fatal: Not possible to fast-forward, aborting.').action.id, 'pullMerge');
  assert.match(
    explainGitError('ssh: Could not resolve hostname github.com: nodename').text,
    /^Can't reach github\.com\./,
  );
  assert.equal(
    explainGitError('error: The following untracked working tree files would be overwritten by checkout:').action.id,
    'stash',
  );
  assert.match(explainGitError('error: patch failed: f:1\nerror: f: patch does not apply').text, /nothing was changed/);
  assert.match(explainGitError('CONFLICT (content): Merge conflict in f\nPatch failed at 0001 one').text, /nothing/);
  assert.equal(explainGitError('CONFLICT (content): Merge conflict in a.txt'), null);
});

test('Apply Patch: counts the commits (format-patch) and files a patch changes', () => {
  const bytes = (t) => new TextEncoder().encode(t);
  const mbox =
    'From 1111111111111111111111111111111111111111 Mon Sep 17 00:00:00 2001\nSubject: [PATCH 1/2] one\n\ndiff --git a/f b/f\n--- a/f\n+++ b/f\n' +
    'From 2222222222222222222222222222222222222222 Mon Sep 17 00:00:00 2001\nSubject: [PATCH 2/2] two\n\ndiff --git a/f b/f\n--- a/f\n+++ b/f\n' +
    'diff --git a/g b/g\nBinary files a/g and b/g differ\n';
  assert.deepEqual(patchSummary(bytes(mbox)), { commits: 2, files: 2 });
  assert.deepEqual(patchSummary(bytes('--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n')), { commits: 0, files: 1 });
  assert.deepEqual(patchSummary(bytes('just some text\n')), { commits: 0, files: 0 });
});

test('panel widths: a narrow window shrinks the right panel first, then the left, then folds the left', () => {
  const open = { leftCompact: false, rightHidden: false };
  // Room for everything: the saved widths.
  assert.deepEqual(fitPanels(1600, 240, 380, open), { left: 240, right: 380, squeezed: false });
  // 60px short: the right panel gives it up.
  assert.deepEqual(fitPanels(1100, 240, 380, open), { left: 240, right: 320, squeezed: false });
  // The right panel stops at 300, then the left gives way (down to 180).
  assert.deepEqual(fitPanels(1040, 240, 380, open), { left: 200, right: 300, squeezed: false });
  // Both at their minimums and still short: the left panel should fold.
  assert.deepEqual(fitPanels(1000, 240, 380, open), { left: 180, right: 300, squeezed: true });
  // A hidden right panel and a folded left one take nothing / the icon strip.
  assert.deepEqual(fitPanels(900, 240, 380, { leftCompact: true, rightHidden: true }), {
    left: RAIL,
    right: 0,
    squeezed: false,
  });
});

test('status bar path: each folder with the full path to it, on macOS, Linux and Windows', () => {
  assert.deepEqual(pathCrumbs('/Users/me/app'), {
    lead: '/',
    sep: '/',
    crumbs: [
      { label: 'Users', path: '/Users' },
      { label: 'me', path: '/Users/me' },
      { label: 'app', path: '/Users/me/app' },
    ],
  });
  const win = pathCrumbs('C:\\code\\app');
  assert.equal(win.sep, '\\');
  assert.deepEqual(
    win.crumbs.map((c) => c.path),
    ['C:\\', 'C:\\code', 'C:\\code\\app'],
  );
  assert.equal(pathCrumbs('\\\\srv\\share\\app').lead, '\\\\');
});

test('a refresh keeps the objects of whatever did not change', () => {
  const c = (sha, stashIndex) => ({ sha, parents: [], subject: sha, ...(stashIndex ? { stashIndex } : {}) });
  const log = [c('b'), c('a')];
  assert.ok(sameCommits(log, [c('b'), c('a')]));
  assert.ok(!sameCommits(log, [c('c'), c('b'), c('a')]));
  assert.ok(!sameCommits(log, [c('a'), c('b')]));
  assert.ok(!sameCommits(log, [c('b'), c('a', true)]));
  assert.ok(!sameCommits(undefined, log));

  const prev = { log, graphLog: log, refs: { local: [{ name: 'main' }] }, status: { branch: 'main', files: [] } };
  const next = keepUnchanged(prev, {
    log: [...log],
    graphLog: [...log],
    refs: { local: [{ name: 'main' }] },
    status: { branch: 'main', files: [{ path: 'x' }] },
  });
  assert.notEqual(next, prev, 'always a new object, so whatever watches the data still hears of the refresh');
  assert.equal(next.refs, prev.refs);
  assert.notEqual(next.status, prev.status);
  assert.notEqual(next.log, prev.log, 'the log is left to sameCommits');
  const first = { refs: {} };
  assert.equal(keepUnchanged(null, first), first);
});

test('a refresh reads only its own repository, even when the tab changes halfway', async () => {
  const { setRepo } = await import('../../src/api.js');
  const asked = [];
  globalThis.window = {
    octa: {
      git: async (op, repo) => {
        asked.push(`${op}:${repo}`);
        // The user switches to another tab once the refs are back.
        if (op === 'refs') {
          setRepo('/b');
          return { ok: true, data: { local: [{ name: 'main' }], remote: [] } };
        }
        const lists = ['log', 'stashes', 'submodules', 'worktrees', 'recoveryPoints'];
        return { ok: true, data: lists.includes(op) ? [] : {} };
      },
    },
  };
  try {
    setRepo('/a');
    const data = await loadRepoData('/a', 50, { hide: ['refs/heads/gone'], focus: ['refs/heads/main'] });
    assert.equal(asked.length, 11);
    assert.deepEqual(
      asked.filter((a) => !a.endsWith(':/a')),
      [],
    );
    assert.deepEqual(data.refs.local, [{ name: 'main' }]);
  } finally {
    setRepo(null);
    delete globalThis.window;
  }
});

test('reflog entries in plain words; anything unknown as git wrote it', () => {
  assert.equal(reflogAction('commit: Fix it'), 'Commit: Fix it');
  assert.equal(reflogAction('commit (amend): Fix it'), 'Amend: Fix it');
  assert.equal(reflogAction('checkout: moving from main to feature/x'), 'Checkout feature/x (from main)');
  assert.equal(
    reflogAction('checkout: moving from main to 0123456789abcdef0123456789abcdef01234567'),
    'Checkout 0123456 (from main)',
  );
  assert.equal(reflogAction('reset: moving to HEAD~1'), 'Reset to HEAD~1');
  assert.equal(reflogAction("merge feature/login: Merge made by the 'ort' strategy."), 'Merge feature/login');
  assert.equal(reflogAction('rebase (finish): returning to refs/heads/main'), 'Rebase finished on main');
  assert.equal(reflogAction('rebase (pick): Add login'), 'Rebase pick: Add login');
  assert.equal(reflogAction('pull --rebase origin main: Fast-forward'), 'Pull: Fast-forward');
  assert.equal(reflogAction('branch: Created from HEAD'), 'branch: Created from HEAD');
});

test('coding agents: Preferences shows the levels the MCP server enforces', () => {
  const { LEVELS, agentAccess } = require('../../electron/agent-access.js');
  const byKey = Object.fromEntries(Object.values(LEVELS).map((l) => [l.key, l]));
  for (const level of AGENT_LEVELS.slice(1)) {
    assert.equal(byKey[level.key]?.label, level.label, level.key);
    // Allowed with only what it builds on, and refused without any of that.
    const name = Object.keys(LEVELS).find((k) => LEVELS[k].key === level.key);
    const only = Object.fromEntries([...level.needs, level.key].map((k) => [k, true]));
    assert.equal(agentAccess(only)[name], true, level.key);
    for (const need of level.needs) assert.equal(agentAccess({ ...only, [need]: false })[name], false, level.key);
  }
  assert.equal(AGENT_LEVELS.length, Object.keys(LEVELS).length + 1);
});

test('date formats: every token, and a locale the system lacks falls back to its own style', async () => {
  const { formatPattern, formatDate, setDateConfig, localeName } = await import('../../src/datefmt.js');
  setDateConfig({ locale: 'en-US' });
  // 2026-03-05 07:09:04 local time.
  const sec = new Date(2026, 2, 5, 7, 9, 4).getTime() / 1000;
  assert.equal(formatPattern(sec, 'YY M D H m s'), '26 3 5 7 9 4');
  assert.equal(formatPattern(sec, 'MMM dddd [at] h:mm a'), 'Mar Thursday at 7:09 am');
  assert.equal(formatPattern(sec, 'ddd hh:mm:ss A'), 'Thu 07:09:04 AM');
  setDateConfig({ locale: 'not a locale!' });
  try {
    assert.equal(formatDate(sec, 'date'), new Date(sec * 1000).toLocaleString());
  } finally {
    setDateConfig({ locale: '' });
  }
  assert.equal(localeName('en-GB'), 'British English');
  assert.equal(localeName('???'), '???');
});

test('file sizes in megabytes; merges in the way of a squash or a move', async () => {
  const { fileSize } = await import('../../src/util.js');
  assert.equal(fileSize(5 * 1024 ** 2), '5.0 MB');
  const { planRebase, planMove } = await import('../../src/multi.js');
  const branch = [
    { sha: 'c', merge: false },
    { sha: 'm', merge: true },
    { sha: 'a', merge: false },
  ];
  assert.throws(
    () => planRebase(branch, new Set(['a']), 'drop'),
    /There are merge commits between the selection and HEAD/,
  );
  assert.throws(() => planMove(branch, new Set(['a']), 'up'), /There are merge commits between the selection and HEAD/);
});

test('highlighting: a language the highlighter lacks leaves the lines plain', async () => {
  const { loadHighlighter, highlightLines } = await import('../../src/highlight.js');
  await loadHighlighter();
  assert.equal(highlightLines(['let a = 1;'], 'no-such-language'), null);
});

test('filters: every property of pull requests and issues, and no:', async () => {
  const { matches } = await import('../../src/hosting.js');
  const pr = {
    number: 4,
    title: 'Login',
    author: 'ada',
    assignees: [],
    reviewers: ['bob'],
    labels: [],
    head: { ref: 'feature/login' },
    base: { ref: 'main' },
    draft: false,
  };
  assert.ok(matches(pr, 'involves:bob head:feature/login no:assignee no:label'));
  assert.ok(!matches(pr, 'no:review-requested'));
  assert.ok(!matches(pr, 'no:milestone'));
  const issue = { number: 7, title: 'Crash', author: 'cy', assignees: [], labels: ['bug'], milestone: null };
  assert.ok(matches(issue, 'author:cy label:bug no:assignee no:milestone', 'issue'));
  assert.ok(!matches(issue, 'no:label', 'issue'));
  assert.ok(!matches(issue, 'milestone:v1', 'issue'));
});
