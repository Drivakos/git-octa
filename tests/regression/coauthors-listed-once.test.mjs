// Regression, fixed in 0.10.0: the commit panel's "Co-authors:" row listed a
// person once per trailer, so a squashed commit that repeated the same
// "Co-authored-by:" line showed them several times.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coauthors } from '../../src/util.js';

test('a co-author repeated in the message, in any letter case of the email, is listed once', () => {
  const message = [
    'Squash the login work',
    '',
    'Co-authored-by: Ann Lee <ann@example.com>',
    'Co-authored-by: Bob Ray <bob@example.com>',
    'Co-authored-by: Ann Lee <ann@example.com>',
    'co-authored-by: Ann Lee <Ann@Example.com>',
  ].join('\n');
  assert.deepEqual(coauthors(message), [
    { name: 'Ann Lee', email: 'ann@example.com' },
    { name: 'Bob Ray', email: 'bob@example.com' },
  ]);
});
