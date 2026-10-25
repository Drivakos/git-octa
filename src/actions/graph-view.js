// Which branches, tags and stashes the graph shows.
export default function graphViewActions(ctx) {
  const { pickRefs, setRefView, setAutoFocusBranches } = ctx;
  return {
    // "Pin to Left": one branch's line in the graph's first column.
    togglePin: (ref) => setRefView((v) => ({ ...v, pinned: v.pinned === ref ? null : ref })),
    toggleHideTags: () => setRefView((v) => ({ ...v, hideTags: !v.hideTags })),
    toggleHideStashes: () => setRefView((v) => ({ ...v, hideStashes: !v.hideStashes })),
    // Hide, show or focus several branches at once (full ref names).
    hideRefs: (list, hide) =>
      pickRefs((v) => ({
        ...v,
        hide: hide ? [...new Set([...v.hide, ...list])] : v.hide.filter((r) => !list.includes(r)),
        focus: v.focus.filter((r) => !list.includes(r)),
      })),
    focusRefs: (list, focus) =>
      pickRefs((v) => ({
        ...v,
        hide: v.hide.filter((r) => !list.includes(r)),
        focus: focus ? [...new Set([...v.focus, ...list])] : v.focus.filter((r) => !list.includes(r)),
      })),
    // Hide / focus: the graph leaves branches out or shows only some.
    toggleHide: (ref) =>
      pickRefs((v) => ({
        hide: v.hide.includes(ref) ? v.hide.filter((r) => r !== ref) : [...v.hide, ref],
        focus: v.focus.filter((r) => r !== ref),
      })),
    toggleFocus: (ref) =>
      pickRefs((v) => ({
        hide: v.hide.filter((r) => r !== ref),
        focus: v.focus.includes(ref) ? v.focus.filter((r) => r !== ref) : [...v.focus, ref],
      })),
    showAllRefs: () => pickRefs(() => ({ hide: [], focus: [] })),
    toggleAutoFocusBranches: () => setAutoFocusBranches((on) => !on),
  };
}
