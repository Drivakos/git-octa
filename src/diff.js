// The interface's diff helpers; parsing and line patches live in
// electron/git/patch.js, which the MCP server shares.
export { parseDiff, linesPatch } from '../electron/git/patch.js';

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

// A patch file's bytes (Apply Patch): how many commits it holds (format-patch
// output, one "From <sha>" line each) and how many files it changes.
export function patchSummary(bytes) {
  const text = new TextDecoder().decode(bytes);
  const files = new Set();
  for (const m of text.matchAll(/^diff --git a\/.* b\/(.*)$|^\+\+\+ (?:b\/)?([^\t\n]*)/gm)) {
    const file = m[1] ?? m[2];
    if (file !== '/dev/null') files.add(file);
  }
  return { commits: text.match(/^From [0-9a-f]{40,64} /gm)?.length ?? 0, files: files.size };
}
