// The working copy: status, diffs, staging, discarding, files and patches.
const fs = require('node:fs/promises');
const path = require('node:path');
const { decodeText, encodePatch, encodeText, encodings, textOf } = require('./encoding');
const { git } = require('./run');
const { BLOB_PREVIEW, FILE_TEXT_LIMIT, hasHead, unifiedArg, withAutoStash, wsArgs } = require('./shared');
const { files, insideReal, literal, rev, rulesFile, sha } = require('./validate');

// Which multi-step operation (merge, rebase, ...) is in progress, and the
// names shown for it: "Merging <from> into <into>". Also whether the
// repository is shallow. Status runs this on every poll, so the lookups share
// two git processes.
const STATE_PATHS = ['rebase-merge', 'rebase-apply', 'MERGE_MSG', 'MERGE_AUTOSTASH', 'BISECT_START'];
const OPERATION_HEADS = [
  ['MERGE_HEAD', 'merge'],
  ['CHERRY_PICK_HEAD', 'cherry-pick'],
  ['REVERT_HEAD', 'revert'],
];
async function operationState(repo, st) {
  const [paths, heads] = await Promise.all([
    git(repo, ['rev-parse', ...STATE_PATHS.flatMap((p) => ['--git-path', p]), '--is-shallow-repository']),
    // A missing ref prints "<name> missing" whatever the format.
    git(repo, ['cat-file', '--batch-check=%(objectname)'], {
      input: `${OPERATION_HEADS.map(([ref]) => ref).join('\n')}\n`,
    }),
  ]);
  const lines = paths.split('\n');
  const shallow = lines[STATE_PATHS.length]?.trim() === 'true';
  const pathOf = Object.fromEntries(STATE_PATHS.map((p, i) => [p, path.resolve(repo, lines[i].trim())]));
  const present = heads.split('\n').map((l) => /^[0-9a-f]{40,64}$/.test(l.trim()));
  const read = (p) =>
    fs
      .readFile(p, 'utf8')
      .then((t) => t.trim())
      .catch(() => '');
  const nameOf = async (rev) => {
    const n = (
      await git(repo, ['name-rev', '--name-only', '--no-undefined', '--exclude=tags/*', rev], { okCodes: [0, 128] })
    ).trim();
    return n && !/\^|~/.test(n) ? n.replace(/^remotes\//, '') : (await git(repo, ['rev-parse', '--short', rev])).trim();
  };
  // Uncommitted changes `--autostash` set aside: how many files come back
  // once the operation is committed or aborted.
  const setAside = async (file) => {
    const stash = await read(file);
    if (!/^[0-9a-f]{40,64}$/.test(stash)) return 0;
    const [changed, untracked] = await Promise.all([
      git(repo, ['diff', '--name-only', '--no-renames', `${stash}^1`, stash], { okCodes: [0, 128] }),
      git(repo, ['ls-tree', '-r', '--name-only', `${stash}^3`], { okCodes: [0, 128] }),
    ]);
    return new Set(`${changed}\n${untracked}`.split('\n').filter(Boolean)).size;
  };
  // A bisect runs alongside the rest (a merge may stop in the middle of one).
  const bisecting = await fs
    .access(pathOf.BISECT_START)
    .then(() => true)
    .catch(() => false);
  const into = st.branch ?? (st.oid ? st.oid.slice(0, 7) : 'HEAD');
  for (const dir of ['rebase-merge', 'rebase-apply']) {
    const d = pathOf[dir];
    const onto = await read(path.join(d, 'onto'));
    if (!onto) continue;
    const head = (await read(path.join(d, 'head-name'))).replace(/^refs\/heads\//, '');
    // "Rebasing commit X out of Y"
    const step = Number(await read(path.join(d, dir === 'rebase-merge' ? 'msgnum' : 'next'))) || null;
    const total = Number(await read(path.join(d, dir === 'rebase-merge' ? 'end' : 'last'))) || null;
    return {
      shallow,
      bisecting,
      operation: 'rebase',
      operationFrom: head || into,
      operationInto: await nameOf(onto),
      rebaseStep: step,
      rebaseTotal: total,
      setAside: await setAside(path.join(d, 'autostash')),
    };
  }
  for (const [i, [ref, kind]] of OPERATION_HEADS.entries()) {
    if (!present[i]) continue;
    let from;
    if (kind === 'merge') {
      const msg = await read(pathOf.MERGE_MSG);
      from = /^Merge (?:remote-tracking )?branch '([^']+)'/.exec(msg)?.[1];
    }
    return {
      shallow,
      bisecting,
      operation: kind,
      operationFrom: from ?? (await nameOf(ref)),
      operationInto: into,
      setAside: kind === 'merge' ? await setAside(pathOf.MERGE_AUTOSTASH) : 0,
    };
  }
  return { shallow, bisecting, operation: null };
}

