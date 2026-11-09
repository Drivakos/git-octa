// The commit graph and history: log, refs for the graph, commit details,
// search, blame, file history, Auto-Focus Branches and conflict warnings.
const { textOf } = require('./encoding');
const ops = require('./ops');
const { git } = require('./run');
const { VERIFICATION, emptyTree, parentsOf, parseNameStatus, unifiedArg, wsArgs } = require('./shared');
const { files, literal, name, rev, sha } = require('./validate');

// Base branch rules, as set in Preferences: `origin/main`,
// `origin/**`, `origin/feature/**`, and `!origin/abc` to leave one out. Short
// names mean remote branches; full `refs/...` names are taken as they are.
function ruleMatcher(rules) {
  const escape = (text) => text.replace(/[.+?^$(){}|[\]\\]/g, '\\$&');
  const toRegex = (glob) => {
    const body = glob
      .split(/(\*\*|\*)/)
      .map((part) => (part === '**' ? '.*' : part === '*' ? '[^/]*' : escape(part)))
      .join('');
    return new RegExp(`^${body}$`);
  };
  const full = (p) => (p.startsWith('refs/') ? p : `refs/remotes/${p}`);
  const include = [];
  const exclude = [];
  for (const raw of rules) {
    const r = raw.trim();
    if (!r) continue;
    if (r.startsWith('!')) exclude.push(toRegex(full(r.slice(1).trim())));
    else include.push(toRegex(full(r)));
  }
  return { include, exclude };
}

function checkRules(rules) {
  if (rules == null) return [];
  if (!Array.isArray(rules) || rules.length > 100) throw new Error('Invalid base branch rules');
  for (const r of rules)
    if (typeof r !== 'string' || /[\0\n\r]/.test(r)) throw new Error(`Invalid base branch rule: ${r}`);
  return rules;
}

// The refs that may be a base branch: by default every remote branch,
// or every local branch in a repository without remotes; never
// the current branch or a symbolic ref like origin/HEAD. The branch's copy on
// a remote (origin/feature for feature) is kept apart as `upstream`: it is
// the last resort, so every branch has something to be checked against.
async function baseCandidates(repo, branch, rules) {
  const out = await git(repo, [
    'for-each-ref',
    '--format=%(refname)%1f%(objectname)%1f%(symref)%1f%(upstream)',
    'refs/heads',
    'refs/remotes',
  ]);
  const refs = out
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [ref, oid, symref, upstream] = l.split('\x1f');
      return { ref, oid, symref, upstream };
    });
  // A branch tracking origin/main (not origin/<itself>) is meant to merge
  // there, so that upstream stays an ordinary candidate.
  const own = refs.find((r) => r.ref === `refs/heads/${branch}`)?.upstream;
  const sameBranch = own && own.replace(/^refs\/remotes\/[^/]+\//, '') === branch ? own : null;
  const { include, exclude } = ruleMatcher(rules);
  const allowed = (r) =>
    !exclude.some((re) => re.test(r.ref)) && (!include.length || include.some((re) => re.test(r.ref)));
  const hasRemotes = refs.some((r) => !r.symref && r.ref.startsWith('refs/remotes/'));
  const inScope = (r) => include.length || r.ref.startsWith(hasRemotes ? 'refs/remotes/' : 'refs/heads/');
  const list = refs.filter(
    (r) => !r.symref && r.ref !== `refs/heads/${branch}` && r.ref !== sameBranch && inScope(r) && allowed(r),
  );
  const upstream = sameBranch ? (refs.find((r) => r.ref === sameBranch && allowed(r)) ?? null) : null;
  return { all: refs, list, upstream };
}

