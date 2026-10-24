// Pure renderer helpers: shortcut labels per system and plain-words git errors.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyLabel } from '../src/keys.js';
import { explainGitError } from '../src/git-errors.js';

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
  assert.equal(explainGitError('CONFLICT (content): Merge conflict in a.txt'), null);
});
