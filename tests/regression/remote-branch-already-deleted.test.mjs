// Regression, fixed in 0.11.0: deleting a remote branch that was already gone
// from the server (say after its pull request merged) failed with git's
// "remote ref does not exist", and the branch stayed in the list.
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scratch, git, cloneWithOrigin } from './scratch.mjs';

const root = scratch('regression-remote-branch');
const require = createRequire(import.meta.url);
const { ops, setGitPath } = require(path.resolve(import.meta.dirname, '..', '..', 'electron', 'git.js'));
setGitPath('');

test('deleting a remote branch already gone from the server succeeds and drops it from the list', async () => {
  const { origin, work } = cloneWithOrigin(root);
  git(work, 'push', '-q', 'origin', 'HEAD:refs/heads/gone');
  git(work, 'fetch', '-q', 'origin');
  git(origin, 'branch', '-D', 'gone');

  await ops.deleteRemoteBranch(work, 'origin', 'gone');
  assert.doesNotMatch(git(work, 'for-each-ref', 'refs/remotes/origin'), /origin\/gone/);
});
