// What is selected in the graph and which file the details panel is on,
// worked out without React, so the rules can be tested on their own.

// A click in the graph. Ctrl/Cmd+click adds or removes a commit, Shift+click
// selects the range from the anchor (the last commit clicked), and a plain
// click selects one commit (or the WIP row). `log`: the loaded commits, newest
// first; without them every click is a plain one.
// Returns the new selection and the new anchor.
export function graphSelection(selection, clicked, e, log, anchor) {
  if (clicked.type !== 'commit' || !log || !(e?.ctrlKey || e?.metaKey || e?.shiftKey))
    return { selection: clicked, anchor: clicked.sha ?? null };
  const order = new Map(log.map((c, i) => [c.sha, i]));
  const current = selection.type === 'commit' ? [selection.sha] : selection.type === 'commits' ? selection.shas : [];
  let shas;
  let nextAnchor = anchor;
  if (e.shiftKey && order.has(anchor)) {
    const [a, b] = [order.get(anchor), order.get(clicked.sha)].sort((x, y) => x - y);
    shas = log.slice(a, b + 1).map((c) => c.sha);
  } else {
    shas = current.includes(clicked.sha) ? current.filter((x) => x !== clicked.sha) : [...current, clicked.sha];
    nextAnchor = clicked.sha;
  }
  shas = shas.filter((x) => order.has(x)).sort((x, y) => order.get(x) - order.get(y));
  return {
    selection:
      shas.length > 1 ? { type: 'commits', shas } : shas.length ? { type: 'commit', sha: shas[0] } : { type: 'wip' },
    anchor: nextAnchor,
  };
}

// The file the arrow keys are on in the details panel (the commit's files or
// the WIP's): the open diff's, when it belongs to what is selected, or the one
// → picked (`cursor`, while that selection lasts). Its key is the path, or for
// WIP files the mode and the path, as WipPanel's navRef keys them.
// Returns { panelDiff, fileKey }; either may be null.
export function panelFile(diff, selection, cursor) {
  const panelDiff =
    diff?.kind === 'commit'
      ? selection.sha && diff.sha === selection.sha
        ? diff
        : null
      : diff?.kind === 'wip' && selection.type === 'wip'
        ? diff
        : diff?.kind === 'compare' && selection.type === 'recovery' && diff.sha === selection.sha
          ? diff
          : null;
  const fileKey = panelDiff
    ? panelDiff.kind === 'wip'
      ? `${panelDiff.mode}:${panelDiff.path}`
      : panelDiff.path
    : cursor?.selection === selection
      ? cursor.key
      : null;
  return { panelDiff, fileKey };
}
