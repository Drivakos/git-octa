// Lays commits out into columns for the commit graph. Commits come in date order (children before parents). Each row
// records the column of its node and its edges by column:
//   - `pass`: a line running straight through the row,
//   - `end`: a line from above that ends at this row's node,
//   - `start`: a line leaving this row's node for a parent below.
// Lines never move between columns on the way down; an edge in another
// column than the node joins it with an elbow at the node's row.
//
// A synthetic WIP commit (sha === WIP) may lead the list, and stashes
// (`stash: true`) are mixed in; their edges are flagged so they can be drawn
// dashed.
export const LANE_COLORS = [
  '#a48df7',
  '#e0a03a',
  '#de58b4',
  '#e2607e',
  '#4f9de0',
  '#93be3e',
  '#d6773f',
  '#c06ad0',
  '#4cae6e',
  '#cdb43c',
];
export const laneColor = (i) => LANE_COLORS[i % LANE_COLORS.length];
export const WIP = '__wip__';

const kindOf = (c) => (c.sha === WIP ? 'wip' : c.stash ? 'stash' : c.parents.length > 1 ? 'merge' : 'commit');
const stashRow = (s, time) => ({
  sha: s.sha,
  parents: [s.base],
  subject: s.name ?? s.message,
  author: '',
  email: '',
  time,
  stash: s,
});

// Put the stashes in the log. Each stash's index commit is walked
// along with the branches, so a stash sits where its index commit's date
// puts it; those rows (`stashIndex`) become the stash. A stash whose index
// commit wasn't walked (a focused view) goes above its base, roughly where
// its time puts it. Stashes whose base isn't loaded are left out.
export function withStashes(log, stashes) {
  const byIndex = new Map((stashes ?? []).filter((s) => s.index).map((s) => [s.index, s]));
  const placed = new Set();
  const rows = [];
  for (const c of log) {
    if (!c.stashIndex) {
      rows.push(c);
      continue;
    }
    const s = byIndex.get(c.sha);
    if (s && !placed.has(s.sha)) {
      placed.add(s.sha);
      rows.push(stashRow(s, c.time));
    }
  }
  const rest = (stashes ?? []).filter((s) => !placed.has(s.sha));
  if (!rest.length) return rows;
  const at = new Map(rows.map((c, i) => [c.sha, i]));
  const slots = new Map();
  for (const s of rest) {
    const base = at.get(s.base);
    if (base == null) continue;
    let i = rows.findIndex((c) => c.time <= s.time);
    if (i === -1 || i > base) i = base;
    if (!slots.has(i)) slots.set(i, []);
    slots.get(i).push(stashRow(s, s.time));
  }
  if (!slots.size) return rows;
  const out = [];
  rows.forEach((c, i) => {
    if (slots.has(i)) out.push(...slots.get(i));
    out.push(c);
  });
  return out;
}

// Column assignment. A commit takes the column reserved for it
// by a child, else the leftmost free one, and reserves its first parent in
// its own column. When two children reserve the same parent, the parent
// keeps the leftmost column (unless a merge leads to it); the other column
// stays taken until the parent's row, so its line runs straight down to it.
// A stash gives up its base's column to a branch with newer commits.
// `pinned` ("Pin to Left") is the first-parent chain of one
// branch: it keeps the leftmost column to itself.
function assignColumns(commits, pinned) {
  const used = [];
  const reserved = new Map(); // sha -> { kind, newest, column }
  const freeAt = new Map(); // sha -> columns freed when that commit is reached
  const mergeChild = new Set();
  const first = pinned?.size ? 1 : 0;
  const lowest = () => {
    let i = first;
    while (used[i]) i++;
    used[i] = true;
    return i;
  };
  return commits.map((c) => {
    mergeChild.delete(c.sha);
    for (const k of freeAt.get(c.sha) ?? []) used[k] = false;
    const kind = kindOf(c);
    const mine = reserved.get(c.sha);
    let col;
    if (pinned?.has(c.sha)) {
      // A line reserved elsewhere for it ends here, at the pinned column.
      if (mine && mine.column !== 0) used[mine.column] = false;
      reserved.delete(c.sha);
      col = 0;
    } else if (mine) {
      col = mine.column;
      reserved.delete(c.sha);
    } else col = lowest();
    c.parents.forEach((p, n) => {
      if (kind === 'merge') mergeChild.add(p);
      const r = reserved.get(p);
      if (n === 0 && r && r.column !== col) {
        const list = freeAt.get(p) ?? [];
        const overtake = r.kind === 'stash' && kind !== 'stash' && mine?.newest > r.newest;
        if ((r.column > col || overtake) && !mergeChild.has(p)) {
          reserved.set(p, { kind, newest: mine?.newest, column: col });
          list.push(r.column);
        } else list.push(col);
        freeAt.set(p, list);
      } else if (!r) {
        const newest = mine?.column === col ? mine.newest : c.time;
        reserved.set(p, { kind, newest, column: n === 0 ? col : pinned?.has(p) ? 0 : lowest() });
      }
    });
    return col;
  });
}

