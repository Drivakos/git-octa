// @ts-check
// Unified diffs: parsed into files and hunks, and rebuilt as patches with only
// some lines for `git apply`. Shared by the interface (src/diff.js) and the
// MCP server (mcp.js), which stages lines for coding agents.

// Minimal unified-diff parser: enough to render diffs and to rebuild a
// single-hunk patch for `git apply` (stage / unstage / discard hunk).
/** @param {string} text */
function parseDiff(text) {
  const lines = text.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const files = [];
  let file = null;
  let hunk = null;
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      file = { header: [line], hunks: [], binary: false };
      files.push(file);
      hunk = null;
      continue;
    }
    if (!file) continue;
    if (line.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      hunk = { header: line, lines: [], oldStart: m ? Number(m[1]) : 0, newStart: m ? Number(m[2]) : 0 };
      file.hunks.push(hunk);
      continue;
    }
    if (!hunk) {
      file.header.push(line);
      if (line.startsWith('Binary files') || line === 'GIT binary patch') file.binary = true;
      continue;
    }
    hunk.lines.push(line);
  }
  return files;
}

// A patch with only some lines of a hunk (stage / unstage / discard lines).
// `selected` holds indexes into `hunk.lines`. Lines left out must still match
// the side the patch is applied to: applied forward, an unselected deletion
// stays as context and an unselected addition is dropped; applied in reverse
// (unstage, discard) it is the other way round. Counts are recomputed.
/** @param {any} file @param {any} hunk @param {Set<number>} selected */
function linesPatch(file, hunk, selected, reverse = false) {
  const out = [];
  let oldCount = 0;
  let newCount = 0;
  let kept = false;
  hunk.lines.forEach((line, i) => {
    const t = line[0];
    if (t === '\\') {
      if (kept) out.push(line);
      return;
    }
    const pick = selected.has(i);
    if (t === '-' || t === '+') {
      const asContext = !pick && (t === '-') !== reverse;
      kept = pick || asContext;
      if (!kept) return;
      const l = asContext ? ` ${line.slice(1)}` : line;
      out.push(l);
      if (l[0] !== '+') oldCount++;
      if (l[0] !== '-') newCount++;
      return;
    }
    kept = true;
    out.push(line);
    oldCount++;
    newCount++;
  });
  const header = `@@ -${hunk.oldStart},${oldCount} +${hunk.newStart},${newCount} @@`;
  return [...file.header, header, ...out].join('\n') + '\n';
}

module.exports = { parseDiff, linesPatch };
