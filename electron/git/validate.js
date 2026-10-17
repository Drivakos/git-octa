// Argument validation: every name, sha, revision and path from the renderer
// passes through one of these.
const path = require('node:path');

function name(value) {
  if (typeof value !== 'string' || !value || value.startsWith('-') || /[\0\n\r]/.test(value)) {
    throw new Error(`Invalid name: ${value}`);
  }
  return value;
}

function sha(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{4,64}$/i.test(value)) throw new Error(`Invalid commit: ${value}`);
  return value;
}

// A commit, optionally its first parent (`<sha>^`), or HEAD.
function rev(value) {
  if (typeof value !== 'string' || !/^([0-9a-f]{4,64}|HEAD)\^?$/i.test(value))
    throw new Error(`Invalid revision: ${value}`);
  return value;
}

function stashRef(value) {
  if (typeof value !== 'string' || !/^stash@\{\d+\}$/.test(value)) throw new Error(`Invalid stash: ${value}`);
  return value;
}

function files(list) {
  if (!Array.isArray(list) || !list.length) throw new Error('No files given');
  for (const f of list) if (typeof f !== 'string' || !f || f.includes('\0')) throw new Error(`Invalid path: ${f}`);
  return list;
}

// Paths as literal pathspecs: git otherwise reads *, ? and [...] in a name as
// wildcards, so discarding `app/[id]/page.tsx` would also discard
// `app/i/page.tsx`. Not GIT_LITERAL_PATHSPECS, which would leak into hooks.
const literal = (list) => files(list).map((f) => `:(literal)${f}`);

function inside(repo, file) {
  const full = path.resolve(repo, file);
  if (!full.startsWith(repo + path.sep)) throw new Error(`Path is outside the repository: ${file}`);
  return full;
}

module.exports = {
  name,
  sha,
  rev,
  stashRef,
  files,
  literal,
  inside,
};