// The commits a pinned branch's column holds: its tip and first parents.
export function pinnedChain(commits, tip) {
  const bySha = new Map(commits.map((c) => [c.sha, c]));
  const chain = new Set();
  for (let c = bySha.get(tip); c && !chain.has(c.sha); c = bySha.get(c.parents[0])) chain.add(c.sha);
  return chain;
}

export function layoutGraph(commits, pinned) {
  const cols = assignColumns(commits, pinned);
  const colOf = new Map(commits.map((c, i) => [c.sha, cols[i]]));
  const rows = new Array(commits.length);
  let maxCols = 1;
  let prev = new Map();
  commits.forEach((c, i) => {
    const col = cols[i];
    const edges = new Map();
    // Lines from the row above carry on, or end here at their parent. When
    // two share a column, a solid one wins over a dashed one.
    for (const [k, e] of prev) {
      const line = (e.pass && !e.pass.dashed && e.pass) || (e.start && !e.start.dashed && e.start) || e.pass || e.start;
      if (line) edges.set(k, line.parent === c.sha ? { end: line } : { pass: line });
    }
    const dashed = c.sha === WIP || Boolean(c.stash);
    // The first parent's line leaves in the node's own column; other parents'
    // lines go across to the parent's column.
    c.parents.forEach((p, n) => {
      const k = n === 0 ? col : colOf.get(p);
      if (k === undefined) return;
      const e = edges.get(k) ?? {};
      e.start = { parent: p, dashed };
      edges.set(k, e);
    });
    rows[i] = { col, edges };
    for (const k of edges.keys()) maxCols = Math.max(maxCols, k + 1);
    maxCols = Math.max(maxCols, col + 1);
    prev = edges;
  });
  return { rows, maxCols };
}

// The labels a commit belongs to, for highlighting a branch's rows and the
// faded label. A commit with a branch label belongs to its own labels. Any
// other commit takes them from one child, preferring a child it is the first
// parent of, then the newest such child, so a branch's labels run down its
// first-parent line until they meet a commit another branch already reached.
// Tags don't pass down: a tagged commit passes on its branch's labels.
// `labels` maps a sha to its label list; returns sha -> { own, inherited }.
export function refOwners(commits, labels) {
  const owners = new Map();
  const pending = new Map(); // parent sha -> { n, list }
  for (const c of commits) {
    const own = labels.get(c.sha)?.length ? labels.get(c.sha) : null;
    const inherited = pending.get(c.sha)?.list ?? null;
    pending.delete(c.sha);
    owners.set(c.sha, { own, inherited });
    const list = own?.some((l) => !l.tag) ? own : inherited;
    if (!list) continue;
    c.parents.forEach((p, n) => {
      const cur = pending.get(p);
      if (!cur || n < cur.n) pending.set(p, { n, list });
    });
  }
  return owners;
}

// What a label stands for: its local branch, remote branches and tag.
export const labelIds = (l) => [
  ...(l.local ? [`h:${l.local.name}`] : []),
  ...l.remotes.map((r) => `r:${r.name}`),
  ...(l.tag ? [`t:${l.tag.name}`] : []),
  ...(l.head ? ['HEAD'] : []),
];

// Whether a row belongs to the hovered label (`ids` from labelIds). A row
// that has only tags counts as its branch's when a branch is hovered.
export function ownedBy(owner, ids, hoveredTag) {
  if (!owner) return false;
  const tagsOnly = owner.own?.every((l) => l.tag);
  const list = owner.own && (!tagsOnly || hoveredTag) ? owner.own : owner.inherited;
  return !!list?.some((l) => labelIds(l).some((id) => ids.includes(id)));
}
