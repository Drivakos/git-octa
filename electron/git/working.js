// The working copy: status, diffs, staging, discarding, files and patches.
const fs = require('node:fs/promises');
const path = require('node:path');
const { decodeText, encodePatch, encodeText, encodings, textOf } = require('./encoding');
const { git } = require('./run');
const { BLOB_PREVIEW, FILE_TEXT_LIMIT, hasHead, unifiedArg, wsArgs } = require('./shared');
const { files, insideReal, literal, rev, sha } = require('./validate');

// Which multi-step operation (merge, rebase, ...) is in progress, and the
// names shown for it: "Merging <from> into <into>".
async function operationState(repo, st) {
  const gitPath = async (p) => path.resolve(repo, (await git(repo, ['rev-parse', '--git-path', p])).trim());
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
  const into = st.branch ?? (st.oid ? st.oid.slice(0, 7) : 'HEAD');
  for (const dir of ['rebase-merge', 'rebase-apply']) {
    const d = await gitPath(dir);
    const onto = await read(path.join(d, 'onto'));
    if (!onto) continue;
    const head = (await read(path.join(d, 'head-name'))).replace(/^refs\/heads\//, '');
    // "Rebasing commit X out of Y"
    const step = Number(await read(path.join(d, dir === 'rebase-merge' ? 'msgnum' : 'next'))) || null;
    const total = Number(await read(path.join(d, dir === 'rebase-merge' ? 'end' : 'last'))) || null;
    return {
      operation: 'rebase',
      operationFrom: head || into,
      operationInto: await nameOf(onto),
      rebaseStep: step,
      rebaseTotal: total,
    };
  }
  for (const [ref, kind] of [
    ['MERGE_HEAD', 'merge'],
    ['CHERRY_PICK_HEAD', 'cherry-pick'],
    ['REVERT_HEAD', 'revert'],
  ]) {
    if (!(await git(repo, ['rev-parse', '-q', '--verify', ref], { okCodes: [0, 1] })).trim()) continue;
    let from;
    if (kind === 'merge') {
      const msg = await read(await gitPath('MERGE_MSG'));
      from = /^Merge (?:remote-tracking )?branch '([^']+)'/.exec(msg)?.[1];
    }
    return { operation: kind, operationFrom: from ?? (await nameOf(ref)), operationInto: into };
  }
  return { operation: null };
}

// --- conflict prevention ---------------------------------------------------

// Conflict Prevention: guess which branch the current one will
// be merged into (its "base" or target), then do the merge in memory with
// `git merge-tree` to see whether it would conflict. Nothing is written to the
// working tree or the index.

module.exports = {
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
    res.shallow = (await git(repo, ['rev-parse', '--is-shallow-repository'])).trim() === 'true';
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
      if (where === 'worktree') buf = await fs.readFile(await insideReal(repo, file));
      else buf = await git(repo, ['cat-file', 'blob', `${where === 'index' ? '' : rev(where)}:${file}`], { raw: true });
    } catch (e) {
      if (/Invalid revision|outside the repository/.test(e.message)) throw e;
      return null;
    }
    if (buf.length > FILE_TEXT_LIMIT) return { size: buf.length, tooLarge: true };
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
      if (where === 'worktree') buf = await fs.readFile(await insideReal(repo, file));
      else buf = await git(repo, ['cat-file', 'blob', `${where === 'index' ? '' : rev(where)}:${file}`], { raw: true });
    } catch (e) {
      if (/Invalid revision/.test(e.message)) throw e;
      return null;
    }
    return { size: buf.length, data: buf.length <= BLOB_PREVIEW ? buf.toString('base64') : null };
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

  discard(repo, list, untracked) {
    if (untracked) return git(repo, ['clean', '-f', '-q', '--', ...literal(list)]);
    return git(repo, ['restore', '--worktree', '--', ...literal(list)]);
  },

  async discardAll(repo) {
    try {
      await git(repo, ['restore', '--worktree', '--', '.']);
    } catch (e) {
      if (!/did not match/.test(e.message)) throw e;
    }
    await git(repo, ['clean', '-f', '-d', '-q']);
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

  async trackedFiles(repo) {
    return (await git(repo, ['ls-files', '-z'])).split('\0').filter(Boolean);
  },

  // "Create Patch from changes in directory": the staged or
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
  // ("Ignore and Stop Tracking").
  // `pattern` may be a list (ignoring several selected files).
  async ignore(repo, pattern, untrack = []) {
    const patterns = Array.isArray(pattern) ? pattern : [pattern];
    for (const p of patterns)
      if (typeof p !== 'string' || !p.trim() || /[\n\r\0]/.test(p)) throw new Error(`Invalid pattern: ${p}`);
    const file = path.join(repo, '.gitignore');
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
