// Tab groups: grouping, ungrouping, collapsing, drag and drop and the saved
// form, on plain tab state (no app).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as G from '../../src/tabgroups.js';

let seq = 0;
const makeTab = (path = null) => ({ id: `t${++seq}`, path, name: path?.split('/').pop() ?? null, group: null });
// Tabs named a…z by path; `active` is a path.
const state = (paths, active = paths[0]) => {
  const tabs = paths.map((p) => makeTab(p));
  return { tabs, groups: [], active: tabs.find((t) => t.path === active).id };
};
const id = (s, path) => s.tabs.find((t) => t.path === path).id;
const order = (s) => s.tabs.map((t) => t.path).join(' ');
const members = (s, g) =>
  s.tabs
    .filter((t) => t.group === g)
    .map((t) => t.path)
    .join(' ');
const grouped = (s, paths, title = 'G') => {
  const g = { id: G.newGroupId(), title, color: G.nextColor(s.groups) };
  return [
    G.addToNewGroup(
      s,
      paths.map((p) => id(s, p)),
      g,
    ),
    g.id,
  ];
};

test('a new group gathers its tabs where the first one is', () => {
  const [s, g] = grouped(state(['a', 'b', 'c', 'd']), ['b', 'd']);
  assert.equal(order(s), 'a b d c');
  assert.equal(members(s, g), 'b d');
  assert.equal(s.groups[0].collapsed, false);
});

test('new groups take the least used colour, grey last', () => {
  let s = state(['a', 'b', 'c']);
  [s] = grouped(s, ['a']);
  [s] = grouped(s, ['b']);
  assert.deepEqual(
    s.groups.map((g) => g.color),
    ['blue', 'red'],
  );
  assert.equal(G.nextColor(G.GROUP_COLORS.slice(1).map((color) => ({ color }))), 'grey');
});

test('adding to a group moves the tab to its end; removing puts it right after the group', () => {
  let [s, g] = grouped(state(['a', 'b', 'c', 'd']), ['a', 'b']);
  s = G.addToGroup(s, [id(s, 'd')], g);
  assert.equal(order(s), 'a b d c');
  assert.equal(members(s, g), 'a b d');
  s = G.removeFromGroup(s, [id(s, 'a')]);
  assert.equal(order(s), 'b d a c');
  assert.equal(members(s, g), 'b d');
});

test('a group whose last tab leaves is removed', () => {
  let [s] = grouped(state(['a', 'b']), ['a']);
  let g;
  s = G.removeFromGroup(s, [id(s, 'a')]);
  assert.deepEqual(s.groups, []);
  [s, g] = grouped(s, ['b']);
  s = G.ungroup(s, g);
  assert.deepEqual(s.groups, []);
  assert.ok(s.tabs.every((t) => t.group === null));
});

test('collapsing the active tab’s group activates the nearest tab outside it', () => {
  let [s, g] = grouped(state(['a', 'b', 'c'], 'b'), ['a', 'b']);
  s = G.setCollapsed(s, g, true, makeTab);
  assert.equal(s.active, id(s, 'c'));
  assert.ok(G.isHidden(s, s.tabs[0]));
  // Activating a hidden tab opens its group.
  s = G.tidy({ ...s, active: id(s, 'a') });
  assert.equal(s.groups[0].collapsed, false);
});

test('collapsing the only visible tabs opens a new tab', () => {
  let [s, g] = grouped(state(['a', 'b']), ['a', 'b']);
  s = G.setCollapsed(s, g, true, makeTab);
  assert.equal(s.tabs.length, 3);
  assert.equal(s.active, s.tabs[2].id);
  assert.equal(s.tabs[2].group, null);
});

test('closing the active tab prefers a visible neighbour', () => {
  let [s, g] = grouped(state(['a', 'b', 'c'], 'c'), ['a', 'b']);
  s = G.updateGroup(s, g, { collapsed: true });
  const remaining = s.tabs.filter((t) => t.path !== 'c');
  // Every remaining tab is hidden: falls back to the one before.
  assert.equal(G.neighbourOf(s, remaining, 2), id(s, 'b'));
  s = G.updateGroup(s, g, { collapsed: false });
  assert.equal(G.neighbourOf(s, remaining, 2), id(s, 'b'));
});

