import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import { load, save } from '../storage.js';
import * as G from '../tabgroups.js';

let tabSeq = 0;
const newTab = (path = null) => ({
  id: `t${++tabSeq}`,
  path,
  name: path ? path.split('/').pop() : null,
  group: null,
});

const initialTabs = () => G.deserialize(load('rememberTabs', true) ? load('tabs', null) : null, newTab);

// The repository tabs and their groups. With rememberTabs on they are saved and restored.
export default function useTabs(rememberTabs) {
  const [state, setState] = useState(initialTabs);
  const { tabs, groups, active: activeId } = state;
  // Paths of closed tabs, most recent last (Ctrl+Shift+T reopens).
  const closedTabs = useRef([]);
  const activeTab = tabs.find((t) => t.id === activeId) ?? tabs[0];
  useEffect(() => {
    if (rememberTabs) save('tabs', G.serialize(state));
  }, [state, rememberTabs]);

  // Activating a tab in a collapsed group opens the group.
  const activate = (id) => setState((s) => G.tidy({ ...s, active: id }));
  const addTab = () => {
    const t = newTab();
    setState((s) => ({ ...s, tabs: [...s.tabs, t], active: t.id }));
  };

  const remember = (gone) => {
    for (const t of gone.filter((x) => x.path))
      closedTabs.current = [...closedTabs.current.filter((p) => p !== t.path), t.path].slice(-20);
  };
  // "Close tab", "Close other tabs", "Close tabs to the right", "Close group".
  const closeTabs = (ids) => {
    const gone = tabs.filter((t) => ids.includes(t.id));
    remember(gone);
    for (const t of gone)
      if (t.path && !tabs.some((x) => !ids.includes(x.id) && x.path === t.path)) api.closeRepo(t.path).catch(() => {});
    setState((s) => {
      const idx = s.tabs.findIndex((t) => t.id === s.active);
      let next = s.tabs.filter((t) => !ids.includes(t.id));
      if (!next.length) next = [newTab()];
      const active = next.some((t) => t.id === s.active)
        ? s.active
        : G.neighbourOf(s, next, s.tabs.slice(0, idx).filter((t) => !ids.includes(t.id)).length);
      return G.tidy({ ...s, tabs: next, active });
    });
  };
  const closeTab = (id) => closeTabs([id]);

  // Empties the tabs showing `path` (its repository failed to open).
  const clearRepo = useCallback(
    (path) =>
      setState((s) => ({
        ...s,
        tabs: s.tabs.map((t) => (t.path === path ? { ...t, path: null, name: null } : t)),
      })),
    [],
  );

  // Show a repository: switch to its tab if open, fill the current tab if it
  // is empty, otherwise open it in a new tab.
  const showRepo = (r) => {
    setState((s) => {
      const existing = s.tabs.find((t) => t.path === r.path);
      if (existing) return G.tidy({ ...s, active: existing.id });
      const current = s.tabs.find((t) => t.id === s.active);
      if (current && !current.path) {
        return { ...s, tabs: s.tabs.map((t) => (t.id === s.active ? { ...t, path: r.path, name: r.name } : t)) };
      }
      const t = { ...newTab(r.path), name: r.name };
      return { ...s, tabs: [...s.tabs, t], active: t.id };
    });
  };

  // --- groups ---
  const update =
    (fn) =>
    (...args) =>
      setState((s) => fn(s, ...args));
  const groupActions = {
    // Returns the new group.
    addToNewGroup: (ids) => {
      const group = { id: G.newGroupId(), title: '', color: G.nextColor(groups), collapsed: false };
      setState((s) => G.addToNewGroup(s, ids, group));
      return group;
    },
    addToGroup: update(G.addToGroup),
    removeFromGroup: update(G.removeFromGroup),
    ungroup: update(G.ungroup),
    updateGroup: update(G.updateGroup),
    toggleGroup: (group) =>
      setState((s) => G.setCollapsed(s, group, !s.groups.find((g) => g.id === group)?.collapsed, newTab)),
    closeGroup: (group) => closeTabs(tabs.filter((t) => t.group === group).map((t) => t.id)),
    newTabInGroup: (group) => {
      const t = newTab();
      setState((s) => G.addToGroup({ ...s, tabs: [...s.tabs, t], active: t.id }, [t.id], group));
    },
    dropTab: update(G.dropTab),
    // Returns the new group, if the target had none.
    groupWith: (id, target) => {
      const group = tabs.find((t) => t.id === target)?.group
        ? null
        : { id: G.newGroupId(), title: '', color: G.nextColor(groups), collapsed: false };
      setState((s) => G.groupWith(s, id, target, group ?? undefined));
      return group;
    },
    dropTabAtEnd: update(G.dropTabAtEnd),
    dropGroup: update(G.dropGroup),
    dropGroupAtEnd: update(G.dropGroupAtEnd),
  };
  // Tabs not hidden in a collapsed group (Ctrl+Tab and Ctrl+1…9 move through these).
  const visibleTabs = tabs.filter((t) => t.id === activeTab.id || !G.isHidden(state, t));

  return {
    tabs,
    groups,
    visibleTabs,
    activeTab,
    closedTabs,
    activate,
    addTab,
    closeTab,
    closeTabs,
    showRepo,
    clearRepo,
    ...groupActions,
  };
}
