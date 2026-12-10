// Regression, fixed in 0.10.0: a git-octa command installed before
// `git-octa --json` existed passed `--json log --limit 20` to the app, which
// tried to open "log" and "20" as repositories. Now it opens nothing and the
// app offers to update the command.
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { fromArgv, outdatedLauncher } = require(path.resolve(import.meta.dirname, '..', '..', 'electron', 'launch.js'));

test('an outdated launcher passing --json and its words opens nothing and is recognised', () => {
  const argv = ['/bin/electron', '/app', '--json', 'log', '--limit', '20'];
  assert.deepEqual(fromArgv(argv, '/work', 2), []);
  assert.equal(outdatedLauncher(argv), true);
  assert.equal(outdatedLauncher(['/bin/electron', '/app', '.']), false);
});
