import { createElement } from 'react';
import { COMPACT_COLUMNS, DEFAULT_COLUMNS } from '../components/Graph.jsx';
import { TabGroupEditor } from '../components/TabBar.jsx';

// Context menus for tabs, the repository, graph columns, Gitflow, submodules and worktrees.
export default function repoMenus(ctx) {
  const {
    act,
    addTab,
    aliasOf,
    closeTab,
    closeTabs,
    closedTabs,
    columns,
    data,
    favorites,
    menuBelow,
    openInNewTab,
    openMenu,
    openPath,
    recent,
    refs,
    renameTab,
    reopenTab,
    repoActions,
    repoPath,
    setColumns,
    setMenu,
    autoFocusBranches,
    tabState,
    tabs,
  } = ctx;
  const { groups } = tabState;
  const groupName = (g) => g.title || `Unnamed ${g.color} group`;
  // The group editor: name, color, and the group's actions, below its label.
  const editGroup = (g, rect) =>
    setMenu({
      x: rect.left,
      y: rect.bottom + 4,
      header: (onClose) =>
        createElement(TabGroupEditor, {
          group: g,
          onChange: (changes) => tabState.updateGroup(g.id, changes),
          onDone: onClose,
        }),
      items: [
        '-',
        { label: 'New tab in group', onClick: () => tabState.newTabInGroup(g.id) },
        { label: g.collapsed ? 'Expand group' : 'Collapse group', onClick: () => tabState.toggleGroup(g.id) },
        { label: 'Ungroup', onClick: () => tabState.ungroup(g.id) },
        { label: 'Close group', onClick: () => tabState.closeGroup(g.id), danger: true },
      ],
    });
  // A new group opens its editor, so it can be named right away.
  const newGroup = (ids) => editNewGroup(tabState.addToNewGroup(ids));
  const editNewGroup = (g) =>
    window.requestAnimationFrame(() => {
      const el = window.document.querySelector(`.tab-group[data-group="${g.id}"]`);
      if (el) editGroup(g, el.getBoundingClientRect());
    });
  return {
    // A tab dropped on the middle of another (drag and drop).
    groupTabs: (id, target) => {
      const g = tabState.groupWith(id, target);
      if (g) editNewGroup(g);
    },
    // A tab group's label.
    tabGroup: (e, g) => {
      e.preventDefault();
      editGroup(g, e.currentTarget.getBoundingClientRect());
    },
    // A repository tab (the tab menu).
    tab: (e, t) => {
      const i = tabs.findIndex((x) => x.id === t.id);
      openMenu(e, [
        { label: 'Close tab', onClick: () => closeTab(t.id) },
        {
          label: 'Close other tabs',
          onClick: () => closeTabs(tabs.filter((x) => x.id !== t.id).map((x) => x.id)),
          disabled: tabs.length < 2,
        },
        {
          label: 'Close tabs to the right',
          onClick: () => closeTabs(tabs.slice(i + 1).map((x) => x.id)),
          disabled: i === tabs.length - 1,
        },
        '-',
        groups.some((g) => g.id !== t.group)
          ? {
              label: 'Add tab to group',
              submenu: [
                { label: 'New group', onClick: () => newGroup([t.id]) },
                '-',
                ...groups
                  .filter((g) => g.id !== t.group)
                  .map((g) => ({ label: groupName(g), onClick: () => tabState.addToGroup([t.id], g.id) })),
              ],
            }
          : { label: 'Add tab to new group', onClick: () => newGroup([t.id]) },
        ...(t.group ? [{ label: 'Remove from group', onClick: () => tabState.removeFromGroup([t.id]) }] : []),
        '-',
        { label: 'Rename tab', onClick: () => renameTab(t), disabled: !t.path },
        { label: 'Reopen Closed Tab', onClick: reopenTab, disabled: !closedTabs.current.length, keys: 'Ctrl+Shift+T' },
        '-',
        { label: 'New tab', onClick: addTab, keys: 'Ctrl+T' },
        ...(t.path ? [{ label: 'Copy repository path', onClick: () => act.copy(t.path) }] : []),
      ]);
    },
    gitflow: (e) =>
      openMenu(e, [
        { label: 'Start Feature', onClick: () => act.gitflowStart('feature') },
        { label: 'Start Release', onClick: () => act.gitflowStart('release') },
        { label: 'Start Hotfix', onClick: () => act.gitflowStart('hotfix') },
        { label: 'Start Support', onClick: () => act.gitflowStart('support') },
        '-',
        { label: 'Save Gitflow Settings…', onClick: act.gitflowInit },
      ]),
    submodule: (e, m) =>
      openMenu(e, [
        {
          label: m.state === 'uninitialized' ? 'Initialize and update' : 'Update to recorded commit',
          onClick: () => act.updateSubmodules([m.path]),
        },
        { label: 'Open submodule', onClick: () => act.openSubmodule(m.path), disabled: m.state === 'uninitialized' },
        { label: 'Edit Submodule', onClick: () => act.selectSubmodule(m.path) },
        {
          label: 'Discard Changes in Submodule',
          onClick: () => act.submoduleReset({ path: m.path, name: m.path }),
          disabled: m.state === 'uninitialized',
        },
        {
          label: 'Remove submodule',
          onClick: () => act.submoduleRemove({ path: m.path, name: m.path }),
          danger: true,
        },
        '-',
        { label: 'Update all submodules', onClick: () => act.updateSubmodules() },
        { label: 'Copy path', onClick: () => act.copy(m.path) },
      ]),
    worktree: (e, w) => {
      const upstream = w.branch && refs?.local.find((b) => b.name === w.branch)?.upstream;
      openMenu(e, [
        ...(w.prunable || w.path === repoPath
          ? []
          : [
              { label: 'Open worktree', onClick: () => act.openWorktree(w.path) },
              { label: 'Open in a new tab', onClick: () => openInNewTab([w.path]) },
            ]),
        ...(w.prunable ? [] : [{ label: 'Start a coding agent here…', onClick: () => act.agentInWorktree(w) }]),
        { label: 'Copy path', onClick: () => act.copy(w.path) },
        ...(w.main
          ? []
          : [
              '-',
              w.locked
                ? { label: 'Unlock worktree', onClick: () => act.unlockWorktree(w) }
                : { label: 'Lock worktree', onClick: () => act.lockWorktree(w) },
              ...(w.prunable ? [{ label: 'Prune worktrees', onClick: act.pruneWorktrees }] : []),
              '-',
              { label: 'Remove worktree', onClick: () => act.removeWorktree(w), danger: true },
              ...(w.branch
                ? [
                    {
                      label: 'Remove worktree and its branch',
                      onClick: () => act.removeWorktree(w, 'local'),
                      danger: true,
                    },
                  ]
                : []),
              ...(w.branch && upstream
                ? [
                    {
                      label: 'Remove worktree and its branch (local and remote)',
                      onClick: () => act.removeWorktree(w, 'remote'),
                      danger: true,
                    },
                  ]
                : []),
            ]),
      ]);
    },
    // The repository picker: Favorites (Ctrl+Alt+1…9), Recently
    // opened, and "All repositories" (the dashboard, in a new tab).
    repo: (e) =>
      menuBelow(e, [
        ...(favorites.length ? [{ label: 'Favorites', disabled: true }] : []),
        ...favorites.map((p, i) => ({
          label: `${p === repoPath ? '✓ ' : ''}${aliasOf(p)}`,
          onClick: () => openPath(p),
          keys: i < 9 ? `Ctrl+Alt+${i + 1}` : undefined,
          disabled: p === repoPath,
        })),
        ...(favorites.length ? ['-'] : []),
        ...(recent.some((p) => p !== repoPath && !favorites.includes(p))
          ? [{ label: 'Recently opened', disabled: true }]
          : []),
        ...recent
          .filter((p) => p !== repoPath && !favorites.includes(p))
          .slice(0, 10)
          .map((p) => ({ label: aliasOf(p), onClick: () => openPath(p) })),
        { label: 'All repositories', onClick: addTab },
        '-',
        { label: 'Open repository…', onClick: repoActions.open },
        { label: 'Clone repository…', onClick: repoActions.clone },
        { label: 'Init repository…', onClick: repoActions.init },
        '-',
        { label: data?.gitflow?.initialized ? 'Gitflow settings…' : 'Initialize Gitflow…', onClick: act.gitflowInit },
        {
          label: data?.sparse?.enabled ? 'Change sparse checkout paths…' : 'Enable sparse checkout…',
          onClick: act.sparseEdit,
        },
        '-',
        { label: 'Open in external editor', onClick: act.openRepoInEditor },
        { label: 'Copy repository path', onClick: () => act.copy(repoPath) },
      ]),
    columns: (e) =>
      menuBelow(e, [
        ...[
          ['refs', 'Refs'],
          ['graph', 'Graph'],
          ['message', 'Commit message'],
          ['author', 'Author'],
          ['changes', 'Changes'],
          ['date', 'Date / Time'],
          ['sha', 'SHA'],
        ].map(([key, label]) => ({
          label: `${{ ...DEFAULT_COLUMNS, ...columns }[key] ? '✓ ' : ' '}${label}`,
          onClick: () => setColumns((c) => ({ ...c, [key]: !{ ...DEFAULT_COLUMNS, ...c }[key] })),
        })),
        '-',
        {
          label: `${columns.compactGraph ? '✓ ' : ' '}Slim Graph Column`,
          onClick: () => setColumns((c) => ({ ...c, compactGraph: !c.compactGraph })),
        },
        { label: `${autoFocusBranches ? '✓ ' : ' '}Auto-Focus Branches`, onClick: act.toggleAutoFocusBranches },
        '-',
        { label: 'Restore default columns', onClick: () => setColumns({ ...DEFAULT_COLUMNS }) },
        { label: 'Switch to compact columns', onClick: () => setColumns({ ...COMPACT_COLUMNS }) },
      ]),
  };
}
