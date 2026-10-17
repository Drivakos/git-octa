// Minimal unified-diff parser: enough to render diffs and to rebuild a
// single-hunk patch for `git apply` (stage / unstage / discard hunk).
export function parseDiff(text) {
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

export function hunkPatch(file, hunk) {
  return [...file.header, hunk.header, ...hunk.lines].join('\n') + '\n';
}

// A commit's hunk as a patch to apply in reverse to the working copy
// ("Revert This Hunk"). It changes only the file's current
// contents at `path`: the commit's rename, mode and new-file lines are left
// out, so git doesn't rename the file back or delete it. A deleted file keeps
// its header, so reverting brings the file back.
export function revertPatch(file, hunk, status, path) {
  /* eslint-disable no-control-regex -- git quotes paths that contain control characters */
  const q = (p) =>
    /["\\\x00-\x1f]/.test(p)
      ? `"${p.replace(/["\\]/g, '\\$&').replace(/[\x00-\x1f]/g, (c) => `\\${c.charCodeAt(0).toString(8).padStart(3, '0')}`)}"`
      : p;
  /* eslint-enable no-control-regex */
  const header =
    status === 'D'
      ? file.header
      : [`diff --git ${q(`a/${path}`)} ${q(`b/${path}`)}`, `--- ${q(`a/${path}`)}`, `+++ ${q(`b/${path}`)}`];
  return [...header, hunk.header, ...hunk.lines].join('\n') + '\n';
}

// A patch with only some lines of a hunk (stage / unstage / discard lines).
// `selected` holds indexes into `hunk.lines`. Lines left out must still match
// the side the patch is applied to: applied forward, an unselected deletion
// stays as context and an unselected addition is dropped; applied in reverse
// (unstage, discard) it is the other way round. Counts are recomputed.
export function linesPatch(file, hunk, selected, reverse = false) {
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
