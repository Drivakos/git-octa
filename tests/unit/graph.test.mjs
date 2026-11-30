// The commit graph's layout (src/graph.js), on hand-made histories: columns,
// edges, stashes, pinned branches and which rows belong to which label.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LANE_COLORS,
  WIP,
  labelIds,
  laneColor,
  layoutGraph,
  ownedBy,
  pinnedChain,
  refOwners,
  withStashes,
} from '../../src/graph.js';

// Commits newest first, as `git log` gives them: c('b', 'a') is b with parent a.
let clock = 1000;
const c = (sha, ...parents) => ({ sha, parents, subject: sha, time: clock-- });
const cols = (commits, pinned) => layoutGraph(commits, pinned).rows.map((r) => r.col);
// A row's edges as { column: 'pass' | 'end' | 'start' | 'end+start' ... }.
const edgesOf = (row) =>
  Object.fromEntries(
    [...row.edges].map(([k, e]) => [
      k,
      Object.keys(e)
        .filter((key) => e[key])
        .sort()
        .join('+'),
    ]),
  );

test('lane colours repeat after the last one', () => {
  assert.equal(laneColor(0), LANE_COLORS[0]);
  assert.equal(laneColor(LANE_COLORS.length), LANE_COLORS[0]);
  assert.equal(laneColor(LANE_COLORS.length + 3), LANE_COLORS[3]);
});

test('a straight history stays in one column', () => {
  const log = [c('c', 'b'), c('b', 'a'), c('a')];
  const { rows, maxCols } = layoutGraph(log);
  assert.deepEqual(
    rows.map((r) => r.col),
    [0, 0, 0],
  );
  assert.equal(maxCols, 1);
  assert.deepEqual(edgesOf(rows[0]), { 0: 'start' });
  assert.deepEqual(edgesOf(rows[1]), { 0: 'end+start' });
  assert.deepEqual(edgesOf(rows[2]), { 0: 'end' });
});

test('two branches from one commit: the newer keeps the column, the other runs down beside it', () => {
  const log = [c('d', 'b'), c('c', 'b'), c('b', 'a'), c('a')];
  const { rows, maxCols } = layoutGraph(log);
  assert.deepEqual(
    rows.map((r) => r.col),
    [0, 1, 0, 0],
  );
  assert.equal(maxCols, 2);
  // d's line passes c's row on its way to b; c's line ends at b with an elbow.
  assert.deepEqual(edgesOf(rows[1]), { 0: 'pass', 1: 'start' });
  assert.deepEqual(edgesOf(rows[2]), { 0: 'end+start', 1: 'end' });
});

test('a merge draws its second parent in its own column, which frees up at the fork', () => {
  const log = [c('m', 'a2', 'b1'), c('a2', 'a1'), c('b1', 'a1'), c('a1')];
  const { rows } = layoutGraph(log);
  assert.deepEqual(
    rows.map((r) => r.col),
    [0, 0, 1, 0],
  );
  assert.deepEqual(edgesOf(rows[0]), { 0: 'start', 1: 'start' });
  assert.deepEqual(edgesOf(rows[3]), { 0: 'end', 1: 'end' });
  // Below the fork, column 1 is free again for the next branch.
  const more = [...log.slice(0, 3), c('a1', 'a0'), c('z', 'a0'), c('a0')];
  assert.deepEqual(cols(more), [0, 0, 1, 0, 1, 0]);
  assert.equal(layoutGraph(more).maxCols, 2);
});

test('a column taken by a branch stays taken until that branch reaches its parent', () => {
  // f is a long side branch; e starts after it and must not cross into its column.
  const log = [c('f2', 'f1'), c('e', 'b'), c('f1', 'a'), c('b', 'a'), c('a')];
  assert.deepEqual(cols(log), [0, 1, 0, 1, 0]);
});

