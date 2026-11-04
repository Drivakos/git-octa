import * as api from '../api.js';
import { PULL_MODES } from '../actions/remotes.js';

// Context menus for branches, tags, remotes, stashes and recovery points (left panel and graph labels).
export default function refMenus(ctx) {
  const {
    act,
    branchItems,
    commitOf,
    data,
    menus,
    openMenu,
    pullMode,
    refDropItems,
    refView,
    refs,
    resetItem,
    setMenu,
    setPullMode,
    status,
  } = ctx;
  return {
    local: (e, b) => openMenu(e, branchItems(b.name, b.sha, { current: b.current, worktree: b.worktree })),
    remoteBranch: (e, b) => openMenu(e, branchItems(b.name, b.sha, { remote: b })),
    remote: (e, r) =>
      openMenu(e, [
        { label: `Fetch ${r.name}`, onClick: () => act.fetchRemote(r.name) },
        { label: `Edit ${r.name}`, onClick: () => act.editRemote(r) },
        { label: 'Copy remote url', onClick: () => act.copy(r.url) },
        '-',
        { label: `Remove ${r.name}`, onClick: () => act.removeRemote(r.name), danger: true },
      ]),
    // The tag menu.
    tag: (e, t) => {
      const remotes = refs?.remotes.map((r) => r.name) ?? [];
      openMenu(e, [
        {
          label: `Checkout the commit at ${t.name}`,
          onClick: () => act.checkoutTag(t),
          disabled: t.sha === status?.oid && !status?.branch,
        },
        { label: 'Create branch here', onClick: () => act.createBranch(t.sha) },
        ...(t.annotated ? [] : [{ label: `Annotate ${t.name}`, onClick: () => act.annotateTag(t) }]),
        '-',
        remotes.length > 1
          ? {
              label: 'Push tag to remote',
              submenu: [
                ...remotes.map((r) => ({ label: r, onClick: () => act.pushTagTo(t.name, r) })),
                '-',
                { label: 'All remotes', onClick: () => act.pushTagAll(t.name) },
              ],
            }
          : {
              label: `Push ${t.name} to ${remotes[0] ?? 'remote'}`,
              onClick: () => act.pushTagTo(t.name, remotes[0]),
              disabled: !remotes.length,
            },
        '-',
        { label: `Delete ${t.name} locally`, onClick: () => act.deleteTag(t.name), danger: true },
        ...(remotes.length
          ? [
              {
                label: 'Delete tag from remote',
                submenu: [
                  ...remotes.map((r) => ({
                    label: `Delete ${t.name} from ${r}`,
                    onClick: () => act.deleteRemoteTag(t.name, r),
                    danger: true,
                  })),
                  ...(remotes.length > 1
                    ? [
                        '-',
                        {
                          label: `Delete ${t.name} from all remotes`,
                          onClick: () => act.deleteRemoteTag(t.name),
                          danger: true,
                        },
                      ]
                    : []),
                ],
              },
            ]
          : []),
        '-',
        { label: refView.hideTags ? 'Show all tags' : 'Hide all tags', onClick: act.toggleHideTags },
        { label: 'Copy tag name', onClick: () => act.copy(t.name) },
        { label: 'Copy commit SHA', onClick: () => act.copy(t.sha) },
      ]);
    },
    tagSection: (e) =>
      openMenu(e, [
        { label: refView.hideTags ? 'Show all tags' : 'Hide all tags', onClick: act.toggleHideTags },
        { label: 'Create tag at HEAD', onClick: () => act.createTag(), disabled: !status?.oid },
      ]),
    stashSection: (e) =>
      openMenu(e, [
        { label: refView.hideStashes ? 'Show all stashes' : 'Hide all stashes', onClick: act.toggleHideStashes },
      ]),
    // The Local header: hide or show every local branch at once.
    localSection: (e) => {
      const all = refs?.local.filter((b) => !b.current).map((b) => `refs/heads/${b.name}`) ?? [];
      const anyHidden = all.some((r) => refView.hide.includes(r));
      openMenu(e, [
        {
          label: 'Hide local branches',
          onClick: () => act.hideRefs(all, true),
          disabled: !all.length || all.every((r) => refView.hide.includes(r)),
        },
        { label: 'Show local branches', onClick: () => act.hideRefs(all, false), disabled: !anyHidden },
      ]);
    },
    // Several local branches picked in the left panel.
    locals: (e, list) => {
      const refsOf = list.map((b) => `refs/heads/${b.name}`);
      const allHidden = refsOf.every((r) => refView.hide.includes(r));
      const allFocused = refsOf.every((r) => refView.focus.includes(r));
      openMenu(e, [
        { label: `${list.length} branches selected`, disabled: true },
        '-',
        {
          label: allHidden ? `Show ${list.length} branches` : `Hide ${list.length} branches`,
          onClick: () =>
            act.hideRefs(
              refsOf.filter((r, i) => !list[i].current),
              !allHidden,
            ),
        },
        {
          label: allFocused ? `Stop focusing ${list.length} branches` : `Focus ${list.length} branches`,
          onClick: () => act.focusRefs(refsOf, !allFocused),
        },
        '-',
        {
          label: `Delete ${list.filter((b) => !b.current).length} local branches`,
          onClick: () => act.deleteBranches(list),
          danger: true,
          disabled: list.every((b) => b.current),
        },
        '-',
        { label: 'Copy branch names', onClick: () => act.copy(list.map((b) => b.name).join('\n')) },
      ]);
    },
    // A branch folder ("feature/") in the left panel.
    branchFolder: (e, folder, list) => {
      const n = list.filter((b) => !b.current).length;
      const refsOf = list.map((b) => `refs/heads/${b.name}`);
      const allHidden = refsOf.every((r, i) => list[i].current || refView.hide.includes(r));
      openMenu(e, [
        {
          label: allHidden ? `Show ${list.length} branches` : `Hide ${list.length} branches`,
          onClick: () =>
            act.hideRefs(
              refsOf.filter((r, i) => !list[i].current),
              !allHidden,
            ),
        },
        { label: `Focus ${list.length} branches`, onClick: () => act.focusRefs(refsOf, true) },
        '-',
        {
          label: n === 1 ? `Delete 1 branch in folder "${folder}"` : `Delete ${n} branches in folder "${folder}"`,
          onClick: () => act.deleteBranches(list, folder),
          danger: true,
          disabled: !n,
        },
      ]);
    },
    stash: (e, s) =>
      openMenu(e, [
        { label: 'Apply stash', onClick: () => act.stashApply(s) },
        { label: 'Pop stash', onClick: () => act.stashPop(s) },
        { label: 'Rename stash', onClick: () => act.stashRename(s) },
        '-',
        { label: 'Delete stash', onClick: () => act.stashDrop(s), danger: true },
      ]),
    // A reflog entry (left panel): the commit HEAD pointed at then.
    reflog: (e, r) =>
      openMenu(e, [
        { label: 'Checkout this commit', onClick: () => act.checkoutCommit(r.sha), disabled: r.sha === status?.oid },
        // A dialog, not the graph's inline name box: the commit may not be in the graph.
        { label: 'Create branch here', onClick: () => act.recoveryBranch(r.sha) },
        ...(status?.branch ? [resetItem(r.sha)] : []),
        ...(r.lost ? [] : [{ label: 'Show in graph', onClick: () => act.revealCommit(r.sha) }]),
        '-',
        { label: 'Copy commit SHA', onClick: () => act.copy(r.sha) },
      ]),
    recovery: (e, p) =>
      openMenu(e, [
        ...(p.head && p.branch && p.branch === status?.branch
          ? [{ label: `Put ${p.branch} back`, onClick: () => act.recoveryRollback(p) }]
          : []),
        { label: 'Restore all files', onClick: () => act.recoveryRestoreFiles(p) },
        ...(p.head
          ? [{ label: `Create branch at ${p.head.slice(0, 7)}`, onClick: () => act.recoveryBranch(p.head) }]
          : []),
        '-',
        { label: 'Delete recovery point', onClick: () => act.recoveryDelete(p), danger: true },
        { label: 'Clean up recovery points…', onClick: () => act.recoveryCleanUp() },
      ]),
    // The Recovery Points section's heading.
    recoverySection: (e) => openMenu(e, [{ label: 'Clean up recovery points…', onClick: () => act.recoveryCleanUp() }]),
    // A ref dropped onto another: the drag-and-drop menu.
    refDrop: async (e, from, to) => {
      const at = { x: e.clientX, y: e.clientY };
      const base = await api.git('mergeBase', to.sha, from.sha).catch(() => null);
      const items = refDropItems(from, to, base);
      if (items.length) setMenu({ ...at, items });
    },
    label: (e, l) => {
      if (l.local) return menus.local(e, l.local);
      if (l.remotes.length) return menus.remoteBranch(e, l.remotes[0]);
      if (l.tag) return menus.tag(e, l.tag);
      if (l.head && status?.oid) return menus.commit(e, commitOf(status.oid));
      return undefined;
    },
    pull: (e) => {
      const r = e.currentTarget.closest('.tool').getBoundingClientRect();
      setMenu({
        x: r.left,
        y: r.bottom + 4,
        items: [
          { label: 'Fetch All', onClick: act.fetch },
          ...(status?.shallow ? [{ label: 'Fetch full history (unshallow)', onClick: act.unshallow }] : []),
          ...(data?.lfs?.patterns.length ? [{ label: 'Pull LFS files', onClick: act.lfsPull }] : []),
          '-',
          ...Object.entries(PULL_MODES).map(([mode, label]) => ({
            label: `${mode === pullMode ? '✓ ' : ' '}${label}`,
            disabled: !!status?.oid && !status.branch,
            onClick: () => {
              setPullMode(mode);
              act.pull(mode);
            },
          })),
        ],
      });
    },
  };
}
