// Side-panel widths for the window's width.

// The graph keeps at least this much room when the side panels widen.
export const MIN_CENTER = 420;
// The left panel folded to its icon strip.
export const RAIL = 46;
// In a narrow window the side panels give way (right panel first, then the
// left one, which then shrinks to its icon strip) so the graph keeps room for
// commit messages. Only what's shown changes; the saved widths stay.
const FIT_CENTER = 540;
const RIGHT_MIN = 300;
const LEFT_MIN = 180;

/**
 * The widths to show the left and right panels at. `squeezed`: even at their
 * minimums they leave the graph too little room, so the left panel should fold.
 * @param {number} windowW
 * @param {number} left
 * @param {number} right
 * @param {{ leftCompact: boolean, rightHidden: boolean }} state
 */
export function fitPanels(windowW, left, right, { leftCompact, rightHidden }) {
  let l = leftCompact ? RAIL : left;
  let r = rightHidden ? 0 : right;
  let over = l + r + FIT_CENTER - windowW;
  const take = (have, min) => Math.max(0, Math.min(over, have - min));
  if (over > 0 && !rightHidden) {
    const d = take(r, RIGHT_MIN);
    r -= d;
    over -= d;
  }
  if (over > 0 && !leftCompact) {
    const d = take(l, LEFT_MIN);
    l -= d;
    over -= d;
  }
  return { left: l, right: r, squeezed: over > 0 && !leftCompact };
}
