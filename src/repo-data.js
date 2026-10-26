// @ts-check
// A refresh usually finds most of the repository as it was. Unchanged parts
// keep their previous objects, so what is built from them (the graph's layout
// above all) isn't worked out again. A commit never changes under its sha, so
// the same shas in the same order are the same log.
export const sameCommits = (a, b) =>
  a?.length === b.length && a.every((c, i) => c.sha === b[i].sha && !!c.stashIndex === !!b[i].stashIndex);
export function keepUnchanged(prev, next) {
  if (!prev) return next;
  const out = { ...next };
  for (const k of Object.keys(next))
    if (k !== 'log' && k !== 'graphLog' && JSON.stringify(prev[k]) === JSON.stringify(next[k])) out[k] = prev[k];
  return out;
}
