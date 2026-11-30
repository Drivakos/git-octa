// Diff helpers (src/diff.js, electron/git/patch.js) without git: parsing
// unified diffs and rebuilding patches for one hunk or some of its lines.
// git-ops.test.mjs checks that git applies these patches.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hunkPatch, linesPatch, parseDiff, revertPatch } from '../../src/diff.js';

const DIFF = [
  'diff --git a/a.txt b/a.txt',
  'index 1111111..2222222 100644',
  '--- a/a.txt',
  '+++ b/a.txt',
  '@@ -1,3 +1,3 @@',
  ' one',
  '-two',
  '+TWO',
  ' three',
  '@@ -10,2 +10,3 @@ section',
  ' ten',
  '+ten and a half',
  ' eleven',
  'diff --git a/img.png b/img.png',
  'index 3333333..4444444 100644',
  'Binary files a/img.png and b/img.png differ',
  'diff --git a/new.txt b/new.txt',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/new.txt',
  '@@ -0,0 +1 @@',
  '+hello',
  '\\ No newline at end of file',
  '',
].join('\n');

test('parseDiff: files, their headers, hunks and where each hunk starts', () => {
  const files = parseDiff(DIFF);
  assert.equal(files.length, 3);
  const [a, img, added] = files;
  assert.deepEqual(a.header, [
    'diff --git a/a.txt b/a.txt',
    'index 1111111..2222222 100644',
    '--- a/a.txt',
    '+++ b/a.txt',
  ]);
  assert.equal(a.binary, false);
  assert.equal(a.hunks.length, 2);
  assert.deepEqual(
    a.hunks.map((h) => [h.oldStart, h.newStart]),
    [
      [1, 1],
      [10, 10],
    ],
  );
  assert.equal(a.hunks[1].header, '@@ -10,2 +10,3 @@ section');
  assert.deepEqual(a.hunks[0].lines, [' one', '-two', '+TWO', ' three']);
  assert.equal(img.binary, true);
  assert.equal(img.hunks.length, 0);
  assert.deepEqual(added.hunks[0].lines, ['+hello', '\\ No newline at end of file']);
  assert.deepEqual([added.hunks[0].oldStart, added.hunks[0].newStart], [0, 1]);
});

test('parseDiff: text before the first file is ignored; an empty diff has no files', () => {
  assert.deepEqual(parseDiff(''), []);
  assert.deepEqual(parseDiff('warning: something\n'), []);
  assert.equal(parseDiff(`commit message\n\n${DIFF}`).length, 3);
  assert.equal(parseDiff('diff --git a/b b/b\nGIT binary patch\nliteral 3\n')[0].binary, true);
});

test('hunkPatch: the file header with one hunk, ending in a newline', () => {
  const [a] = parseDiff(DIFF);
  assert.equal(
    hunkPatch(a, a.hunks[1]),
    [...a.header, '@@ -10,2 +10,3 @@ section', ' ten', '+ten and a half', ' eleven', ''].join('\n'),
  );
});

test('linesPatch forward (stage lines): an unpicked deletion stays as context, an unpicked addition goes', () => {
  const [a] = parseDiff(DIFF);
  const hunk = a.hunks[0];
  // Only the deletion of "two".
  const onlyDel = linesPatch(a, hunk, new Set([1]));
  assert.equal(onlyDel, [...a.header, '@@ -1,3 +1,2 @@', ' one', '-two', ' three', ''].join('\n'));
  // Only the addition of "TWO": "two" stays.
  const onlyAdd = linesPatch(a, hunk, new Set([2]));
  assert.equal(onlyAdd, [...a.header, '@@ -1,3 +1,4 @@', ' one', ' two', '+TWO', ' three', ''].join('\n'));
  // Nothing picked: context only, the same on both sides.
  assert.match(linesPatch(a, hunk, new Set()), /@@ -1,3 \+1,3 @@\n one\n two\n three\n$/);
});

test('linesPatch in reverse (unstage, discard lines): an unpicked addition stays as context', () => {
  const [a] = parseDiff(DIFF);
  const hunk = a.hunks[0];
  const onlyAdd = linesPatch(a, hunk, new Set([2]), true);
  assert.equal(onlyAdd, [...a.header, '@@ -1,2 +1,3 @@', ' one', '+TWO', ' three', ''].join('\n'));
  const onlyDel = linesPatch(a, hunk, new Set([1]), true);
  assert.equal(onlyDel, [...a.header, '@@ -1,4 +1,3 @@', ' one', '-two', ' TWO', ' three', ''].join('\n'));
});

test('linesPatch keeps "No newline at end of file" only after a line it kept', () => {
  const [, , added] = parseDiff(DIFF);
  const hunk = added.hunks[0];
  assert.match(linesPatch(added, hunk, new Set([0])), /\+hello\n\\ No newline at end of file\n$/);
  assert.doesNotMatch(linesPatch(added, hunk, new Set()), /No newline/);
});

test('revertPatch: only the current path, without rename or mode lines', () => {
  const file = {
    header: [
      'diff --git a/old.txt b/new.txt',
      'similarity index 90%',
      'rename from old.txt',
      'rename to new.txt',
      '--- a/old.txt',
      '+++ b/new.txt',
    ],
  };
  const hunk = { header: '@@ -1 +1 @@', lines: ['-a', '+b'] };
  assert.equal(
    revertPatch(file, hunk, 'R', 'new.txt'),
    ['diff --git a/new.txt b/new.txt', '--- a/new.txt', '+++ b/new.txt', '@@ -1 +1 @@', '-a', '+b', ''].join('\n'),
  );
});

test('revertPatch: a deleted file keeps its header, so reverting brings it back', () => {
  const file = { header: ['diff --git a/gone b/gone', 'deleted file mode 100644', '--- a/gone', '+++ /dev/null'] };
  const hunk = { header: '@@ -1 +0,0 @@', lines: ['-x'] };
  assert.equal(revertPatch(file, hunk, 'D', 'gone'), [...file.header, '@@ -1 +0,0 @@', '-x', ''].join('\n'));
});

test('revertPatch quotes paths with quotes, backslashes or control characters as git does', () => {
  const hunk = { header: '@@ -1 +1 @@', lines: [] };
  const first = (p) => revertPatch({ header: [] }, hunk, 'M', p).split('\n')[0];
  assert.equal(first('plain name.txt'), 'diff --git a/plain name.txt b/plain name.txt');
  assert.equal(first('a"b.txt'), 'diff --git "a/a\\"b.txt" "b/a\\"b.txt"');
  assert.equal(first('back\\slash'), 'diff --git "a/back\\\\slash" "b/back\\\\slash"');
  assert.equal(first('tab\there'), 'diff --git "a/tab\\011here" "b/tab\\011here"');
});
