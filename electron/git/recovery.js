// Recovery points: what a repository looked like just before a coding agent
// discarded or rewrote something, or when it asked to keep one (mcp.js).
// They stay until the user deletes them. Each is a commit under
// refs/git-octa/recovery/ whose tree is the working copy, untracked files
// included (not ignored ones), whose first parent is HEAD and whose other
// parents are what the action removes: a deleted branch, tag or stash, or the
// remote commits a force push replaces. Its message says what was about to
// happen and, on a branch, a "Branch: <name>" line. The graph leaves these
// refs out; the left panel lists them, and the app restores from them.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { git } = require('./run');
const { hasHead } = require('./shared');
const { files, literal, sha } = require('./validate');

const PREFIX = 'refs/git-octa/recovery/';
// The points are the app's own commits, whatever the user's identity or signing setup.
const AUTHOR = {
  GIT_AUTHOR_NAME: 'Git Octa',
  GIT_AUTHOR_EMAIL: 'recovery@gitocta.invalid',
  GIT_COMMITTER_NAME: 'Git Octa',
  GIT_COMMITTER_EMAIL: 'recovery@gitocta.invalid',
};

// Only refs this module made: a recovery point is deleted and restored from,
// so nothing else may be passed in its place.
function pointRef(value) {
  if (typeof value !== 'string' || !/^refs\/git-octa\/recovery\/[0-9A-Za-z-]+$/.test(value))
    throw new Error(`Invalid recovery point: ${value}`);
  return value;
}

// The working copy as a tree, through a copy of the index (so only changed
// files are hashed again), leaving the real index alone.
async function workingTree(repo) {
  const index = path.resolve(repo, (await git(repo, ['rev-parse', '--git-path', 'index'])).trim());
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'git-octa-recovery-'));
  const env = { GIT_INDEX_FILE: path.join(dir, 'index') };
  try {
    await fs.copyFile(index, env.GIT_INDEX_FILE).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
    });
    await git(repo, ['add', '-A'], { env });
    return (await git(repo, ['write-tree'], { env })).trim();
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

