import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import { load, save } from '../storage.js';

let tabSeq = 0;
const newTab = (path = null) => ({ id: `t${++tabSeq}`, path, name: path ? path.split('/').pop() : null });

function initialTabs() {
  const saved = load('rememberTabs', true) ? load('tabs', null) : null;
  const tabs = Array.isArray(saved?.paths) && saved.paths.length ? saved.paths.map((p) => newTab(p)) : [newTab()];
  const active = tabs[Math.min(Math.max(saved?.active ?? 0, 0), tabs.length - 1)].id;
  return { tabs, active };
}

// The repository tabs. With rememberTabs on they are saved and restored.
export default function useTabs(rememberTabs) {
  const [{ tabs, active: activeId }, setTabState] = useState(initialTabs);
  // Paths of closed tabs, most recent last (Ctrl+Shift+T reopens).
  const closedTabs = useRef([]);
  const activeTab = tabs.find((t) => t.id === activeId) ?? tabs[0];
  useEffect(() => {
    if (rememberTabs)
      save('tabs', {
        paths: tabs.filter((t) => t.path).map((t) => t.path),
        active: Math.max(
          0,
          tabs.filter((t) => t.path).findIndex((t) => t.id === activeId),
        ),
      });
  }, [tabs, activeId, rememberTabs]);

  const activate = (id) => setTabState((s) => ({ ...s, active: id }));
  const addTab = () => {
    const t = newTab();
    setTabState((s) => ({ tabs: [...s.tabs, t], active: t.id }));
  };
  const closeTab = (id) => {
    const tab = tabs.find((t) => t.id === id);
    if (tab?.path) closedTabs.current = [...closedTabs.current.filter((p) => p !== tab.path), tab.path].slice(-20);
    if (tab?.path && !tabs.some((t) => t.id !== id && t.path === tab.path)) api.closeRepo(tab.path).catch(() => {});
    setTabState((s) => {
      const idx = s.tabs.findIndex((t) => t.id === id);
      let next = s.tabs.filter((t) => t.id !== id);
      if (!next.length) next = [newTab()];
      const active = s.active === id ? next[Math.max(0, idx - 1)].id : s.active;
      return { tabs: next, active };
    });
  };

  // "Close other tabs" / "Close tabs to the right".
  const closeTabs = (ids) => {
    const gone = tabs.filter((t) => ids.includes(t.id));
    for (const t of gone.filter((x) => x.path))
      closedTabs.current = [...closedTabs.current.filter((p) => p !== t.path), t.path].slice(-20);
    for (const t of gone)
      if (t.path && !tabs.some((x) => !ids.includes(x.id) && x.path === t.path)) api.closeRepo(t.path).catch(() => {});
    setTabState((s) => {
      let next = s.tabs.filter((t) => !ids.includes(t.id));
      if (!next.length) next = [newTab()];
      return { tabs: next, active: next.some((t) => t.id === s.active) ? s.active : next[next.length - 1].id };
    });
  };
  // Empties the tabs showing `path` (its repository failed to open).
  const clearRepo = useCallback(
    (path) =>
      setTabState((s) => ({
        ...s,
        tabs: s.tabs.map((t) => (t.path === path ? { ...t, path: null, name: null } : t)),
      })),
    [],
  );

  // Show a repository: switch to its tab if open, fill the current tab if it
  // is empty, otherwise open it in a new tab.
  const showRepo = (r) => {
    setTabState((s) => {
      const existing = s.tabs.find((t) => t.path === r.path);
      if (existing) return { ...s, active: existing.id };
      const current = s.tabs.find((t) => t.id === s.active);
      if (current && !current.path) {
        return { ...s, tabs: s.tabs.map((t) => (t.id === s.active ? { ...t, path: r.path, name: r.name } : t)) };
      }
      const t = { ...newTab(r.path), name: r.name };
      return { tabs: [...s.tabs, t], active: t.id };
    });
  };

  return { tabs, activeTab, closedTabs, activate, addTab, closeTab, closeTabs, showRepo, clearRepo };
}
