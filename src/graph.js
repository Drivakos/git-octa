// Lays commits (in topological order) out into lanes for the commit graph.
// Each row records the lanes entering from above (`before`), the lanes
// leaving below (`after`), the column of its own node, and the lanes the
// node continues into (`out`). When two lanes wait for the same parent,
// the leftmost one keeps it so the main line stays straight.
//
// A synthetic WIP commit (sha === WIP) may lead the list; its connector
// down to HEAD is flagged so it can be drawn dashed.
export const LANE_COLORS = ['#15a0bf', '#0669f7', '#8e00c2', '#c517b6', '#d90171', '#cd0101', '#f25d2e', '#f2ca33', '#7bd938', '#2ece9d'];
export const laneColor = (i) => LANE_COLORS[i % LANE_COLORS.length];
export const WIP = '__wip__';

export function layoutGraph(commits) {
  const index = new Set(commits.map((c) => c.sha));
  const lanes = [];
  const dash = [];
  const rows = new Array(commits.length);
  let maxCols = 1;
  const free = () => {
    const i = lanes.findIndex((l) => l == null);
    return i === -1 ? lanes.length : i;
  };

  commits.forEach((c, i) => {
    const before = lanes.slice();
    const beforeDash = dash.slice();
    let col = lanes.indexOf(c.sha);
    if (col === -1) col = free();
    for (let j = 0; j < lanes.length; j++) {
      if (lanes[j] === c.sha) { lanes[j] = null; dash[j] = false; }
    }

    const out = [];
    c.parents.forEach((p, n) => {
      if (!index.has(p)) return;
      let k = lanes.indexOf(p);
      if (n === 0 && (k === -1 || k > col)) {
        if (k !== -1) { lanes[k] = null; dash[k] = false; }
        k = col;
        lanes[k] = p;
        dash[k] = c.sha === WIP;
      } else if (k === -1) {
        k = free();
        lanes[k] = p;
        dash[k] = false;
      }
      out.push(k);
    });
    while (lanes.length && lanes[lanes.length - 1] == null) lanes.pop();
    dash.length = lanes.length;

    rows[i] = { col, before, beforeDash, after: lanes.slice(), out, outDash: c.sha === WIP };
    maxCols = Math.max(maxCols, before.length, lanes.length, col + 1);
  });

  return { rows, maxCols };
}