module.exports = {
  // `label` says what is about to happen ("delete_branch feature"); `keep`
  // are commit shas to keep reachable. Resolves { ref, sha }.
  async recoveryPoint(repo, label, keep = []) {
    if (typeof label !== 'string' || /[\0\n\r]/.test(label)) throw new Error('Invalid recovery label');
    const parents = [...((await hasHead(repo)) ? [(await git(repo, ['rev-parse', 'HEAD'])).trim()] : []), ...keep];
    const branch = (await git(repo, ['symbolic-ref', '--short', '-q', 'HEAD'], { okCodes: [0, 1] })).trim();
    const commit = (
      await git(
        repo,
        [
          'commit-tree',
          '--no-gpg-sign',
          ...parents.flatMap((p) => ['-p', sha(p)]),
          '-m',
          `Recovery point: before ${label}`,
          ...(branch ? ['-m', `Branch: ${branch}`] : []),
          await workingTree(repo),
        ],
        { env: AUTHOR },
      )
    ).trim();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    for (let n = 1; ; n++) {
      const ref = `${PREFIX}${stamp}${n > 1 ? `-${n}` : ''}`;
      // '' as the old value: only if the ref doesn't exist yet.
      const made = await git(repo, ['update-ref', ref, commit, '']).then(
        () => true,
        () => false,
      );
      if (!made && n < 100) continue;
      if (!made) throw new Error('Could not save a recovery point');
      return { ref, sha: commit };
    }
  },

  // Newest first: { ref, sha, time (unix seconds), label, branch (null when
  // HEAD was detached or the point predates the Branch line), head (HEAD then,
  // null in a repository without commits), removed (the commits the action
  // took away: a deleted branch, tag or stash, or force-pushed-over commits) }.
  async recoveryPoints(repo) {
    const out = await git(repo, [
      'for-each-ref',
      '--sort=-refname',
      '--format=%(refname)%1f%(objectname)%1f%(committerdate:unix)%1f%(parent)%1f%(subject)%1f%(contents:body)%1e',
      PREFIX,
    ]);
    return out
      .split('\x1e')
      .map((record) => record.replace(/^\n/, ''))
      .filter(Boolean)
      .map((record) => {
        const [ref, oid, time, parents, subject, body = ''] = record.split('\x1f');
        const [head = null, ...removed] = parents.split(' ').filter(Boolean);
        return {
          ref,
          sha: oid,
          time: Number(time),
          label: subject.replace(/^Recovery point: before /, ''),
          branch: /^Branch: (.+)$/m.exec(body)?.[1].trim() ?? null,
          head,
          removed,
        };
      });
  },

  // How the working copy now differs from a recovery point, as
  // { path, status } with the status of going from the point to now: 'A' a
  // file that is new since, 'D' one that is gone since, 'M' changed since.
  // Untracked files count on both sides, as the point keeps them.
  async recoveryChanges(repo, ref) {
    const [then, now] = await Promise.all([
      git(repo, ['rev-parse', `${pointRef(ref)}^{tree}`]).then((t) => t.trim()),
      workingTree(repo),
    ]);
    const out = await git(repo, ['diff-tree', '-r', '-z', '--no-renames', '--name-status', then, now]);
    const parts = out.split('\0').filter(Boolean);
    const list = [];
    for (let i = 0; i + 1 < parts.length; i += 2) list.push({ status: parts[i], path: parts[i + 1] });
    return list;
  },

  // Writes the point's version of `list` (every file in it when empty) into
  // the working copy, after saving the current state as another point. The
  // index, the branch and files the point doesn't have are left alone.
  // Resolves the new point's ref.
  async restoreRecoveryFiles(repo, ref, list = []) {
    pointRef(ref);
    const inPoint = new Set((await git(repo, ['ls-tree', '-r', '-z', '--name-only', ref])).split('\0').filter(Boolean));
    const paths = (list.length ? files(list) : [...inPoint]).filter((p) => inPoint.has(p));
    if (!paths.length) throw new Error('None of those files are in the recovery point');
    const saved = await module.exports.recoveryPoint(repo, 'restoring files from a recovery point');
    await git(repo, ['restore', `--source=${ref}`, '--worktree', '--', ...literal(paths)]);
    return { recoveryPoint: saved.ref, restored: paths.length };
  },

  // Puts the point's branch back on the commit it was on and the working copy
  // back the way it was, untracked files included, after saving the current
  // state as another point (which keeps the commits and files this takes
  // away). Only on that branch, and not during a rebase. Untracked files
  // created since stay.
  async rollbackToRecovery(repo, ref) {
    const point = (await module.exports.recoveryPoints(repo)).find((p) => p.ref === pointRef(ref));
    if (!point) throw new Error('That recovery point no longer exists');
    if (!point.head) throw new Error('This recovery point has no commit to go back to');
    const current = (await git(repo, ['symbolic-ref', '--short', '-q', 'HEAD'], { okCodes: [0, 1] })).trim();
    if (!point.branch || point.branch !== current)
      throw new Error(
        point.branch
          ? `Check out ${point.branch} first: this recovery point was saved on it`
          : 'This recovery point was saved without a branch, so it can only restore files',
      );
    const state = (await git(repo, ['rev-parse', '--git-path', 'rebase-merge', '--git-path', 'rebase-apply']))
      .split('\n')
      .filter(Boolean)
      .map((p) => path.resolve(repo, p.trim()));
    for (const dir of state)
      if (
        await fs.stat(dir).then(
          () => true,
          () => false,
        )
      )
        throw new Error('Finish or abort the rebase first');
    const saved = await module.exports.recoveryPoint(repo, `putting ${current} back to before ${point.label}`);
    await git(repo, ['reset', '--hard', '-q', sha(point.head)]);
    // No-overlay restore: tracked files the point doesn't have are removed,
    // as they were missing from the working copy then.
    await git(repo, ['restore', `--source=${ref}`, '--worktree', '--', ':/']);
    return { recoveryPoint: saved.ref };
  },

  async deleteRecoveryPoint(repo, ref) {
    return git(repo, ['update-ref', '-d', pointRef(ref)]);
  },

  // Deletes every point saved before `before` (unix seconds), or every point
  // when it is 0. Each ref goes only if it still holds the commit listed, in
  // one transaction. Resolves how many went.
  async deleteRecoveryPoints(repo, before = 0) {
    if (typeof before !== 'number' || !Number.isFinite(before) || before < 0)
      throw new Error('Invalid recovery point cutoff');
    const gone = (await module.exports.recoveryPoints(repo)).filter((p) => !before || p.time < before);
    if (gone.length)
      await git(repo, ['update-ref', '--stdin'], {
        input: gone.map((p) => `delete ${pointRef(p.ref)} ${sha(p.sha)}\n`).join(''),
      });
    return gone.length;
  },

  // The space on disk that only recovery points keep: the files and commits
  // no branch, tag, remote branch or stash has. null when there are no points,
  // or when this git can't say (--disk-usage came in git 2.38).
  async recoveryDiskUsage(repo) {
    if (!(await module.exports.recoveryPoints(repo)).length) return null;
    const out = await git(
      repo,
      ['rev-list', '--objects', '--disk-usage', `--glob=${PREFIX}*`, '--not', `--exclude=${PREFIX}*`, '--all'],
      { okCodes: [0, 128, 129] },
    ).catch(() => '');
    const bytes = Number(out.trim());
    return out.trim() && Number.isFinite(bytes) ? bytes : null;
  },
};
