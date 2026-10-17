// Three-way merge model for the conflict editor. `parseDiff3` turns
// `git merge-file --diff3` output into segments; `compose` builds the output
// file from the lines picked on each side, for the merge tool.

const OPEN = /^<{7}(?: |$)/;
const BASE = /^\|{7}(?: |$)/;
const SPLIT = /^={7}$/;
const CLOSE = /^>{7}(?: |$)/;

const lines = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const bare = (line) => line.replace(/\r?\n$/, '');

// Segments: { common: [line] } | { a: [line], base: [line], b: [line] }.
// Each line keeps its own line ending.
export function parseDiff3(text) {
  const segments = [];
  let common = [];
  let chunk = null;
  let side = null;
  for (const line of lines(text)) {
    const l = bare(line);
    if (!chunk && OPEN.test(l)) {
      if (common.length) segments.push({ common });
      common = [];
      chunk = { a: [], base: [], b: [] };
      side = 'a';
    } else if (chunk && side === 'a' && BASE.test(l)) {
      side = 'base';
    } else if (chunk && side !== 'b' && SPLIT.test(l)) {
      side = 'b';
    } else if (chunk && side === 'b' && CLOSE.test(l)) {
      segments.push(chunk);
      chunk = null;
    } else if (chunk) {
      chunk[side].push(line);
    } else {
      common.push(line);
    }
  }
  if (chunk) common = [...common, ...chunk.a]; // unterminated marker: treat as text
  if (common.length) segments.push({ common });
  return segments;
}

export const conflictCount = (segments) => segments.filter((s) => !s.common).length;

// `picks[i]` for the i-th conflict: { a: Set<lineIndex>, b: Set<lineIndex> }.
// Taken A lines come first, then taken B lines. A conflict with nothing taken
// is written back with conflict markers.
export function compose(segments, picks, labels = { a: 'current', b: 'incoming' }) {
  const out = [];
  const push = (line) => {
    const last = out.length - 1;
    if (last >= 0 && !out[last].endsWith('\n')) out[last] += '\n';
    out.push(line);
  };
  let n = 0;
  for (const s of segments) {
    if (s.common) {
      s.common.forEach(push);
      continue;
    }
    const p = picks[n++] ?? { a: new Set(), b: new Set() };
    if (!p.a.size && !p.b.size) {
      push(`<<<<<<< ${labels.a}\n`);
      s.a.forEach(push);
      push('=======\n');
      s.b.forEach(push);
      push(`>>>>>>> ${labels.b}\n`);
      continue;
    }
    s.a.forEach((l, i) => p.a.has(i) && push(l));
    s.b.forEach((l, i) => p.b.has(i) && push(l));
  }
  return out.join('');
}

export const emptyPicks = (segments) => segments.filter((s) => !s.common).map(() => ({ a: new Set(), b: new Set() }));
