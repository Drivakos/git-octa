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
