// Tab groups, like a browser's: a named, colored run of adjacent tabs that
// can be collapsed into its label. These functions take and return the tab
// state { tabs, groups, active }; a tab names its group in `group`.
//
// The tabs of a group are always next to each other.

// In the order the group editor shows them.
export const GROUP_COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];

let groupSeq = 0;
export const newGroupId = () => `g${++groupSeq}`;

// A new group gets the least used color, grey last.
export function nextColor(groups) {
  const order = [...GROUP_COLORS.slice(1), GROUP_COLORS[0]];
  const uses = (c) => groups.filter((g) => g.color === c).length;
  return order.reduce((best, c) => (uses(c) < uses(best) ? c : best));
}

const groupOf = (s, id) => s.groups.find((g) => g.id === id);
export const isHidden = (s, t) => Boolean(t.group && groupOf(s, t.group)?.collapsed);

// Moves the tabs `ids` (in their current order) to sit before `beforeId`,
// or at the end when it is null.
function moveBefore(tabs, ids, beforeId) {
  const moving = tabs.filter((t) => ids.includes(t.id));
  const rest = tabs.filter((t) => !ids.includes(t.id));
  const at = beforeId == null ? rest.length : rest.findIndex((t) => t.id === beforeId);
  return [...rest.slice(0, at), ...moving, ...rest.slice(at)];
}
// The id of the tab after the last tab of `group` (null at the end), ignoring `skip`.
function afterGroup(tabs, group, skip = []) {
  const rest = tabs.filter((t) => !skip.includes(t.id));
  const last = rest.findLastIndex((t) => t.group === group);
  return rest[last + 1]?.id ?? null;
}
const setGroup = (tabs, ids, group) => tabs.map((t) => (ids.includes(t.id) ? { ...t, group } : t));

// Drops groups without tabs, and opens the group of the active tab.
export function tidy(s) {
  const used = new Set(s.tabs.map((t) => t.group).filter(Boolean));
  const active = s.tabs.find((t) => t.id === s.active);
  const groups = s.groups
    .filter((g) => used.has(g.id))
    .map((g) => (g.collapsed && active?.group === g.id ? { ...g, collapsed: false } : g));
  return { ...s, groups };
}

// Puts the tabs `ids` in a new group, where the first of them is.
export function addToNewGroup(s, ids, group = { id: newGroupId(), title: '', color: nextColor(s.groups) }) {
  const first = s.tabs.find((t) => ids.includes(t.id));
  if (!first) return s;
  const g = { collapsed: false, ...group };
  const tabs = setGroup(moveBefore(s.tabs, ids, afterTab(s.tabs, first.id, ids)), ids, g.id);
  return tidy({ ...s, tabs, groups: [...s.groups, g] });
}
// The tab after `id` that isn't one of `ids` (null at the end).
function afterTab(tabs, id, ids) {
  const i = tabs.findIndex((t) => t.id === id);
  return tabs.slice(i + 1).find((t) => !ids.includes(t.id))?.id ?? null;
}

// Adds the tabs `ids` to the end of `group`.
export function addToGroup(s, ids, group) {
  if (!groupOf(s, group)) return s;
  const tabs = setGroup(moveBefore(s.tabs, ids, afterGroup(s.tabs, group, ids)), ids, group);
  return tidy({ ...s, tabs });
}

// Takes the tabs `ids` out of their groups; each goes right after its old group.
export function removeFromGroup(s, ids) {
  let tabs = s.tabs;
  for (const g of s.groups) {
    const leaving = tabs.filter((t) => t.group === g.id && ids.includes(t.id)).map((t) => t.id);
    if (!leaving.length) continue;
    tabs = setGroup(moveBefore(tabs, leaving, afterGroup(tabs, g.id, leaving)), leaving, null);
  }
  return tidy({ ...s, tabs });
}

export const ungroup = (s, group) =>
  tidy({ ...s, tabs: s.tabs.map((t) => (t.group === group ? { ...t, group: null } : t)) });

export const updateGroup = (s, group, changes) => ({
  ...s,
  groups: s.groups.map((g) => (g.id === group ? { ...g, ...changes } : g)),
});

// Collapsing the group of the active tab activates the nearest tab outside
// it, or `makeTab()` (added at the end) when every other tab is hidden.
export function setCollapsed(s, group, collapsed, makeTab) {
  let next = updateGroup(s, group, { collapsed });
  if (!collapsed || s.tabs.find((t) => t.id === s.active)?.group !== group) return next;
  const i = next.tabs.findIndex((t) => t.id === s.active);
  const visible = (t) => !isHidden(next, t);
  const target = next.tabs.slice(i + 1).find(visible) ?? next.tabs.slice(0, i).findLast(visible);
  if (target) return { ...next, active: target.id };
  const t = makeTab();
  return { ...next, tabs: [...next.tabs, t], active: t.id };
}

