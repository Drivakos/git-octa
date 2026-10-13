// Lays commits (in topological order) out into lanes for the commit graph.
// Each row records the lanes entering from above (`before`), the lanes
// leaving below (`after`), the column of its own node, and the lanes the
// node continues into (`out`). When two lanes wait for the same parent,
// the leftmost one keeps it so the main line stays straight.
//
// A synthetic WIP commit (sha === WIP) may lead the list, and stashes
// (`stash: true`) may be mixed in; their connectors are flagged so they can
// be drawn dashed. A stash's dashed lane runs down to its base on its own,
// so two lanes can wait for the same commit.
export const LANE_COLORS = ['#15a0bf', '#0669f7', '#8e00c2', '#c517b6', '#d90171', '#cd0101', '#f25d2e', '#f2ca33', '#7bd938', '#2ece9d'];
export const laneColor = (i) => LANE_COLORS[i % LANE_COLORS.length];
export const WIP = '__wip__';
const dashed = (c) => c.sha === WIP || Boolean(c.stash);

// Slot each stash into the log above its base commit, roughly where its
// time puts it. Stashes whose base isn't loaded are left out.
export function withStashes(log, stashes) {
  if (!stashes?.length) return log;
  const at = new Map(log.map((c, i) => [c.sha, i]));
  const slots = new Map();
  for (const s of stashes) {
    const base = at.get(s.base);
    if (base == null) continue;
    let i = log.findIndex((c) => c.time <= s.time);
    if (i === -1 || i > base) i = base;
    if (!slots.has(i)) slots.set(i, []);
    slots.get(i).push({ sha: s.sha, parents: [s.base], subject: s.name ?? s.message, author: '', email: '', time: s.time, stash: s });
  }
  if (!slots.size) return log;
  const out = [];
  log.forEach((c, i) => { if (slots.has(i)) out.push(...slots.get(i)); out.push(c); });
  return out;
}

export function layoutGraph(commits) {
  const index = new Set(commits.map((c) => c.sha));
  const lanes = [];
  const dash = [];
  const rows = new Array(commits.length);
  let maxCols = 1;
  const free = (from = 0) => {
    for (let i = from; i < lanes.length; i++) if (lanes[i] == null) return i;
    return Math.max(from, lanes.length);
  };
  // Lanes are found through solid ones only, so a stash's lane is never shared.
  const solid = (sha) => lanes.findIndex((l, j) => l === sha && !dash[j]);

  commits.forEach((c, i) => {
    const before = lanes.slice();
    const beforeDash = dash.slice();
    const stash = Boolean(c.stash);
    // A stash takes a lane of its own, right of the main line. A commit only
    // dashed lanes lead to sits leftmost: in a free lane or one of those.
    let col = solid(c.sha);
    if (col === -1) {
      col = free(stash ? 1 : 0);
      const d = lanes.indexOf(c.sha);
      if (d !== -1 && d < col) col = d;
    }
    for (let j = 0; j < lanes.length; j++) {
      if (lanes[j] === c.sha) { lanes[j] = null; dash[j] = false; }
    }

    const out = [];
    const dash0 = dashed(c);
    c.parents.forEach((p, n) => {
      if (!index.has(p)) return;
      let k = stash ? -1 : solid(p);
      if (n === 0 && (k === -1 || k > col)) {
        if (k !== -1) { lanes[k] = null; dash[k] = false; }
        k = col;
        lanes[k] = p;
        dash[k] = dash0;
      } else if (k === -1) {
        k = free();
        lanes[k] = p;
        dash[k] = false;
      }
      out.push(k);
    });
    while (lanes.length && lanes[lanes.length - 1] == null) lanes.pop();
    dash.length = lanes.length;

    rows[i] = { col, before, beforeDash, after: lanes.slice(), out, outDash: dash0 };
    maxCols = Math.max(maxCols, before.length, lanes.length, col + 1);
  });

  return { rows, maxCols };
}
