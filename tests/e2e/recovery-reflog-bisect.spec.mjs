// Recovery points, the reflog and bisect.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, shot } = h;
let demo;
test.beforeAll(() => ({ demo } = h));

test("Recovery points: a coding agent's point shows in the left panel with what changed since; Restore brings one file back, Put back resets the branch and files (saving a point first), Delete removes it; Clean Up deletes the ones older than 30 days, then all", async () => {
  // A coding agent's recovery point: listed in the left panel, files restored one by one, the branch put back, deleted
  {
    const { ops } = createRequire(import.meta.url)('../../electron/git.js');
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
    if (await run(`return !!$t('.recovery-panel .file-row', 'later.txt')`))
      throw new Error('a file new since is listed');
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
    if (gitc(demo, 'for-each-ref', 'refs/git-octa/recovery/2000-01-01'))
      throw new Error('the old point is still there');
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
  }
});

test('Reflog: lists where HEAD pointed in plain words, marks a commit on no branch, shows it and makes a branch to keep it', async () => {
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
  }
});

test('Bisect: start from a good commit, mark the commit Git Octa checks out Good or Bad until it names the first bad one, then stop and go back to the branch', async () => {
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
  }
});
