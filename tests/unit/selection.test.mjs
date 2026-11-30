// Selection rules (src/selection.js): clicks in the graph and the file the
// details panel's arrow keys are on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { graphSelection, panelFile } from '../../src/selection.js';

const log = ['e', 'd', 'c', 'b', 'a'].map((sha) => ({ sha }));
const commit = (sha) => ({ type: 'commit', sha });
const click = (selection, sha, mods = {}, anchor = null, list = log) =>
  graphSelection(selection, commit(sha), mods, list, anchor);

test('a plain click selects one commit and becomes the anchor', () => {
  assert.deepEqual(click({ type: 'commits', shas: ['e', 'd'] }, 'c'), { selection: commit('c'), anchor: 'c' });
  // The WIP row and stashes are always a plain selection.
  const wip = { type: 'wip' };
  assert.deepEqual(graphSelection(commit('c'), wip, { ctrlKey: true }, log, 'c'), { selection: wip, anchor: null });
  // Without loaded commits every click is a plain one.
  assert.deepEqual(click(commit('e'), 'c', { metaKey: true }, 'e', null), { selection: commit('c'), anchor: 'c' });
});

test('Ctrl/Cmd+click adds or removes a commit, kept in graph order', () => {
  const two = click(commit('b'), 'd', { ctrlKey: true }, 'b');
  assert.deepEqual(two, { selection: { type: 'commits', shas: ['d', 'b'] }, anchor: 'd' });
  const three = click(two.selection, 'e', { metaKey: true }, two.anchor);
  assert.deepEqual(three.selection, { type: 'commits', shas: ['e', 'd', 'b'] });
  // Removing down to one leaves a single commit, then nothing leaves the WIP row.
  const one = click({ type: 'commits', shas: ['d', 'b'] }, 'd', { ctrlKey: true }, 'd');
  assert.deepEqual(one.selection, commit('b'));
  assert.deepEqual(click(commit('b'), 'b', { ctrlKey: true }, 'b').selection, { type: 'wip' });
});

test('Shift+click selects the range from the anchor, either way, and keeps the anchor', () => {
  assert.deepEqual(click(commit('d'), 'a', { shiftKey: true }, 'd'), {
    selection: { type: 'commits', shas: ['d', 'c', 'b', 'a'] },
    anchor: 'd',
  });
  assert.deepEqual(click(commit('b'), 'e', { shiftKey: true }, 'b').selection, {
    type: 'commits',
    shas: ['e', 'd', 'c', 'b'],
  });
  // An anchor that is no longer loaded: Shift+click adds like Ctrl+click.
  assert.deepEqual(click(commit('c'), 'e', { shiftKey: true }, 'gone'), {
    selection: { type: 'commits', shas: ['e', 'c'] },
    anchor: 'e',
  });
});

test('commits no longer loaded drop out of a multiple selection', () => {
  const r = click({ type: 'commits', shas: ['x', 'd'] }, 'b', { ctrlKey: true }, 'd');
  assert.deepEqual(r.selection, { type: 'commits', shas: ['d', 'b'] });
});

test('panelFile: the open diff counts only when it belongs to what is selected', () => {
  const sel = commit('c');
  const commitDiff = { kind: 'commit', sha: 'c', path: 'a.txt' };
  assert.deepEqual(panelFile(commitDiff, sel, null), { panelDiff: commitDiff, fileKey: 'a.txt' });
  assert.deepEqual(panelFile({ ...commitDiff, sha: 'd' }, sel, null), { panelDiff: null, fileKey: null });

  const wipDiff = { kind: 'wip', mode: 'staged', path: 'b.txt' };
  assert.deepEqual(panelFile(wipDiff, { type: 'wip' }, null), { panelDiff: wipDiff, fileKey: 'staged:b.txt' });
  assert.equal(panelFile(wipDiff, sel, null).panelDiff, null);

  const rec = { type: 'recovery', sha: 'r' };
  const compare = { kind: 'compare', sha: 'r', path: 'c.txt' };
  assert.equal(panelFile(compare, rec, null).fileKey, 'c.txt');
  assert.equal(panelFile({ ...compare, sha: 'other' }, rec, null).panelDiff, null);
});

test('panelFile: without a diff, the cursor → set counts while its selection lasts', () => {
  const sel = commit('c');
  assert.deepEqual(panelFile(null, sel, { selection: sel, key: 'x.txt' }), { panelDiff: null, fileKey: 'x.txt' });
  assert.equal(panelFile(null, commit('c'), { selection: sel, key: 'x.txt' }).fileKey, null, 'another selection');
  assert.equal(panelFile(null, sel, null).fileKey, null);
});
