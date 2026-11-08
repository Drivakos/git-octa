// New Agent Task.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, shot } = h;
const { palette } = h;
let fixture, shotsDir;
test.beforeAll(() => ({ fixture, shotsDir } = h));

test('New Agent Task: a branch and worktree for the task, the agent run there with the task word for word, its name on the worktree', async () => {
  // --- Agent tasks ---------------------------------------------------------------
  if (process.platform !== 'win32') {
    // The stand-in Claude Code records each task run in tasks.log (tests/run-ui.mjs).
    const tasksLog = path.join(path.dirname(shotsDir), 'agents', 'tasks.log');
    fs.rmSync(tasksLog, { force: true });
    const task = 'Rename the "login" helper\nand update its callers';
    const wt = path.join(fixture, 'demo-rename-the-login-helper-and');
    await key('P', { ctrl: true, shift: true });
    await palette('new agent task');
    await waitFor(
      `$t('.modal h3', 'New agent task') && document.querySelector('.modal textarea')`,
      'agent task dialog',
    );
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
  }
});