// Discard keeps what it throws away for Undo as blobs in the repository's
// object database, byte for byte (--no-filters: no CRLF or LFS conversion).
// Nothing refers to them, so `git gc` drops them after its prune expiry (two
// weeks by default). One entry per file: { path, blob, mode } or { path, link }
// for a symlink, blob null when the file wasn't there. Null when there is
// more than KEEP_LIMIT to keep.
const KEEP_LIMIT = 100 * 1024 * 1024;
async function keepForUndo(repo, list) {
  const found = [];
  let total = 0;
  for (const p of list) {
    if (p.includes('\n')) return null;
    const st = await fs.lstat(await insideReal(repo, p, { parent: true })).catch(() => null);
    if (st?.isDirectory()) continue;
    if (st?.isFile()) total += st.size;
    found.push({ path: p, st });
  }
  if (total > KEEP_LIMIT) return null;
  const regular = found.filter((f) => f.st?.isFile());
  const blobs = await hashFiles(
    repo,
    regular.map((f) => f.path),
    true,
  );
  return Promise.all(
    found.map(async ({ path: p, st }) => {
      if (st?.isSymbolicLink()) return { path: p, blob: null, link: await fs.readlink(path.join(repo, p)) };
      if (!st?.isFile()) return { path: p, blob: null };
      return { path: p, blob: blobs[regular.findIndex((f) => f.path === p)], mode: st.mode & 0o777 };
    }),
  );
}

// `after`: each file's state once the discard is done (see fileStates).
async function withAfter(repo, kept) {
  const after = await fileStates(
    repo,
    kept.map((k) => k.path),
  );
  return kept.map((k, i) => ({ ...k, after: after[i] }));
}

// A file's state for Undo's check: its blob sha, `link:<target>`, or null.
async function fileStates(repo, list) {
  const st = await Promise.all(
    list.map(async (p) => fs.lstat(await insideReal(repo, p, { parent: true })).catch(() => null)),
  );
  const regular = list.filter((_, i) => st[i]?.isFile());
  const shas = await hashFiles(repo, regular, false);
  return Promise.all(
    list.map(async (p, i) => {
      if (st[i]?.isSymbolicLink()) return `link:${await fs.readlink(path.join(repo, p))}`;
      if (st[i]?.isFile()) return shas[regular.indexOf(p)];
      return st[i] ? 'other' : null;
    }),
  );
}

async function hashFiles(repo, list, write) {
  if (!list.length) return [];
  const out = await git(repo, ['hash-object', ...(write ? ['-w'] : []), '--no-filters', '--stdin-paths'], {
    input: `${list.join('\n')}\n`,
  });
  return out.trim().split('\n');
}

// --- conflict warnings -------------------------------------------------------

// Conflict Warnings: guess which branch the current one will
// be merged into (its "base" or target), then do the merge in memory with
// `git merge-tree` to see whether it would conflict. Nothing is written to the
// working tree or the index.

// One version of a file ('worktree', 'index' or a revision) as a Buffer, or
// only its size when that is over `limit`: a huge blob is never read whole.
async function readVersion(repo, where, file, limit) {
  if (where === 'worktree') {
    const full = await insideReal(repo, file);
    const { size } = await fs.stat(full);
    return size > limit ? size : fs.readFile(full);
  }
  const spec = `${where === 'index' ? '' : rev(where)}:${file}`;
  const size = Number((await git(repo, ['cat-file', '-s', spec])).trim());
  return size > limit ? size : git(repo, ['cat-file', 'blob', spec], { raw: true, maxBytes: limit });
}

