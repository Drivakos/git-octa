// Argument validation: every name, sha, revision and path from the renderer
// passes through one of these.
const fs = require('node:fs/promises');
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

// inside(), through symlinks too: the file (or, for one that doesn't exist yet,
// its nearest existing folder) must resolve into the repository, so a link
// committed to a repository can't make the app read or write ~/.zshrc.
// `parent`: check only its folder (deleting a link removes the link itself).
async function insideReal(repo, file, { parent = false } = {}) {
  const full = inside(repo, file);
  const root = await fs.realpath(repo);
  const outside = () => new Error(`Path is outside the repository: ${file}`);
  for (let p = parent ? path.dirname(full) : full; ; p = path.dirname(p)) {
    let real;
    try {
      real = await fs.realpath(p);
    } catch (e) {
      // A link to a missing file would be followed when written.
      if (
        e.code !== 'ENOENT' ||
        (await fs.lstat(p).then(
          () => true,
          () => false,
        ))
      )
        throw outside();
      if (p === path.dirname(p)) throw e;
      continue;
    }
    if (real !== root && !real.startsWith(root + path.sep)) throw outside();
    return full;
  }
}

// .gitignore / .gitattributes at the top of the repository, which the app
// edits itself. Git ignores them when they are symlinks, but a clone still
// checks the link out, so following one would write to wherever it points
// (~/.zshrc) and read rules git doesn't use.
async function rulesFile(repo, file) {
  const full = path.join(repo, file);
  const st = await fs.lstat(full).catch(() => null);
  if (st?.isSymbolicLink())
    throw new Error(`${file} is a symbolic link, which git ignores; replace it with a file first.`);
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
  insideReal,
  rulesFile,
};