test('Pin to Left: the pinned branch takes column 0 and others move right', () => {
  const log = [c('d', 'b'), c('c', 'b'), c('b', 'a'), c('a')];
  assert.deepEqual(cols(log), [0, 1, 0, 0]);
  const pinned = pinnedChain(log, 'c');
  assert.deepEqual([...pinned], ['c', 'b', 'a']);
  assert.deepEqual(cols(log, pinned), [1, 0, 0, 0]);
});

test('pinnedChain stops at a missing parent and never loops', () => {
  assert.deepEqual([...pinnedChain([c('b', 'gone')], 'b')], ['b']);
  assert.deepEqual([...pinnedChain([c('b', 'a'), c('a', 'b')], 'b')], ['b', 'a']);
  assert.equal(pinnedChain([c('a')], 'nope').size, 0);
});

test('the WIP row and stashes are drawn with dashed lines; commits are not', () => {
  const stash = { ...c('s', 'b'), stash: { sha: 's' } };
  const log = [{ ...c(WIP, 'b') }, stash, c('b', 'a'), c('a')];
  const { rows } = layoutGraph(log);
  assert.equal(rows[0].edges.get(0).start.dashed, true);
  const stashStart = [...rows[1].edges.values()].find((e) => e.start)?.start;
  assert.equal(stashStart.dashed, true);
  assert.equal(rows[2].edges.get(0).start.dashed, false);
});

test('a stash gives up its column to a branch with newer commits', () => {
  // The stash row comes first but its branch (x → d) has newer commits, so
  // b continues d's column, not the stash's.
  const layout = (stashTime) => {
    const stash = { ...c('s', 'b'), stash: { sha: 's' } };
    const x = c('x', 'd');
    const log = [stash, x, c('d', 'b'), c('b', 'a'), c('a')];
    stash.time = stashTime(x.time);
    return cols(log);
  };
  assert.deepEqual(
    layout((t) => t - 100),
    [0, 1, 1, 1, 1],
  );
  // A stash newer than the branch keeps its column.
  assert.deepEqual(
    layout((t) => t + 100),
    [0, 1, 1, 0, 0],
  );
});

test('withStashes: a stash takes the place of its index commit, once', () => {
  const log = [c('b', 'a'), { ...c('i1', 'a'), stashIndex: true }, c('a')];
  const stash = { sha: 's1', base: 'a', index: 'i1', name: 'WIP on main', time: 1 };
  const rows = withStashes(log, [stash]);
  assert.deepEqual(
    rows.map((r) => r.sha),
    ['b', 's1', 'a'],
  );
  const row = rows[1];
  assert.deepEqual(row.parents, ['a']);
  assert.equal(row.subject, 'WIP on main');
  assert.equal(row.time, log[1].time, 'placed at its index commit’s time');
  assert.equal(row.stash, stash);
  // An index commit that belongs to no stash in the list is dropped.
  assert.deepEqual(
    withStashes(log, []).map((r) => r.sha),
    ['b', 'a'],
  );
});

test('withStashes: a stash whose index commit was not walked goes above its base, by time', () => {
  const log = [c('d', 'b'), c('b', 'a'), c('a')];
  const [d, b] = log;
  // Newer than everything: still not above d? It goes at the first row not newer than it.
  const newest = { sha: 's1', base: 'b', message: 'newest', time: d.time + 10 };
  assert.deepEqual(
    withStashes(log, [newest]).map((r) => r.sha),
    ['s1', 'd', 'b', 'a'],
  );
  // Older than its base: kept right above the base, never below it.
  const old = { sha: 's2', base: 'b', message: 'old', time: 1 };
  assert.deepEqual(
    withStashes(log, [old]).map((r) => r.sha),
    ['d', 's2', 'b', 'a'],
  );
  assert.equal(withStashes(log, [old])[1].subject, 'old', 'the message when the stash has no name');
  // Between d and b by time.
  const mid = { sha: 's3', base: 'a', message: 'mid', time: b.time };
  assert.deepEqual(
    withStashes(log, [mid]).map((r) => r.sha),
    ['d', 's3', 'b', 'a'],
  );
});