module.exports = {
  // "Remove lock": a stale index.lock left by a git that stopped part-way.
  async removeIndexLock(repo) {
    const lock = path.resolve(repo, (await git(repo, ['rev-parse', '--git-path', 'index.lock'])).trim());
    if (path.basename(lock) !== 'index.lock') throw new Error('Unexpected lock path');
    await fs.rm(lock, { force: true });
  },

  async status(repo) {
    const out = await git(repo, ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all']);
    const parts = out.split('\0');
    const res = {
      branch: null,
      oid: null,
      upstream: null,
      ahead: 0,
      behind: 0,
      staged: [],
      unstaged: [],
      untracked: [],
      conflicted: [],
      operation: null,
      bisecting: false,
    };
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p) continue;
      if (p.startsWith('# ')) {
        const [, key, ...rest] = p.split(' ');
        const val = rest.join(' ');
        if (key === 'branch.oid') res.oid = val === '(initial)' ? null : val;
        else if (key === 'branch.head') res.branch = val === '(detached)' ? null : val;
        else if (key === 'branch.upstream') res.upstream = val;
        else if (key === 'branch.ab') {
          const m = /\+(\d+) -(\d+)/.exec(val);
          if (m) {
            res.ahead = Number(m[1]);
            res.behind = Number(m[2]);
          }
        }
      } else if (p[0] === '1' || p[0] === '2') {
        const fields = p.split(' ');
        const xy = fields[1];
        const file = fields.slice(p[0] === '1' ? 8 : 9).join(' ');
        const orig = p[0] === '2' ? parts[++i] : undefined;
        if (xy[0] !== '.') res.staged.push({ path: file, status: xy[0], orig });
        if (xy[1] !== '.') res.unstaged.push({ path: file, status: xy[1] });
      } else if (p[0] === 'u') {
        const fields = p.split(' ');
        res.conflicted.push({ path: fields.slice(10).join(' '), status: 'U', kind: fields[1] });
      } else if (p[0] === '?') {
        res.untracked.push({ path: p.slice(2), status: '?' });
      }
    }
    Object.assign(res, await operationState(repo, res));
    // Files that were conflicted and have been marked resolved, so they can
    // be marked conflicted again (git's resolve-undo record).
    res.resolved = [];
    if (res.operation) {
      const undo = await git(repo, ['ls-files', '--resolve-undo', '-z']);
      res.resolved = [
        ...new Set(
          undo
            .split('\0')
            .filter(Boolean)
            .map((l) => l.slice(l.indexOf('\t') + 1)),
        ),
      ];
    }
    return res;
  },

  // `context` > 3 is used by the inline view to show the whole file.
  fileDiff(repo, file, mode, context = 3, ignoreWs = false) {
    files([file]);
    const unified = unifiedArg(context);
    if (mode === 'untracked') {
      return git(repo, ['diff', '--no-color', '--no-ext-diff', unified, '--no-index', '--', '/dev/null', file], {
        okCodes: [0, 1],
        ...textOf(repo),
      });
    }
    return git(
      repo,
      [
        'diff',
        '--no-color',
        '--no-ext-diff',
        unified,
        ...wsArgs(ignoreWs),
        ...(mode === 'staged' ? ['--cached'] : []),
        '--',
        ...literal([file]),
      ],
      textOf(repo),
    );
  },

  // A whole version of a text file for the File View: `where` is 'worktree',
  // 'index' or a revision. Null when that version doesn't exist.
  async fileText(repo, where, file) {
    files([file]);
    let buf;
    try {
      buf = await readVersion(repo, where, file, FILE_TEXT_LIMIT);
    } catch (e) {
      if (/Invalid revision|outside the repository/.test(e.message)) throw e;
      return null;
    }
    if (typeof buf === 'number') return { size: buf, tooLarge: true };
    if (buf.subarray(0, 8000).includes(0)) return { size: buf.length, binary: true };
    const enc = encodings.get(repo);
    return { size: buf.length, text: enc ? decodeText(buf, enc) : buf.toString('utf8') };
  },

  // Save a working-copy file edited in the app, keeping its line endings
  // (CRLF stays CRLF) and the repository's encoding.
  async saveFile(repo, file, text) {
    files([file]);
    const full = await insideReal(repo, file);
    const before = await fs.readFile(full).catch(() => null);
    let out = String(text).replace(/\r\n/g, '\n');
    if (before?.includes('\r\n')) out = out.replace(/\n/g, '\r\n');
    await fs.writeFile(full, encodeText(out, encodings.get(repo)));
  },

  // "Create File": an empty file, with any missing folders.
  async createFile(repo, file) {
    files([file]);
    const full = await insideReal(repo, file);
    if (file.endsWith('/') || file.endsWith(path.sep)) throw new Error('Enter a file name, not a folder');
    await fs.mkdir(path.dirname(full), { recursive: true });
    try {
      await fs.writeFile(full, '', { flag: 'wx' });
    } catch (e) {
      if (e.code === 'EEXIST') throw new Error(`${file} already exists`, { cause: e });
      throw e;
    }
  },

  // "Delete File": removes it from the working copy (a tracked
  // file then shows as deleted, to be committed).
  async deleteFile(repo, file) {
    files([file]);
    const full = await insideReal(repo, file, { parent: true });
    const st = await fs.lstat(full);
    if (st.isDirectory()) throw new Error(`${file} is a folder`);
    await fs.unlink(full);
  },

  // One version of a file, for image and binary diffs: `where` is
  // 'worktree', 'index' or a revision. Null when that version doesn't exist.
  async fileBlob(repo, where, file) {
    files([file]);
    let buf;
    try {
      buf = await readVersion(repo, where, file, BLOB_PREVIEW);
    } catch (e) {
      if (/Invalid revision/.test(e.message)) throw e;
      return null;
    }
    return typeof buf === 'number' ? { size: buf, data: null } : { size: buf.length, data: buf.toString('base64') };
  },

  stage(repo, list) {
    return git(repo, ['add', '--', ...literal(list)]);
  },

  async unstage(repo, list) {
    if (await hasHead(repo)) return git(repo, ['restore', '--staged', '--', ...literal(list)]);
    return git(repo, ['rm', '--cached', '-r', '-q', '--', ...literal(list)]);
  },

  stageAll(repo) {
    return git(repo, ['add', '-A']);
  },

  async unstageAll(repo) {
    if (await hasHead(repo)) return git(repo, ['reset', '-q']);
    return git(repo, ['rm', '--cached', '-r', '-q', '--', '.']);
  },

  // Returns what Undo needs to bring the changes back (see keepForUndo), or
  // null when they can't be kept.
  async discard(repo, list, untracked) {
    const kept = await keepForUndo(repo, files(list)).catch(() => null);
    if (untracked) await git(repo, ['clean', '-f', '-q', '--', ...literal(list)]);
    else await git(repo, ['restore', '--worktree', '--', ...literal(list)]);
    return kept && withAfter(repo, kept).catch(() => null);
  },

  async discardAll(repo) {
    const list = [
      ...new Set(
        (await git(repo, ['ls-files', '-z', '--modified', '--others', '--exclude-standard']))
          .split('\0')
          .filter(Boolean),
      ),
    ];
    const kept = list.length ? await keepForUndo(repo, list).catch(() => null) : null;
    try {
      await git(repo, ['restore', '--worktree', '--', '.']);
    } catch (e) {
      if (!/did not match/.test(e.message)) throw e;
    }
    await git(repo, ['clean', '-f', '-d', '-q']);
    return kept && withAfter(repo, kept).catch(() => null);
  },

  // Undo a discard: each file back as it was, if it's still what the discard
  // left (otherwise that would overwrite later edits).
  async restoreDiscarded(repo, kept) {
    if (!Array.isArray(kept) || !kept.length) throw new Error('Nothing to restore');
    for (const k of kept) {
      files([k.path]);
      if (k.blob !== null) sha(k.blob);
    }
    const now = await fileStates(
      repo,
      kept.map((k) => k.path),
    );
    const changed = kept.find((k, i) => now[i] !== k.after);
    if (changed) throw new Error(`${changed.path} has changed since it was discarded, so Undo would overwrite that`);
    for (const k of kept) {
      const full = await insideReal(repo, k.path, { parent: true });
      await fs.rm(full, { force: true });
      if (k.link != null) {
        await fs.mkdir(path.dirname(full), { recursive: true });
        await fs.symlink(String(k.link), full);
      } else if (k.blob) {
        await fs.mkdir(path.dirname(full), { recursive: true });
        await fs.writeFile(full, await git(repo, ['cat-file', 'blob', k.blob], { raw: true }));
        await fs.chmod(full, Number(k.mode) & 0o777);
      }
    }
  },

  applyPatch(repo, patch, { cached = true, reverse = false } = {}) {
    if (typeof patch !== 'string' || !patch) throw new Error('Empty patch');
    const args = ['apply', '--whitespace=nowarn', '--recount'];
    if (cached) args.push('--cached');
    if (reverse) args.push('--reverse');
    args.push('-');
    const enc = encodings.get(repo);
    return git(repo, args, { input: enc ? encodePatch(patch, enc) : patch });
  },

  // Apply Patch: the bytes of a .patch / .diff file the user picked. `how` is
  // 'commits' (git am: format-patch output, authors and messages kept),
  // 'working' or 'staged' (git apply). All or nothing: a patch that doesn't
  // apply changes nothing. `reverse` (Undo) takes a 'working' / 'staged'
  // patch back out.
  async applyPatchFile(repo, patch, how, reverse = false) {
    if (!(patch instanceof Uint8Array) || !patch.length) throw new Error('Empty patch');
    if (how === 'commits') {
      if (reverse) throw new Error('Commits from a patch are undone with a reset');
      return withAutoStash(repo, 'Auto stash before applying a patch', () =>
        git(repo, ['am', '--3way'], { input: patch }).catch(async (e) => {
          await git(repo, ['am', '--abort'], { okCodes: [0, 128] });
          throw e;
        }),
      );
    }
    if (how !== 'working' && how !== 'staged') throw new Error(`Unknown way to apply a patch: ${how}`);
    const args = ['apply', '--whitespace=nowarn', ...(how === 'staged' ? ['--index'] : []), '-'];
    if (reverse) args.splice(-1, 0, '--reverse');
    // --index compares files by their stat data: refresh it, or a file edited
    // and changed back "does not match index".
    if (how === 'staged') await git(repo, ['update-index', '-q', '--refresh'], { okCodes: [0, 1] });
    return git(repo, args, { input: patch });
  },

  async trackedFiles(repo) {
    return (await git(repo, ['ls-files', '-z'])).split('\0').filter(Boolean);
  },

  // "Save folder changes as a patch": the staged or
  // unstaged changes to these files, new (untracked) files included.
  async wipPatch(repo, list, staged) {
    const specs = literal(list);
    if (staged) return git(repo, ['diff', '--cached', '--binary', '--no-color', '--no-ext-diff', '--', ...specs]);
    const tracked = await git(repo, ['diff', '--binary', '--no-color', '--no-ext-diff', '--', ...specs]);
    const untracked = (await git(repo, ['ls-files', '-z', '--others', '--exclude-standard', '--', ...specs]))
      .split('\0')
      .filter(Boolean);
    const added = [];
    for (const f of untracked) {
      added.push(
        await git(repo, ['diff', '--binary', '--no-color', '--no-ext-diff', '--no-index', '--', '/dev/null', f], {
          okCodes: [0, 1],
        }),
      );
    }
    return [tracked, ...added].filter(Boolean).join('');
  },

  // Add a pattern to .gitignore; `untrack` files also leave the index
  // ("Untrack and Ignore").
  // `pattern` may be a list (ignoring several selected files).
  async ignore(repo, pattern, untrack = []) {
    const patterns = Array.isArray(pattern) ? pattern : [pattern];
    for (const p of patterns)
      if (typeof p !== 'string' || !p.trim() || /[\n\r\0]/.test(p)) throw new Error(`Invalid pattern: ${p}`);
    const file = await rulesFile(repo, '.gitignore');
    const current = await fs.readFile(file, 'utf8').catch(() => '');
    const have = new Set(current.split(/\r?\n/));
    const add = [...new Set(patterns)].filter((p) => !have.has(p));
    if (add.length) {
      await fs.writeFile(file, `${current}${current && !current.endsWith('\n') ? '\n' : ''}${add.join('\n')}\n`);
    }
    if (untrack.length) await git(repo, ['rm', '--cached', '-r', '-q', '--ignore-unmatch', '--', ...literal(untrack)]);
  },

  // Put files back the way they were in `commit` (index and working copy).
  restoreFromCommit(repo, commit, list) {
    return git(repo, ['checkout', sha(commit), '--', ...literal(list)]);
  },

  // A commit's version of a file against the working copy.
  compareFileDiff(repo, commit, file, context = 3, ignoreWs = false) {
    return git(
      repo,
      [
        'diff',
        '--no-color',
        '--no-ext-diff',
        unifiedArg(context),
        ...wsArgs(ignoreWs),
        sha(commit),
        '--',
        ...literal([file]),
      ],
      textOf(repo),
    );
  },

  async readFile(repo, file) {
    const enc = encodings.get(repo);
    const buf = await fs.readFile(await insideReal(repo, file));
    return enc ? decodeText(buf, enc) : buf.toString('utf8');
  },

  async writeFile(repo, file, content) {
    return fs.writeFile(await insideReal(repo, file), String(content));
  },
};
