// Regression, fixed in 0.10.0: when git failed once while the app looked up a
// repository's host for profile pictures, the failure was kept, so authors
// showed initials instead of their pictures until the app restarted.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scratch, git } from './scratch.mjs';

const root = scratch('regression-avatars');
const require = createRequire(import.meta.url);
const avatars = require(path.resolve(import.meta.dirname, '..', '..', 'electron', 'avatars.js'));

test('a lookup that failed in git is tried again once git works', async () => {
  // Not a repository yet: git fails, and there is no picture.
  const repo = path.join(root, 'engine');
  fs.mkdirSync(repo);
  assert.equal(await avatars.lookup(repo, 'ada@example.com'), null);

  git(repo, 'init', '-q');
  git(repo, 'remote', 'add', 'origin', 'https://github.com/ada/engine.git');
  assert.equal(
    await avatars.lookup(repo, 'ada@example.com'),
    'https://avatars.githubusercontent.com/u/e?email=ada%40example.com&s=80',
  );
});
