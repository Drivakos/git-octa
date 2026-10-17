// Which branches, tags and stashes the graph shows.
export default function graphViewActions(ctx) {
  const { pickRefs, setRefView, setSmartBranches } = ctx;
  return {
    // "Pin to Left": one branch's line in the graph's first column.
    togglePin: (ref) => setRefView((v) => ({ ...v, pinned: v.pinned === ref ? null : ref })),
    toggleHideTags: () => setRefView((v) => ({ ...v, hideTags: !v.hideTags })),
    toggleHideStashes: () => setRefView((v) => ({ ...v, hideStashes: !v.hideStashes })),
    // Hide, show or solo several branches at once (full ref names).
    hideRefs: (list, hide) =>
      pickRefs((v) => ({
        ...v,
        hide: hide ? [...new Set([...v.hide, ...list])] : v.hide.filter((r) => !list.includes(r)),
        solo: v.solo.filter((r) => !list.includes(r)),
      })),
    soloRefs: (list, solo) =>
      pickRefs((v) => ({
        ...v,
        hide: v.hide.filter((r) => !list.includes(r)),
        solo: solo ? [...new Set([...v.solo, ...list])] : v.solo.filter((r) => !list.includes(r)),
      })),
    // Hide / solo: the graph leaves branches out or shows only some.
    toggleHide: (ref) =>
      pickRefs((v) => ({
        hide: v.hide.includes(ref) ? v.hide.filter((r) => r !== ref) : [...v.hide, ref],
        solo: v.solo.filter((r) => r !== ref),
      })),
    toggleSolo: (ref) =>
      pickRefs((v) => ({
        hide: v.hide.filter((r) => r !== ref),
        solo: v.solo.includes(ref) ? v.solo.filter((r) => r !== ref) : [...v.solo, ref],
      })),
    showAllRefs: () => pickRefs(() => ({ hide: [], solo: [] })),
    toggleSmartBranches: () => setSmartBranches((on) => !on),
  };
}