// The branch the current one will most likely be merged into. First
// trust the reflog's "branch: Created from X" (unless the branch was reset
// since), then git's own guess, `%(is-base:HEAD)`, then the remote's default
// branch. The default branch itself (main) and any branch left without a
// target are compared with their upstream: a pull that would conflict.
async function detectBase(repo, branch, headSha, rules) {
  const { all, list, upstream } = await baseCandidates(repo, branch, rules);
  const fromUpstream = () => (upstream ? { ...upstream, source: 'upstream' } : null);
  const byRef = new Map(list.map((r) => [r.ref, r]));

  // main / master (or whatever origin/HEAD names) has no branch to merge into.
  const remoteHead = all.find((r) => r.symref && r.symref === upstream?.ref);
  if (remoteHead || /^(main|master)$/.test(branch)) return fromUpstream();
  if (!list.length) return fromUpstream();

  const reflog = await git(repo, ['log', '-g', '--format=%gs', `refs/heads/${branch}`], { okCodes: [0, 128] });
  const created = /^branch: Created from (.+)$/m.exec(reflog)?.[1]?.trim();
  if (created && created !== 'HEAD' && !/^(reset: moving to|branch: Reset to) /m.test(reflog)) {
    // A local start point counts through its upstream.
    const local = all.find((r) => r.ref === `refs/heads/${created}`);
    const tries = [local?.upstream, `refs/remotes/${created}`, `refs/heads/${created}`, created];
    const hit = tries.find((t) => t && byRef.has(t));
    if (hit) return { ...byRef.get(hit), source: 'reflog' };
  }

  try {
    const out = await git(repo, [
      'for-each-ref',
      `--format=%(refname)%1f%(is-base:${headSha})`,
      '--no-contains',
      headSha,
      ...list.map((r) => r.ref),
    ]);
    const line = out.split('\n').find((l) => l.split('\x1f')[1]?.trim());
    if (line) return { ...byRef.get(line.split('\x1f')[0]), source: 'is-base' };
  } catch {
    // git older than 2.48 has no %(is-base); use the default branch below.
  }

  // The remote's default branch (origin/HEAD), else main / master.
  const head = all.find((r) => r.symref && byRef.has(r.symref));
  const fallback = head ? byRef.get(head.symref) : list.find((r) => /\/(main|master)$/.test(r.ref));
  return fallback ? { ...fallback, source: 'default' } : fromUpstream();
}

