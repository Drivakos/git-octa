// Regression, fixed in 0.11.0: each New Agent Task left a folder behind in the
// temp folder, holding the start script and the task's text, both when the
// task started and when the terminal couldn't open.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { scratch } from './scratch.mjs';

const root = scratch('regression-agent-task');
const require = createRequire(import.meta.url);
const APP = path.resolve(import.meta.dirname, '..', '..');
const tasks = require(APP + '/electron/agent-tasks.js');
const settings = require(APP + '/electron/settings.js');
// On Linux, an xterm is "installed"; the script is its last argument.
const which = async (b) => (b === 'xterm' ? '/usr/bin/xterm' : null);
const taskFolders = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('git-octa-task-'));

describe('the start script’s folder is removed', { skip: process.platform === 'win32' && 'shell stand-ins' }, () => {
  const dir = path.join(root, 'work');
  const saved = process.env.GITOCTA_CLAUDE_BIN;
  before(() => {
    settings.useDir(fs.mkdtempSync(path.join(root, 'data-')));
    fs.mkdirSync(dir);
    const bin = path.join(root, 'agent-stub');
    fs.writeFileSync(bin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    process.env.GITOCTA_CLAUDE_BIN = bin;
  });
  after(() => {
    if (saved === undefined) delete process.env.GITOCTA_CLAUDE_BIN;
    else process.env.GITOCTA_CLAUDE_BIN = saved;
  });

  test('once the script has run', async () => {
    let ran;
    await tasks.start({
      dir,
      agent: 'claude',
      task: 'Fix it',
      which,
      spawnDetached: (file, args) => (ran = [file, ...args]),
    });
    const script = ran.at(-1);
    assert.ok(fs.existsSync(script));
    // Run the script the terminal would, with no terminal attached.
    execFileSync('sh', [script], { stdio: ['ignore', 'ignore', 'inherit'] });
    assert.equal(fs.existsSync(path.dirname(script)), false);
    tasks.forget(dir);
  });

  test('when the terminal can’t start', async () => {
    const before = taskFolders();
    const spawnDetached = () => {
      throw new Error('spawn failed');
    };
    await assert.rejects(tasks.start({ dir, agent: 'claude', task: 'x', which, spawnDetached }), /spawn failed/);
    assert.deepEqual(taskFolders(), before);
  });
});
