// The merge editor's model (src/merge.js): reading `git merge-file --diff3`
// output into segments and writing the merged file from the lines picked.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compose, conflictCount, emptyPicks, parseDiff3 } from '../../src/merge.js';

const DIFF3 = [
  'top\n',
  '<<<<<<< ours\n',
  'a1\n',
  'a2\n',
  '||||||| base\n',
  'base\n',
  '=======\n',
  'b1\n',
  '>>>>>>> theirs\n',
  'middle\n',
  '<<<<<<< ours\n',
  'x\n',
  '=======\n',
  'y\n',
  '>>>>>>> theirs\n',
  'end',
].join('');

test('parseDiff3: common text and conflicts with both sides and the base', () => {
  const segs = parseDiff3(DIFF3);
  assert.deepEqual(segs, [
    { common: ['top\n'] },
    { a: ['a1\n', 'a2\n'], base: ['base\n'], b: ['b1\n'] },
    { common: ['middle\n'] },
    { a: ['x\n'], base: [], b: ['y\n'] },
    { common: ['end'] },
  ]);
  assert.equal(conflictCount(segs), 2);
});

test('parseDiff3: each line keeps its own line ending', () => {
  const segs = parseDiff3('a\r\n<<<<<<< ours\r\nx\r\n=======\r\ny\n>>>>>>> theirs\r\n');
  assert.deepEqual(segs, [{ common: ['a\r\n'] }, { a: ['x\r\n'], base: [], b: ['y\n'] }]);
});

test('parseDiff3: marker-like lines outside a conflict, or not exactly seven characters, are text', () => {
  const text = '=======\n>>>>>>> x\n<<<<<<<< eight\n<<<<<<<no-space\nplain\n';
  assert.deepEqual(parseDiff3(text), [{ common: text.match(/[^\n]*\n/g) }]);
  assert.equal(conflictCount(parseDiff3(text)), 0);
});

test('parseDiff3: a conflict without its closing marker is kept as text, markers and all', () => {
  const text = 'before\n<<<<<<< ours\nmine\n||||||| base\nold\n=======\ntheirs\nafter\n';
  const segs = parseDiff3(text);
  assert.deepEqual(segs, [{ common: text.match(/[^\n]*\n/g) }]);
  assert.equal(conflictCount(segs), 0);
  assert.equal(compose(segs, []), text, 'saving it writes the file back unchanged');
  // A closed conflict before an unclosed one still parses.
  const mixed = parseDiff3('<<<<<<< a\nx\n=======\ny\n>>>>>>> b\nmid\n<<<<<<< a\nz\n');
  assert.deepEqual(mixed, [{ a: ['x\n'], base: [], b: ['y\n'] }, { common: ['mid\n', '<<<<<<< a\n', 'z\n'] }]);
});

test('parseDiff3: an empty file has no segments, and bare markers need no label', () => {
  assert.deepEqual(parseDiff3(''), []);
  assert.deepEqual(parseDiff3('<<<<<<<\nx\n|||||||\no\n=======\ny\n>>>>>>>\n'), [
    { a: ['x\n'], base: ['o\n'], b: ['y\n'] },
  ]);
});

test('emptyPicks: one empty pick per conflict', () => {
  const picks = emptyPicks(parseDiff3(DIFF3));
  assert.equal(picks.length, 2);
  for (const p of picks) {
    assert.equal(p.a.size, 0);
    assert.equal(p.b.size, 0);
  }
});

test('compose: picked lines, current side first, in their original order', () => {
  const segs = parseDiff3(DIFF3);
  const out = compose(segs, [
    { a: new Set([1, 0]), b: new Set([0]) },
    { a: new Set(), b: new Set([0]) },
  ]);
  assert.equal(out, 'top\na1\na2\nb1\nmiddle\ny\nend');
});

test('compose: a conflict with nothing picked is written back with markers and the given labels', () => {
  const segs = parseDiff3(DIFF3);
  const out = compose(segs, [{ a: new Set([0]), b: new Set() }], { a: 'main', b: 'feature' });
  assert.equal(out, 'top\na1\nmiddle\n<<<<<<< main\nx\n=======\ny\n>>>>>>> feature\nend');
  // The default labels.
  assert.match(compose(segs, []), /^<<<<<<< current$/m);
  assert.match(compose(segs, []), /^>>>>>>> incoming$/m);
});

test('compose: a picked last line without a newline gets one when more text follows', () => {
  const segs = [{ a: ['mine'], base: [], b: ['theirs'] }, { common: ['after\n'] }];
  assert.equal(compose(segs, [{ a: new Set([0]), b: new Set([0]) }]), 'mine\ntheirs\nafter\n');
  assert.equal(compose([{ common: ['only'] }], []), 'only');
});

test('compose of the parsed file with nothing picked gives the same file back', () => {
  const segs = parseDiff3('a\n<<<<<<< current\nx\n=======\ny\n>>>>>>> incoming\nb\n');
  assert.equal(compose(segs, emptyPicks(segs)), 'a\n<<<<<<< current\nx\n=======\ny\n>>>>>>> incoming\nb\n');
});