const shortRef = (ref) => ref.replace(/^refs\/(heads|remotes)\//, '');

// The commits the graph walks. `view.hide` leaves branches out; `view.focus`
// shows only those branches (and HEAD). Both take full ref names.
async function graphRevs(repo, view = {}) {
  const refname = (r) => {
    if (typeof r !== 'string' || !/^refs\/(heads|remotes)\/[^\0\n\r]+$/.test(r)) throw new Error(`Invalid ref: ${r}`);
    return r;
  };
  const focus = (view.focus ?? []).map(refname);
  const hide = (view.hide ?? []).map(refname);
  // A stash enters the graph as its index commit (the
  // stash's second parent, whose only parent is the commit the stash was
  // made on), so the walk reaches stash bases no branch points at any more.
  const stashIndexes = focus.length
    ? []
    : (await git(repo, ['log', '-g', '--format=%P', 'refs/stash'], { okCodes: [0, 128] }))
        .split('\n')
        .map((l) => l.split(' ')[1])
        .filter(Boolean);
  // Notes commits, `git maintenance`'s background prefetch refs and the
  // agents' recovery points (recovery.js) aren't history: --all would draw
  // them as extra lines (prefetch ones before the user ever fetched them).
  const which = focus.length
    ? [...focus, 'HEAD']
    : [
        '--exclude=refs/stash',
        '--exclude=refs/notes/*',
        '--exclude=refs/prefetch/*',
        '--exclude=refs/git-octa/*',
        ...hide.map((r) => `--exclude=${r}`),
        '--all',
        ...stashIndexes,
      ];
  return { which, stashIndexes };
}

module.exports = {
  // The graph's commits (see graphRevs for `view`).
  async log(repo, limit = 3000, view = {}) {
    const { which, stashIndexes } = await graphRevs(repo, view);
    const out = await git(repo, [
      // limit 0 loads every commit (Preferences > General > Show All Commits).
      // The graph is in commit-date order, children before parents.
      'log',
      ...which,
      '--date-order',
      ...(Number(limit) === 0 ? [] : [`--max-count=${Math.max(1, Number(limit) || 3000)}`]),
      '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%ct%x1f%s%x1f%b%x1e',
      '--',
    ]);
    const indexes = new Set(stashIndexes);
    return out
      .split('\x1e')
      .map((s) => s.replace(/^\n/, ''))
      .filter(Boolean)
      .map((rec) => {
        const [hash, parents, author, email, time, subject, body = ''] = rec.split('\x1f');
        const description =
          body
            .split('\n')
            .map((l) => l.trim())
            .find(Boolean) ?? '';
        const c = {
          sha: hash,
          parents: parents ? parents.split(' ') : [],
          author,
          email,
          time: Number(time),
          subject,
          description,
        };
        if (indexes.has(hash)) c.stashIndex = true;
        return c;
      });
  },

  // The graph's Changes column: files changed and lines added / deleted per
  // commit, against its first parent (a stash against the commit it was made
  // on). Binary files count as changed with no lines.
  async commitStats(repo, shas) {
    const list = [
      ...new Set((Array.isArray(shas) ? shas : []).filter((s) => typeof s === 'string' && /^[0-9a-f]{40,64}$/.test(s))),
    ].slice(0, 500);
    if (!list.length) return {};
    const walk = (revs) =>
      git(
        repo,
        ['log', '--stdin', '--no-walk=unsorted', '--numstat', '--diff-merges=first-parent', '--format=%x1e%H', '--'],
        { input: `${revs.join('\n')}\n` },
      );
    // A commit that is gone (history rewritten since the graph loaded) fails
    // the whole walk; walk again without it.
    const out = await walk(list).catch(async () => {
      const known = await git(repo, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], {
        input: `${list.join('\n')}\n`,
      });
      const commits = known
        .split('\n')
        .filter((l) => l.endsWith(' commit'))
        .map((l) => l.split(' ')[0]);
      return commits.length ? walk(commits) : '';
    });
    const stats = {};
    for (const rec of out.split('\x1e').filter(Boolean)) {
      const [hash, ...lines] = rec.split('\n');
      const s = { files: 0, additions: 0, deletions: 0 };
      for (const line of lines) {
        const m = /^(\d+|-)\t(\d+|-)\t/.exec(line);
        if (!m) continue;
        s.files++;
        s.additions += Number(m[1]) || 0;
        s.deletions += Number(m[2]) || 0;
      }
      stats[hash.trim()] = s;
    }
    return stats;
  },

  // "Auto-Focus Branches": the branches worth showing next to the
  // checked-out one (full ref names). That is the branch and its upstream,
  // plus its base: the target of its open pull request (`prBase`), else the
  // branch it was created from, else the default branch with the local
  // branches tracking it. Empty on a detached HEAD.
  async autoFocusBranches(repo, prBase) {
    const head = (await git(repo, ['symbolic-ref', '--quiet', 'HEAD'], { okCodes: [0, 1] })).trim();
    if (!head.startsWith('refs/heads/')) return [];
    const [out, remotes] = await Promise.all([
      git(repo, ['for-each-ref', '--format=%(refname)%1f%(upstream)%1f%(symref)', 'refs/heads', 'refs/remotes']),
      ops.remotes(repo),
    ]);
    const upstream = new Map();
    for (const line of out.split('\n').filter(Boolean)) {
      const [ref, up, symref] = line.split('\x1f');
      if (!symref) upstream.set(ref, up);
    }
    const names = remotes.map((r) => r.name).sort((a, b) => b.length - a.length);
    // refs/remotes/<remote>/<branch> -> [remote, branch]
    const split = (ref) => {
      const rest = ref.slice('refs/remotes/'.length);
      const remote = names.find((n) => rest.startsWith(`${n}/`));
      return remote ? [remote, rest.slice(remote.length + 1)] : [null, rest];
    };
    const isRemote = (ref) => ref?.startsWith('refs/remotes/');
    const headRemote = isRemote(upstream.get(head)) ? split(upstream.get(head))[0] : null;
    // A branch name to a ref: `<remote>/<name>`, else the local branch (or
    // the head's remote's branch), else any branch of that name.
    const resolve = (name) => {
      if (!name) return null;
      if (upstream.has(`refs/remotes/${name}`)) return `refs/remotes/${name}`;
      let local = null;
      let remote = null;
      for (const ref of upstream.keys()) {
        if (isRemote(ref)) {
          const [r, branch] = split(ref);
          if (branch !== name) continue;
          if (headRemote && r === headRemote) return ref;
          remote ??= ref;
        } else if (ref === `refs/heads/${name}`) {
          if (!headRemote) return ref;
          local = ref;
        }
      }
      return local ?? remote;
    };

    let base = prBase ? resolve(prBase) : null;
    if (!base) {
      const reflog = await git(repo, ['log', '-g', '--format=%gs', head], { okCodes: [0, 128] });
      const created = /^branch: Created from (.+)$/m.exec(reflog)?.[1]?.trim();
      base = [`refs/heads/${created}`, `refs/remotes/${created}`].find((r) => created && upstream.has(r)) ?? null;
    }
    if (base === head) base = null;

    const shown = new Set();
    const add = (ref) => {
      if (ref && upstream.has(ref)) shown.add(ref);
    };
    // A local branch counts through its upstream; one without stands for itself.
    const addBranch = (ref) => {
      if (upstream.get(ref)) add(upstream.get(ref));
      else add(ref);
    };
    add(head);
    add(upstream.get(head));
    if (base) {
      if (isRemote(base)) add(base);
      else addBranch(base);
      return [...shown];
    }

    // The default branch: the remote's (origin's first), then
    // init.defaultBranch, then main or master.
    const target = async (remote) =>
      (await git(repo, ['symbolic-ref', '--quiet', `refs/remotes/${remote}/HEAD`], { okCodes: [0, 1, 128] })).trim();
    const remote = remotes.find((x) => x.name === 'origin') ?? remotes[0];
    let def = remote ? await target(remote.name) : '';
    if (!def) {
      const configured = (await git(repo, ['config', '--get', 'init.defaultBranch'], { okCodes: [0, 1] })).trim();
      def = [configured, 'main', 'master'].map((n) => n && `refs/heads/${n}`).find((r) => r && upstream.has(r)) ?? '';
    }
    if (!def) return [...shown];
    const defRef = upstream.has(def) ? def : resolve(def.replace(/^refs\/(heads|remotes)\//, ''));
    if (isRemote(defRef)) {
      add(defRef);
      for (const [ref, up] of upstream) if (up === defRef) add(ref);
    } else if (defRef) {
      add(defRef);
      add(upstream.get(defRef));
    }
    return [...shown];
  },

  // Would merging the current branch into its base branch conflict? Returns
  // the base (with how it was found), the files that would conflict, and how
  // far the two branches have diverged. `rules` are the repository's base
  // branch rules (see ruleMatcher).
  async conflictCheck(repo, rules) {
    checkRules(rules);
    const branch = (await git(repo, ['symbolic-ref', '-q', '--short', 'HEAD'], { okCodes: [0, 1] })).trim();
    if (!branch) return { branch: null, base: null };
    const headSha = (await git(repo, ['rev-parse', '-q', '--verify', 'HEAD^{commit}'], { okCodes: [0, 1] })).trim();
    if (!headSha) return { branch, base: null };
    const base = await detectBase(repo, branch, headSha, rules ?? []);
    if (!base) return { branch, headSha, base: null };
    const remote = base.ref.startsWith('refs/remotes/') ? shortRef(base.ref).split('/')[0] : null;
    const info = {
      branch,
      headSha,
      base: { ref: base.ref, name: shortRef(base.ref), sha: base.oid, remote, source: base.source },
    };
    try {
      // With --name-only -z: the merged tree, then each conflicted path.
      const out = await git(
        repo,
        ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', base.ref, headSha],
        { okCodes: [0, 1] },
      );
      info.conflicts = out.split('\0').slice(1).filter(Boolean);
    } catch (e) {
      // e.g. unrelated histories: nothing sensible to compare.
      return { ...info, conflicts: [], error: e.message.split('\n')[0] };
    }
    const [behind, ahead] = (await git(repo, ['rev-list', '--left-right', '--count', `${base.ref}...${headSha}`]))
      .trim()
      .split(/\s+/)
      .map(Number);
    return { ...info, behind, ahead };
  },

  async commitInfo(repo, commit) {
    const [out, raw] = await Promise.all([
      git(repo, [
        'show',
        '-s',
        '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ce%x1f%ct%x1f%G?%x1f%GS%x1f%GK%x1f%GT%x1f%B',
        sha(commit),
      ]),
      git(repo, ['cat-file', 'commit', commit]),
    ]);
    const [hash, parents, author, email, time, committer, committerEmail, commitTime, check, signer, key, trust, body] =
      out.split('\x1f');
    // The signature itself is a "gpgsig" header; %G? says whether it checks out.
    const header = raw.slice(0, raw.indexOf('\n\n'));
    let signature = null;
    if (/^gpgsig(-sha256)? /m.test(header)) {
      const type = /BEGIN SSH SIGNATURE/.test(header) ? 'ssh' : 'gpg';
      const allowed =
        type === 'ssh' &&
        (await git(repo, ['config', '--get', 'gpg.ssh.allowedSignersFile'], { okCodes: [0, 1] })).trim();
      const message =
        VERIFICATION[check] ??
        (type === 'ssh' && !allowed
          ? 'gpg.ssh.allowedSignersFile needs to be configured and exist for ssh signature verification'
          : "Can't check the signature");
      signature = {
        type,
        status: check,
        valid: check === 'G',
        signer,
        key,
        trust: trust === 'undefined' ? '' : trust,
        message,
      };
    }
    return {
      sha: hash,
      parents: parents ? parents.split(' ') : [],
      author,
      email,
      time: Number(time),
      committer,
      committerEmail,
      commitTime: Number(commitTime),
      message: body.replace(/\n+$/, ''),
      signature,
    };
  },

  async commitFiles(repo, commit) {
    const parents = await parentsOf(repo, commit);
    const out = parents.length
      ? await git(repo, ['diff', '--name-status', '-z', '-M', `${commit}^1`, commit])
      : await git(repo, ['diff-tree', '--root', '-r', '-M', '--no-commit-id', '--name-status', '-z', commit]);
    return parseNameStatus(out);
  },

  async commitFileDiff(repo, commit, file, orig, context = 3, ignoreWs = false) {
    const pathspec = literal(orig ? [orig, file] : [file]);
    const unified = unifiedArg(context);
    const parents = await parentsOf(repo, commit);
    if (!parents.length)
      return git(
        repo,
        ['show', '--no-color', '--no-ext-diff', unified, ...wsArgs(ignoreWs), '--format=', commit, '--', ...pathspec],
        textOf(repo),
      );
    return git(
      repo,
      [
        'diff',
        '--no-color',
        '--no-ext-diff',
        unified,
        ...wsArgs(ignoreWs),
        '-M',
        `${commit}^1`,
        commit,
        '--',
        ...pathspec,
      ],
      textOf(repo),
    );
  },

  // Several selected commits shown as one change: `from` (null: before the
  // first commit) to `to`.
  async rangeFiles(repo, from, to) {
    const base = from ? rev(from) : await emptyTree(repo);
    return parseNameStatus(await git(repo, ['diff', '--name-status', '-z', '-M', base, rev(to)]));
  },

  async rangeFileDiff(repo, from, to, file, orig, context = 3, ignoreWs = false) {
    const pathspec = literal(orig ? [orig, file] : [file]);
    const unified = unifiedArg(context);
    const base = from ? rev(from) : await emptyTree(repo);
    return git(
      repo,
      ['diff', '--no-color', '--no-ext-diff', unified, ...wsArgs(ignoreWs), '-M', base, rev(to), '--', ...pathspec],
      textOf(repo),
    );
  },

  // Where a pull request's head left its base (its changes are this to the
  // head), or null while either commit isn't in the repository.
  async mergeBase(repo, a, b) {
    const out = (await git(repo, ['merge-base', sha(a), sha(b)], { okCodes: [0, 1, 128] }).catch(() => '')).trim();
    return /^[0-9a-f]{40,64}$/.test(out) ? out : null;
  },

  async fileHistory(repo, file) {
    const out = await git(repo, [
      'log',
      '--follow',
      '--max-count=500',
      '--name-status',
      '--format=%x1e%H%x1f%an%x1f%ae%x1f%at%x1f%s',
      '--',
      ...literal([file]),
    ]);
    return out
      .split('\x1e')
      .filter((r) => r.trim())
      .map((rec) => {
        const [head, ...rest] = rec.split('\n');
        const [hash, author, email, time, subject] = head.split('\x1f');
        const change = rest.find((l) => l.includes('\t'))?.split('\t') ?? [];
        const status = (change[0] ?? 'M')[0];
        const renamed = status === 'R' || status === 'C';
        return {
          sha: hash,
          author,
          email,
          time: Number(time),
          subject,
          status,
          path: (renamed ? change[2] : change[1]) ?? file,
          orig: renamed ? change[1] : undefined,
        };
      });
  },

  // The history of lines `start`..`end` (1-based, inclusive) of `file` as it
  // is at commit `at`, or in the working copy when there is none, newest
  // first: each commit that changed them, with the patch of just those lines
  // and the file's path at that commit. git log -L follows the lines through
  // moves and renames.
  async lineHistory(repo, file, start, end, at) {
    files([file]);
    if (/[\n\r]/.test(file)) throw new Error(`Invalid path: ${file}`);
    let [a, b] = [start, end].map(Number);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < a)
      throw new Error(`Invalid lines: ${start}–${end}`);
    // git log -L reads the lines at HEAD: working copy lines map to HEAD's
    // across uncommitted changes, leaving out the lines that are new.
    if (!at) {
      const diff = await git(
        repo,
        ['diff', '--no-color', '--no-ext-diff', '-U0', 'HEAD', '--', ...literal([file])],
        textOf(repo),
      ).catch(() => '');
      const hunks = [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((m) => ({
        oc: m[2] == null ? 1 : Number(m[2]),
        ns: Number(m[3]),
        nc: m[4] == null ? 1 : Number(m[4]),
      }));
      const toHead = (/** @type {number} */ n) => {
        let shift = 0;
        for (const h of hunks) {
          if (h.nc && n >= h.ns && n < h.ns + h.nc) return null;
          if (h.nc ? n < h.ns + h.nc : n <= h.ns) break;
          shift += h.oc - h.nc;
        }
        return n + shift;
      };
      const kept = [];
      for (let n = a; n <= b; n++) {
        const h = toHead(n);
        if (h != null) kept.push(h);
      }
      if (!kept.length) throw new Error(a === b ? 'This line isn’t committed yet' : 'These lines aren’t committed yet');
      [a, b] = [kept[0], kept[kept.length - 1]];
    }
    const out = await git(
      repo,
      [
        '-c',
        'core.quotePath=false',
        'log',
        '--no-color',
        '--max-count=200',
        `-L${a},${b}:${file}`,
        '--format=%x1e%H%x1f%an%x1f%ae%x1f%at%x1f%s',
        ...(at ? [sha(at)] : []),
      ],
      textOf(repo),
    );
    return out
      .split('\x1e')
      .filter((r) => r.trim())
      .map((rec) => {
        const nl = rec.indexOf('\n');
        const [hash, author, email, time, subject] = rec.slice(0, nl < 0 ? undefined : nl).split('\x1f');
        const patch = nl < 0 ? '' : rec.slice(nl + 1).replace(/^\n+/, '');
        // The path after the change, or before it for a deletion. git quotes a
        // name with odd characters whole ("b/a\tb"); octal escapes aren't JSON.
        const named = /^\+\+\+ ("?)b\/(.*)\1$/m.exec(patch) ?? /^--- ("?)a\/(.*)\1$/m.exec(patch);
        let at = file;
        if (named) {
          try {
            at = named[1] ? JSON.parse(`"${named[2]}"`) : named[2];
          } catch {
            at = file;
          }
        }
        return { sha: hash, author, email, time: Number(time), subject, path: at, patch };
      });
  },

  // Line-by-line authorship. `rev` blames a commit; omitted, the working copy.
  async blame(repo, file, rev) {
    const out = await git(
      repo,
      ['blame', '--porcelain', ...(rev ? [sha(rev)] : []), '--', ...files([file])],
      textOf(repo),
    );
    const commits = new Map();
    const lines = [];
    let current = null;
    for (const line of out.split('\n')) {
      const head = /^([0-9a-f]{40,64}) \d+ (\d+)/.exec(line);
      if (head) {
        if (!commits.has(head[1])) commits.set(head[1], { sha: head[1] });
        current = commits.get(head[1]);
        continue;
      }
      if (!current) continue;
      if (line.startsWith('\t')) lines.push({ sha: current.sha, text: line.slice(1) });
      else if (line.startsWith('author ')) current.author = line.slice(7);
      else if (line.startsWith('author-mail ')) current.email = line.slice(12).replace(/[<>]/g, '');
      else if (line.startsWith('author-time ')) current.time = Number(line.slice(12));
      else if (line.startsWith('summary ')) current.summary = line.slice(8);
    }
    return { lines, commits: Object.fromEntries(commits) };
  },

  // The commit a git-octa:// link names (a sha or a branch).
  async resolveCommit(repo, revision) {
    name(revision);
    try {
      return (await git(repo, ['rev-parse', '--verify', `${revision}^{commit}`])).trim();
    } catch {
      throw new Error(`${revision} is not a commit in ${repo}`);
    }
  },

  // Commit search over the whole history the graph walks, not only the
  // loaded commits: full messages (subject and body), authors, and a sha
  // prefix. Each match comes with its row in the graph's order, so the
  // graph can load that far.
  // The reflog of HEAD, or of a branch (`branch`): where it pointed, newest
  // first, with git's note of what moved it ("checkout: moving from a to b",
  // "commit: …", "reset: moving to …"). `lost`: the commit is on no branch,
  // tag or other ref any more, so the reflog is the way back to it.
  async reflog(repo, branch = '', limit = 100) {
    const ref = branch ? `refs/heads/${name(branch)}` : 'HEAD';
    const n = Math.max(1, Math.min(1000, Math.floor(Number(limit)) || 100));
    const out = await git(
      repo,
      ['log', '-g', `-n${n}`, '--no-color', '--format=%H%x1f%gd%x1f%gs%x1f%ct%x1f%s%x1e', ref, '--'],
      { okCodes: [0, 128] },
    );
    const entries = out
      .split('\x1e')
      .map((r) => r.trim())
      .filter(Boolean)
      .map((r) => {
        const [hash, selector, action, time, subject] = r.split('\x1f');
        return { sha: hash, selector, action, time: Number(time), subject };
      });
    if (!entries.length) return [];
    // Commits reachable from an entry but from no ref; an entry is lost when it is one of them.
    const unreachable = new Set(
      (
        await git(repo, ['rev-list', '--stdin', '--not', '--all'], {
          input: `${[...new Set(entries.map((e) => e.sha))].join('\n')}\n`,
        })
      )
        .split('\n')
        .filter(Boolean),
    );
    return entries.map((e) => ({ ...e, lost: unreachable.has(e.sha) }));
  },

  // `by`: 'message' (the message, author or a sha prefix), 'change' (an added
  // or removed line contains the text) or 'path' (a changed file's path
  // contains it). Case is ignored.
  async searchCommits(repo, query, view = {}, by = 'message') {
    const q = String(query ?? '').trim();
    if (!q || /[\0\n\r]/.test(q)) return [];
    if (!['message', 'change', 'path'].includes(by)) throw new Error(`Unknown search: ${by}`);
    const { which } = await graphRevs(repo, view);
    const base = ['log', ...which, '--date-order', '--format=%H'];
    /** @type {string[][]} */
    const searches =
      by === 'change'
        ? // -G takes an extended regular expression: the text is escaped to match as typed.
          [[...base, '-i', `-G${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`]]
        : by === 'path'
          ? (() => {
              const g = q.replace(/[*?[\]\\]/g, '\\$&');
              // A file whose name contains it, or a file in a folder whose name does.
              return [[...base, '--', `:(glob,icase)**/*${g}*`, `:(glob,icase)**/*${g}*/**`]];
            })()
          : [
              [...base, '-i', '--fixed-strings', `--grep=${q}`],
              [...base, '-i', '--fixed-strings', `--author=${q}`],
            ];
    const [all, ...found] = await Promise.all([git(repo, base), ...searches.map((a) => git(repo, a))]);
    const hit = new Set(found.flatMap((o) => o.split('\n')).filter(Boolean));
    const prefix = by === 'message' && /^[0-9a-f]{4,64}$/i.test(q) ? q.toLowerCase() : null;
    return all
      .split('\n')
      .filter(Boolean)
      .map((h, index) => ({ sha: h, index }))
      .filter((c) => hit.has(c.sha) || (prefix && c.sha.startsWith(prefix)));
  },
};
