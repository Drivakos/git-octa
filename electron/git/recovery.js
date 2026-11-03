// Recovery points: what a repository looked like just before a coding agent
// discarded or rewrote something (mcp.js). Each is a commit under
// refs/git-octa/recovery/ whose tree is the working copy, untracked files
// included (not ignored ones), whose first parent is HEAD and whose other
// parents are what the action removes: a deleted branch, tag or stash, or the
// remote commits a force push replaces. The graph leaves these refs out.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { git } = require('./run');
const { hasHead } = require('./shared');
const { sha } = require('./validate');

const PREFIX = 'refs/git-octa/recovery/';
// Older points are deleted when a new one is made.
const KEEP_DAYS = 30;
// The points are the app's own commits, whatever the user's identity or signing setup.
const AUTHOR = {
  GIT_AUTHOR_NAME: 'Git Octa',
  GIT_AUTHOR_EMAIL: 'recovery@gitocta.invalid',
  GIT_COMMITTER_NAME: 'Git Octa',
  GIT_COMMITTER_EMAIL: 'recovery@gitocta.invalid',
};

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
    const commit = (
      await git(
        repo,
        [
          'commit-tree',
          '--no-gpg-sign',
          ...parents.flatMap((p) => ['-p', sha(p)]),
          '-m',
          `Recovery point: before ${label}`,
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
      const old = Date.now() / 1000 - KEEP_DAYS * 86400;
      for (const p of await module.exports.recoveryPoints(repo))
        if (p.time < old) await git(repo, ['update-ref', '-d', p.ref, p.sha]);
      return { ref, sha: commit };
    }
  },

  // Newest first: { ref, sha, time (unix seconds), label }.
  async recoveryPoints(repo) {
    const out = await git(repo, [
      'for-each-ref',
      '--sort=-refname',
      '--format=%(refname)%1f%(objectname)%1f%(committerdate:unix)%1f%(subject)',
      PREFIX,
    ]);
    return out
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [ref, oid, time, subject] = line.split('\x1f');
        return { ref, sha: oid, time: Number(time), label: subject.replace(/^Recovery point: before /, '') };
      });
  },
};