// The tab to activate when the active one closes: the nearest visible tab
// before it, else after it, else any.
export function neighbourOf(s, remaining, closedIndex) {
  const visible = (t) => !isHidden(s, t);
  const before = remaining.slice(0, closedIndex).findLast(visible);
  const after = remaining.slice(closedIndex).find(visible);
  return (before ?? after ?? remaining[Math.max(0, closedIndex - 1)]).id;
}

// Drag and drop: a tab dropped on another one goes before or after it and
// joins that tab's group (or leaves its own).
export function dropTab(s, id, targetId, after) {
  if (id === targetId) return s;
  const target = s.tabs.find((t) => t.id === targetId);
  if (!target) return s;
  const before = after ? afterTab(s.tabs, targetId, [id]) : targetId;
  return tidy({ ...s, tabs: setGroup(moveBefore(s.tabs, [id], before), [id], target.group ?? null) });
}
// A tab dropped on the middle of another: they share a group. An ungrouped
// target starts a new group (`group`), with the dropped tab right after it.
export function groupWith(s, id, targetId, group = { id: newGroupId(), title: '', color: nextColor(s.groups) }) {
  const target = s.tabs.find((t) => t.id === targetId);
  if (!target || id === targetId) return s;
  const placed = dropTab(s, id, targetId, true);
  return target.group ? placed : addToNewGroup(placed, [targetId, id], group);
}
// A tab dropped past the last tab: the end, in no group.
export const dropTabAtEnd = (s, id) => tidy({ ...s, tabs: setGroup(moveBefore(s.tabs, [id], null), [id], null) });

// A group label dropped on a tab: the whole group moves before or after it
// (or before or after that tab's group).
export function dropGroup(s, group, targetId, after) {
  const target = s.tabs.find((t) => t.id === targetId);
  if (!target || target.group === group) return s;
  const ids = s.tabs.filter((t) => t.group === group).map((t) => t.id);
  let before;
  if (target.group)
    before = after ? afterGroup(s.tabs, target.group, ids) : s.tabs.find((t) => t.group === target.group).id;
  else before = after ? afterTab(s.tabs, targetId, ids) : targetId;
  return { ...s, tabs: moveBefore(s.tabs, ids, before) };
}
export const dropGroupAtEnd = (s, group) => ({
  ...s,
  tabs: moveBefore(
    s.tabs,
    s.tabs.filter((t) => t.group === group).map((t) => t.id),
    null,
  ),
});

// Saved form: tabs with a repository, each with the index of its group.
export function serialize(s) {
  const tabs = s.tabs.filter((t) => t.path);
  const groups = s.groups.filter((g) => tabs.some((t) => t.group === g.id));
  return {
    paths: tabs.map((t) => t.path),
    tabGroups: tabs.map((t) => {
      const i = groups.findIndex((g) => g.id === t.group);
      return i < 0 ? null : i;
    }),
    groups: groups.map(({ title, color, collapsed }) => ({ title, color, collapsed })),
    active: Math.max(
      0,
      tabs.findIndex((t) => t.id === s.active),
    ),
  };
}

// The tab state from its saved form; `makeTab(path)` builds a tab.
export function deserialize(saved, makeTab) {
  const paths = Array.isArray(saved?.paths) ? saved.paths.filter((p) => typeof p === 'string') : [];
  if (!paths.length) {
    const t = makeTab(null);
    return { tabs: [t], groups: [], active: t.id };
  }
  const groups = (Array.isArray(saved.groups) ? saved.groups : []).map((g) => ({
    id: newGroupId(),
    title: typeof g?.title === 'string' ? g.title : '',
    color: GROUP_COLORS.includes(g?.color) ? g.color : 'grey',
    collapsed: Boolean(g?.collapsed),
  }));
  const tabs = paths.map((p, i) => ({ ...makeTab(p), group: groups[saved.tabGroups?.[i]]?.id ?? null }));
  // Keep each group's tabs together, where its first tab is.
  const order = [];
  for (const t of tabs)
    if (!order.includes(t)) order.push(...(t.group ? tabs.filter((x) => x.group === t.group) : [t]));
  const active = tabs[Math.min(Math.max(Number(saved.active) || 0, 0), tabs.length - 1)].id;
  return tidy({ tabs: order, groups, active });
}
