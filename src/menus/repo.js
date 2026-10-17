import { COMPACT_COLUMNS, DEFAULT_COLUMNS } from '../components/Graph.jsx';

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
    smartBranches,
    tabs,
  } = ctx;
  return {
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
        { label: 'Update Gitflow Config…', onClick: act.gitflowInit },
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
          label: 'Discard Submodule Changes',
          onClick: () => act.submoduleReset({ path: m.path, name: m.path }),
          disabled: m.state === 'uninitialized',
        },
        {
          label: 'Delete this submodule',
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
              { label: 'Open worktree in new tab', onClick: () => openInNewTab([w.path]) },
            ]),
        { label: 'Copy path', onClick: () => act.copy(w.path) },
        ...(w.main
          ? []
          : [
              '-',
              w.locked
                ? { label: 'Unlock this worktree', onClick: () => act.unlockWorktree(w) }
                : { label: 'Lock this worktree', onClick: () => act.lockWorktree(w) },
              ...(w.prunable ? [{ label: 'Prune worktrees', onClick: act.pruneWorktrees }] : []),
              '-',
              { label: 'Remove worktree', onClick: () => act.removeWorktree(w), danger: true },
              ...(w.branch
                ? [
                    {
                      label: 'Remove worktree and delete branch',
                      onClick: () => act.removeWorktree(w, 'local'),
                      danger: true,
                    },
                  ]
                : []),
              ...(w.branch && upstream
                ? [
                    {
                      label: 'Remove worktree and delete branch (local and remote)',
                      onClick: () => act.removeWorktree(w, 'remote'),
                      danger: true,
                    },
                  ]
                : []),
            ]),
      ]);
    },
    // The repository picker: Favorites (Ctrl+Alt+1…9), Recently
    // opened, and "View all repositories" (the dashboard, in a new tab).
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
        { label: 'View all repositories', onClick: addTab },
        '-',
        { label: 'Open repository…', onClick: repoActions.open },
        { label: 'Clone repository…', onClick: repoActions.clone },
        { label: 'Init repository…', onClick: repoActions.init },
        '-',
        { label: data?.gitflow?.initialized ? 'Gitflow settings…' : 'Initialize Gitflow…', onClick: act.gitflowInit },
        {
          label: data?.sparse?.enabled ? 'Edit sparse checkout paths…' : 'Enable sparse checkout…',
          onClick: act.sparseEdit,
        },
        '-',
        { label: 'Open in external editor', onClick: act.openRepoInEditor },
        { label: 'Copy repository path', onClick: () => act.copy(repoPath) },
      ]),
    columns: (e) =>
      menuBelow(e, [
        ...[
          ['refs', 'Branch / Tag'],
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
          label: `${columns.compactGraph ? '✓ ' : ' '}Compact Graph Column`,
          onClick: () => setColumns((c) => ({ ...c, compactGraph: !c.compactGraph })),
        },
        { label: `${smartBranches ? '✓ ' : ' '}Smart Branch Visibility`, onClick: act.toggleSmartBranches },
        '-',
        { label: 'Reset columns to default layout', onClick: () => setColumns({ ...DEFAULT_COLUMNS }) },
        { label: 'Reset columns to compact layout', onClick: () => setColumns({ ...COMPACT_COLUMNS }) },
      ]),
  };
}