test('a dropped tab joins the group of the tab it lands on, or leaves its own', () => {
  let [s, g] = grouped(state(['a', 'b', 'c', 'd']), ['b', 'c']);
  s = G.dropTab(s, id(s, 'a'), id(s, 'c'), true);
  assert.equal(order(s), 'b c a d');
  assert.equal(members(s, g), 'b c a');
  s = G.dropTab(s, id(s, 'b'), id(s, 'd'), false);
  assert.equal(order(s), 'c a b d');
  assert.equal(members(s, g), 'c a');
  s = G.dropTabAtEnd(s, id(s, 'c'));
  assert.equal(order(s), 'a b d c');
  assert.equal(members(s, g), 'a');
});

test('a tab dropped on the middle of another groups them', () => {
  let s = state(['a', 'b', 'c', 'd']);
  s = G.groupWith(s, id(s, 'd'), id(s, 'b'));
  assert.equal(order(s), 'a b d c');
  const g = s.groups[0].id;
  assert.equal(members(s, g), 'b d');
  // On a grouped tab: joins that group, right after it.
  s = G.groupWith(s, id(s, 'a'), id(s, 'b'));
  assert.equal(order(s), 'b a d c');
  assert.equal(members(s, g), 'b a d');
  assert.equal(s.groups.length, 1);
  // The last tab of a group dropped on an ungrouped tab: a new group, the old one is gone.
  s = G.removeFromGroup(s, [id(s, 'a'), id(s, 'd')]);
  s = G.groupWith(s, id(s, 'b'), id(s, 'c'));
  assert.deepEqual(
    s.groups.map((x) => members(s, x.id)),
    ['c b'],
  );
});

test('a dropped group label moves the whole group, around other groups too', () => {
  let s = state(['a', 'b', 'c', 'd', 'e']);
  let g1, g2;
  [s, g1] = grouped(s, ['a', 'b'], 'one');
  [s, g2] = grouped(s, ['d', 'e'], 'two');
  s = G.dropGroup(s, g1, id(s, 'e'), false);
  assert.equal(order(s), 'c a b d e');
  s = G.dropGroup(s, g2, id(s, 'c'), false);
  assert.equal(order(s), 'd e c a b');
  s = G.dropGroupAtEnd(s, g2);
  assert.equal(order(s), 'c a b d e');
  assert.equal(members(s, g1), 'a b');
  assert.equal(members(s, g2), 'd e');
});

test('groups survive saving and loading; empty tabs are not saved', () => {
  let s = state(['/r/a', '/r/b', '/r/c'], '/r/c');
  let g;
  [s, g] = grouped(s, ['/r/a', '/r/c'], 'Work');
  s = G.updateGroup(s, g, { color: 'green', collapsed: true });
  s = { ...s, tabs: [...s.tabs, makeTab(null)] };
  const saved = JSON.parse(JSON.stringify(G.serialize(s)));
  assert.deepEqual(saved.paths, ['/r/a', '/r/c', '/r/b']);
  assert.deepEqual(saved.groups, [{ title: 'Work', color: 'green', collapsed: true }]);
  const back = G.deserialize(saved, makeTab);
  assert.equal(order(back), '/r/a /r/c /r/b');
  assert.equal(back.groups[0].title, 'Work');
  assert.equal(back.groups[0].color, 'green');
  assert.equal(members(back, back.groups[0].id), '/r/a /r/c');
  // The saved active tab (/r/c) is in the collapsed group, so it opens.
  assert.equal(back.active, id(back, '/r/c'));
  assert.equal(back.groups[0].collapsed, false);
});

test('older saved tabs (paths only) and bad data still load', () => {
  const old = G.deserialize({ paths: ['/r/a', '/r/b'], active: 1 }, makeTab);
  assert.equal(order(old), '/r/a /r/b');
  assert.deepEqual(old.groups, []);
  assert.equal(old.active, id(old, '/r/b'));
  const bad = G.deserialize({ paths: ['/r/a'], tabGroups: [3], groups: [{ color: 'nope' }] }, makeTab);
  assert.equal(bad.tabs[0].group, null);
  assert.deepEqual(bad.groups, []);
  const none = G.deserialize(null, makeTab);
  assert.equal(none.tabs.length, 1);
  assert.equal(none.tabs[0].path, null);
});
