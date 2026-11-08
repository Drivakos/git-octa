import { useCallback, useRef, useState } from 'react';
import { graphSelection, panelFile } from '../selection.js';

// What the graph has selected (the WIP row, a commit, several commits, a
// stash, a pull request...), the diff open in the middle, the file the arrow
// keys are on in the details panel, and the row the graph scrolls to.
export default function useSelection() {
  const [selection, setSelection] = useState({ type: 'wip' });
  const [diff, setDiff] = useState(null);
  // → from the graph puts the arrow keys on the selected commit's files:
  // { selection, key }, for as long as that selection lasts.
  const [fileCursor, setFileCursor] = useState(null);
  // The row to scroll to: { sha, n } (n makes the same commit scroll again).
  const [focus, setFocus] = useState(null);
  // Where a Shift+click range in the graph starts.
  const anchorRef = useRef(null);

  // A repository opening starts on the WIP row with no diff open.
  const resetView = useCallback(() => {
    setSelection({ type: 'wip' });
    setDiff(null);
  }, []);

  const selectSha = (sha) => {
    setSelection({ type: 'commit', sha });
    setFocus({ sha, n: Date.now() });
    setDiff(null);
  };

  // A click in the graph (selection.js); `log`: the loaded commits.
  const selectFromGraph = (clicked, e, log) => {
    setDiff(null);
    const next = graphSelection(selection, clicked, e, log, anchorRef.current);
    anchorRef.current = next.anchor;
    setSelection(next.selection);
  };

  const { panelDiff, fileKey } = panelFile(diff, selection, fileCursor);

  return {
    selection,
    setSelection,
    diff,
    setDiff,
    setFileCursor,
    focus,
    setFocus,
    resetView,
    selectSha,
    selectFromGraph,
    panelDiff,
    fileKey,
  };
}
