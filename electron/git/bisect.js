// Bisect: find the commit that brought in a bug by marking commits good or
// bad. Git checks out the commit halfway between the newest good and the
// oldest bad one each time, until one bad commit is left.
const fs = require('node:fs/promises');
const path = require('node:path');
const { git } = require('./run');
const { sha } = require('./validate');

const VERDICTS = ['good', 'bad', 'skip'];

module.exports = {
  // null when no bisect is running. Otherwise the commits marked so far, the
  // commit to test (HEAD), about how many steps are left, and, once found,
  // the first bad commit (`first`), or the commits it could be when only
  // skipped ones are left (`candidates`).
  async bisectState(repo) {
    const startFile = path.resolve(repo, (await git(repo, ['rev-parse', '--git-path', 'BISECT_START'])).trim());
    const original = await fs.readFile(startFile, 'utf8').catch(() => null);
    if (original == null) return null;
    const [refs, head] = await Promise.all([
      git(repo, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/bisect/']),
      git(repo, ['rev-parse', '--verify', '-q', 'HEAD'], { okCodes: [0, 1] }),
    ]);
    let bad = null;
    const good = [];
    const skip = [];
    for (const line of refs.split('\n').filter(Boolean)) {
      const [ref, oid] = line.split(' ');
      if (ref === 'refs/bisect/bad') bad = oid;
      else if (ref.startsWith('refs/bisect/good-')) good.push(oid);
      else if (ref.startsWith('refs/bisect/skip-')) skip.push(oid);
    }
    const state = {
      original: original.trim(),
      head: head.trim() || null,
      bad,
      good,
      skip,
      steps: null,
      first: null,
      candidates: null,
    };
    if (!bad || !good.length) return state;
    // The commits the bug may have started in: reachable from bad, from no good one.
    const left = (await git(repo, ['rev-list', bad, '--not', ...good])).split('\n').filter(Boolean);
    if (left.length === 1) return { ...state, first: bad };
    if (left.every((c) => c === bad || skip.includes(c))) return { ...state, candidates: left };
    const vars = await git(repo, ['rev-list', '--bisect-vars', bad, '--not', ...good]);
    state.steps = Number(/^bisect_steps=(\d+)/m.exec(vars)?.[1] ?? 0) + 1;
    return state;
  },

  // Starts with `bad` (a commit that has the bug) and `good` (one that
  // doesn't); git checks out the first commit to test.
  async bisectStart(repo, bad, good) {
    sha(bad);
    sha(good);
    // Bisect checks out other commits: changes to tracked files would be in the way.
    const changed = await git(repo, ['status', '--porcelain', '--untracked-files=no']);
    if (changed.trim()) throw new Error('Commit or stash your changes first: bisect checks out other commits.');
    await git(repo, ['bisect', 'start', bad, good, '--']);
  },

  // Marks `commit` (default: the one checked out) good, bad or skipped.
  async bisectMark(repo, verdict, commit) {
    if (!VERDICTS.includes(verdict)) throw new Error(`Unknown verdict: ${verdict}`);
    // Exit 2: only skipped commits are left; bisectState lists them.
    await git(repo, ['bisect', verdict, ...(commit ? [sha(commit)] : [])], { okCodes: [0, 2] });
  },

  // Stops bisecting and goes back to the branch it started on.
  async bisectReset(repo) {
    await git(repo, ['bisect', 'reset']);
  },
};