test('withStashes: stashes whose base is not loaded are left out', () => {
  const log = [c('b', 'a'), c('a')];
  assert.deepEqual(
    withStashes(log, [{ sha: 's', base: 'elsewhere', message: 'x', time: 1 }]).map((r) => r.sha),
    ['b', 'a'],
  );
  assert.deepEqual(
    withStashes(log, undefined).map((r) => r.sha),
    ['b', 'a'],
  );
});

const branch = (name) => ({ local: { name }, remotes: [], tag: null, head: false });
const tag = (name) => ({ local: null, remotes: [], tag: { name }, head: false });

test('labelIds: a label stands for its branch, remote branches, tag and HEAD', () => {
  assert.deepEqual(
    labelIds({ local: { name: 'main' }, remotes: [{ name: 'origin/main' }], tag: { name: 'v1' }, head: true }),
    ['h:main', 'r:origin/main', 't:v1', 'HEAD'],
  );
  assert.deepEqual(labelIds({ remotes: [{ name: 'origin/x' }] }), ['r:origin/x']);
});

test('refOwners: a branch label runs down its first-parent line until another branch has it', () => {
  const log = [c('f', 'b'), c('m2', 'm1'), c('m1', 'b'), c('b', 'a'), c('a')];
  const labels = new Map([
    ['f', [branch('feature')]],
    ['m2', [branch('main')]],
  ]);
  const owners = refOwners(log, labels);
  assert.equal(owners.get('f').own[0].local.name, 'feature');
  assert.equal(owners.get('m1').inherited[0].local.name, 'main');
  // b is the first parent of both f and m1; f is newer, so feature reaches it first.
  assert.equal(owners.get('b').inherited[0].local.name, 'feature');
  assert.equal(owners.get('a').inherited[0].local.name, 'feature');
});

test('refOwners: a merge passes its labels to its first parent, not the merged branch', () => {
  const log = [c('m', 'a2', 'b1'), c('b1', 'a1'), c('a2', 'a1'), c('a1')];
  const owners = refOwners(log, new Map([['m', [branch('main')]]]));
  assert.equal(owners.get('a2').inherited[0].local.name, 'main');
  // b1 inherits too (it is the merge's second parent), but a1 is reached
  // through b1 first (newer row) as its first parent.
  assert.ok(owners.get('b1').inherited);
});

test('refOwners: tags do not pass down; a tagged commit passes on its branch', () => {
  const log = [c('t', 'b'), c('b', 'a'), c('a')];
  const tagged = refOwners(log, new Map([['t', [tag('v1')]]]));
  assert.equal(tagged.get('t').own[0].tag.name, 'v1');
  assert.equal(tagged.get('b').inherited, null);

  const both = refOwners(
    [c('top', 't'), c('t', 'a'), c('a')],
    new Map([
      ['top', [branch('main')]],
      ['t', [tag('v1')]],
    ]),
  );
  assert.equal(both.get('t').inherited[0].local.name, 'main');
  assert.equal(both.get('a').inherited[0].local.name, 'main');
});

test('ownedBy: a row belongs to the hovered label through its own or inherited labels', () => {
  const log = [c('top', 't'), c('t', 'a'), c('a')];
  const owners = refOwners(
    log,
    new Map([
      ['top', [branch('main')]],
      ['t', [tag('v1')]],
    ]),
  );
  const main = labelIds(branch('main'));
  const v1 = labelIds(tag('v1'));
  assert.equal(ownedBy(owners.get('top'), main), true);
  assert.equal(ownedBy(owners.get('a'), main), true);
  // A row with only tags counts as its branch's while a branch is hovered...
  assert.equal(ownedBy(owners.get('t'), main), true);
  assert.equal(ownedBy(owners.get('t'), v1), false);
  // ...and as the tag's while that tag is hovered.
  assert.equal(ownedBy(owners.get('t'), v1, true), true);
  assert.equal(ownedBy(owners.get('top'), v1, true), false);
  assert.equal(ownedBy(undefined, main), false);
});
