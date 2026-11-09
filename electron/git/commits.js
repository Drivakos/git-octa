// Making and rewriting commits: commit, amend, reword, regroup, cherry-pick,
// revert, reset, patches and AI context.
const fs = require('node:fs/promises');
const path = require('node:path');
const ops = require('./ops');
const { gitDir } = require('./repo');
const { git } = require('./run');
const { branchExists, emptyTree, hasHead, parentsOf, signHint, withAutoStash } = require('./shared');
const { sha } = require('./validate');

// The change between `base` and `tip`, cut into units the AI can group into
// commits: each hunk of a plainly modified file, or a whole file when it is
// added, deleted, renamed, binary or changes mode (those don't split).
async function changeUnits(repo, base, tip) {
  const diff = await git(repo, [
    'diff',
    '--binary',
    '--full-index',
    '-M',
    '--no-color',
    '--no-ext-diff',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    base,
    tip,
  ]);
  const units = [];
  for (const section of diff.split(/^(?=diff --git )/m).filter((x) => x.startsWith('diff --git '))) {
    const at = section.search(/^@@ /m);
    const header = at === -1 ? section : section.slice(0, at);
    const file =
      /^\+\+\+ b\/(.*)$/m.exec(header)?.[1] ??
      /^--- a\/(.*)$/m.exec(header)?.[1] ??
      /^rename to (.*)$/m.exec(header)?.[1] ??
      /^diff --git a\/.* b\/(.*)$/m.exec(header)?.[1] ??
      '?';
    const plain =
      at !== -1 &&
      header
        .trimEnd()
        .split('\n')
        .every((l) => /^(diff --git |index |--- |\+\+\+ )/.test(l));
    const count = (t) => ({
      added: (t.match(/^\+(?!\+\+ )/gm) ?? []).length,
      removed: (t.match(/^-(?!-- )/gm) ?? []).length,
    });
    if (!plain) {
      units.push({
        id: units.length + 1,
        file,
        whole: true,
        header: '',
        text: section,
        ...count(section.slice(Math.max(0, at))),
      });
      continue;
    }
    for (const hunk of section.slice(at).split(/^(?=@@ )/m))
      units.push({ id: units.length + 1, file, whole: false, header, text: hunk, ...count(hunk) });
  }
  return units;
}

// One patch for these units, in diff order with one header per file, so the
// hunks apply exactly against `base`.
function unitsPatch(units) {
  const out = [];
  let last = null;
  for (const u of [...units].sort((a, b) => a.id - b.id)) {
    if (u.whole) {
      out.push(u.text);
      last = null;
      continue;
    }
    if (last !== u.header) {
      out.push(u.header);
      last = u.header;
    }
    out.push(u.text);
  }
  return out.join('');
}

// The tree `base` would have with these units applied, built in a throwaway
// index so the working copy and the real index are never touched.
async function treeWith(repo, base, units) {
  const index = path.join(
    await gitDir(repo),
    `octa-regroup-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const env = { GIT_INDEX_FILE: index };
  try {
    await git(repo, ['read-tree', base], { env });
    const patch = unitsPatch(units);
    if (patch) await git(repo, ['apply', '--cached', '--whitespace=nowarn', '-'], { env, input: patch });
    return (await git(repo, ['write-tree'], { env })).trim();
  } finally {
    await fs.rm(index, { force: true });
  }
}

// What can be regrouped: `oldest`..`newest` on the checked-out branch, with
// no merge between them and HEAD (as for rewording).
async function regroupRange(repo, newest, oldest) {
  sha(newest);
  sha(oldest);
  const head = (await git(repo, ['rev-parse', 'HEAD'])).trim();
  const parents = await parentsOf(repo, oldest);
  if (parents.length > 1) throw new Error("Merge commits can't be regrouped.");
  if (!parents.length) throw new Error("The repository's first commit can't be regrouped.");
  const base = parents[0];
  const list = await ops.rebaseCommits(repo, base);
  if (list.some((c) => c.merge))
    throw new Error('There are merge commits after these commits; regrouping them would flatten the merges.');
  const from = list.findIndex((c) => c.sha === oldest);
  const to = list.findIndex((c) => c.sha === newest);
  if (from !== 0 || to < from) throw new Error('Select commits on the checked-out branch, one after another.');
  return { head, base, commits: list.slice(0, to + 1), after: list.slice(to + 1) };
}

module.exports = {
  // `noVerify` skips the pre-commit and commit-msg hooks. `sign` true/false
  // signs or doesn't, whatever commit.gpgsign says; undefined follows it.
  commit(repo, message, amend, noVerify, sign) {
    if (typeof message !== 'string' || !message.trim()) throw new Error('Enter a commit message');
    const signing = sign === true ? ['-S'] : sign === false ? ['--no-gpg-sign'] : [];
    return git(
      repo,
      ['commit', '-F', '-', ...(amend ? ['--amend'] : []), ...(noVerify ? ['--no-verify'] : []), ...signing],
      { input: message },
    ).catch(signHint);
  },

  // Reword HEAD without touching whatever is staged.
  amendMessage(repo, message) {
    if (typeof message !== 'string' || !message.trim()) throw new Error('Enter a commit message');
    return git(repo, ['commit', '--amend', '--only', '-F', '-'], { input: message });
  },

  // Reword any commit on the checked-out branch (the click-to-edit
  // message). HEAD is amended; an older commit is reworded by replaying the
  // commits after it, which keep their trees. Returns the reworded commit's
  // new sha.
  async rewordCommit(repo, commit, message) {
    sha(commit);
    if (typeof message !== 'string' || !message.trim()) throw new Error('Enter a commit message');
    const head = (await git(repo, ['rev-parse', 'HEAD'])).trim();
    if (commit === head) {
      await ops.amendMessage(repo, message);
      return (await git(repo, ['rev-parse', 'HEAD'])).trim();
    }
    const base = (await git(repo, ['merge-base', commit, 'HEAD'], { okCodes: [0, 1] })).trim();
    if (base !== commit)
      throw new Error(
        'Only commits on the checked-out branch can be reworded. Check out a branch that contains it first.',
      );
    const parents = (await git(repo, ['rev-list', '--parents', '-n', '1', commit])).trim().split(' ').slice(1);
    if (parents.length > 1) throw new Error("A merge commit's message can't be edited here.");
    if (!parents.length)
      throw new Error("The repository's first commit can't be reworded unless it is the only commit on the branch.");
    const list = await ops.rebaseCommits(repo, parents[0]);
    if (list.some((c) => c.merge))
      throw new Error(
        'There are merge commits after this one; rewording it would flatten them. Use Interactive Rebase instead.',
      );
    const at = list.findIndex((c) => c.sha === commit);
    await ops.rebaseInteractive(
      repo,
      parents[0],
      list.map((c) => (c.sha === commit ? { sha: c.sha, action: 'reword', message } : { sha: c.sha, action: 'pick' })),
    );
    return (await git(repo, ['rev-parse', `HEAD~${list.length - 1 - at}`])).trim();
  },

  // "Regroup commits with AI", git side. The plan is the
  // commits' combined change as units (see changeUnits) plus their authors.
  async regroupPlan(repo, newest, oldest = newest) {
    const r = await regroupRange(repo, newest, oldest);
    const units = await changeUnits(repo, r.base, newest);
    if (!units.length) throw new Error('These commits make no changes, so there is nothing to regroup.');
    const authors = [];
    for (const c of r.commits) {
      const [nm, mail] = (await git(repo, ['log', '-1', '--format=%an%x1f%ae', c.sha])).trim().split('\x1f');
      const a = authors.find((x) => x.email === mail);
      if (a) a.count++;
      else authors.push({ name: nm, email: mail, count: 1 });
    }
    return {
      head: r.head,
      base: r.base,
      newest,
      oldest,
      messages: r.commits.map((c) => c.message),
      units: units.map(({ id, file, whole, text, added, removed }) => ({ id, file, whole, text, added, removed })),
      authors: authors.sort((a, b) => b.count - a.count),
    };
  },

  // Replace oldest..newest with `commits` (oldest first; each { message,
  // units: [id] }), then replay the commits after them. Every unit must be
  // used once, and the result must have exactly the old tree; commits are
  // built with plumbing and the branch moves only if HEAD is still `head`.
  async regroupApply(repo, { head, newest, oldest, commits }) {
    const r = await regroupRange(repo, newest, oldest);
    if (r.head !== sha(head))
      throw new Error('The branch changed since the commits were regrouped. Regroup them again.');
    const units = await changeUnits(repo, r.base, newest);
    const byId = new Map(units.map((u) => [u.id, u]));
    if (!Array.isArray(commits) || !commits.length) throw new Error('There are no commits to create.');
    const seen = new Set();
    for (const c of commits) {
      if (typeof c.message !== 'string' || !c.message.trim()) throw new Error('Every commit needs a message.');
      if (!Array.isArray(c.units) || !c.units.length) throw new Error(`"${c.message.split('\n')[0]}" has no changes.`);
      for (const id of c.units) {
        if (!byId.has(id) || seen.has(id))
          throw new Error('The changes in the plan no longer match these commits. Regroup them again.');
        seen.add(id);
      }
    }
    if (seen.size !== units.length) throw new Error('Some changes are not in any commit.');

    // Main author first; everyone else who wrote the commits as co-authors.
    const people = new Map();
    for (const c of r.commits) {
      const [nm, mail] = (await git(repo, ['log', '-1', '--format=%an%x1f%ae', c.sha])).trim().split('\x1f');
      people.set(mail, { name: nm, email: mail, count: (people.get(mail)?.count ?? 0) + 1 });
    }
    const [author, ...others] = [...people.values()].sort((a, b) => b.count - a.count);
    const authorEnv = { GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email };
    const withTrailers = (msg) => {
      const text = msg.trim();
      const extra = others.map((o) => `Co-authored-by: ${o.name} <${o.email}>`).filter((t) => !text.includes(t));
      return `${text}${extra.length ? `\n\n${extra.join('\n')}` : ''}\n`;
    };

    let parent = r.base;
    const used = [];
    for (const c of commits) {
      used.push(...c.units.map((id) => byId.get(id)));
      const tree = await treeWith(repo, r.base, used).catch((e) => {
        throw new Error(
          `The changes couldn't be put together in this order; try another order or Reset.\n\n${e.message}`,
        );
      });
      parent = (
        await git(repo, ['commit-tree', tree, '-p', parent, '-F', '-'], {
          input: withTrailers(c.message),
          env: authorEnv,
        })
      ).trim();
    }
    /* c8 ignore start: a safety check; the plan's changes always rebuild the original tree */
    if (
      (await git(repo, ['rev-parse', `${parent}^{tree}`])).trim() !==
      (await git(repo, ['rev-parse', `${newest}^{tree}`])).trim()
    ) {
      throw new Error("The regrouped commits don't add up to the original change, so nothing was changed.");
    }
    /* c8 ignore stop */
    // Later commits keep their trees, authors and messages on the new base.
    for (const c of r.after) {
      const [tree, an, ae, ad] = (
        await git(repo, ['log', '-1', '--format=%T%x1f%an%x1f%ae%x1f%ad', '--date=raw', c.sha])
      )
        .trim()
        .split('\x1f');
      const msg = await git(repo, ['log', '-1', '--format=%B', c.sha]);
      parent = (
        await git(repo, ['commit-tree', tree, '-p', parent, '-F', '-'], {
          input: msg,
          env: { GIT_AUTHOR_NAME: an, GIT_AUTHOR_EMAIL: ae, GIT_AUTHOR_DATE: ad },
        })
      ).trim();
    }
    await git(repo, ['update-ref', '-m', `regroup ${commits.length} commit(s) with AI`, 'HEAD', parent, r.head]);
    return parent;
  },

  async lastMessage(repo) {
    return (await git(repo, ['log', '-1', '--format=%B'])).trim();
  },

  // What the AI gets for a commit message: the staged diff (or,
  // when amending, HEAD's changes plus the staged ones), the branch name, and
  // the last 5 messages on the main branch, overall and by the current user.
  // `amend` may also be a commit sha, to describe that commit.
  /** @param {string} repo @param {boolean | string} [amend] */
  async aiCommitContext(repo, amend = false) {
    const head = await hasHead(repo);
    let base = [];
    if (amend === true && head) {
      const headSha = (await git(repo, ['rev-parse', 'HEAD'])).trim();
      base = [(await parentsOf(repo, headSha))[0] ?? (await emptyTree(repo))];
    }
    // `amend` as a sha describes that commit's own changes (rewording it).
    const diff =
      typeof amend === 'string'
        ? await git(repo, [
            'diff',
            '--no-color',
            '--no-ext-diff',
            (await parentsOf(repo, sha(amend)))[0] ?? (await emptyTree(repo)),
            amend,
          ])
        : await git(repo, ['diff', '--cached', '--no-color', '--no-ext-diff', ...base]);
    const branch = (await git(repo, ['branch', '--show-current']).catch(() => '')).trim();
    if (!head) return { diff, branch, repoMessages: [], authorMessages: [] };
    let main = 'HEAD';
    const originHead = (
      await git(repo, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { okCodes: [0, 1] })
    ).trim();
    if (originHead) main = originHead;
    else if (await branchExists(repo, 'main')) main = 'main';
    else if (await branchExists(repo, 'master')) main = 'master';
    const messages = async (extra) =>
      (await git(repo, ['log', '-5', '--no-merges', '--format=%B%x00', ...extra, main]))
        .split('\0')
        .map((m) => m.trim())
        .filter(Boolean);
    const email = (await git(repo, ['config', 'user.email'], { okCodes: [0, 1] })).trim();
    return {
      diff,
      branch,
      repoMessages: await messages([]),
      authorMessages: email ? await messages([`--author=<${email}>`]) : [],
    };
  },

  // Copy Context for AI Chat: the branch and where it stands, recent commits
  // and the uncommitted changes as one Markdown block to paste into a chat.
  // Untracked files are listed by name only (they may hold secrets or be
  // large), and the diff is cut after `limit` characters.
  async llmContext(repo, limit = 200_000) {
    const st = await ops.status(repo);
    const head = await hasHead(repo);
    const out = [`# ${path.basename(repo)}`, ''];
    if (st.branch) {
      const tracking = st.upstream
        ? ` (tracking ${st.upstream}: ${st.ahead ?? 0} ahead, ${st.behind ?? 0} behind)`
        : ' (not pushed)';
      out.push(`Branch: ${st.branch}${head ? tracking : ', no commits yet'}`);
    } else out.push(`Detached HEAD at ${st.oid?.slice(0, 7)}`);
    if (st.operation)
      out.push(
        `In progress: ${st.operation} of ${st.operationFrom}${st.operationInto ? ` into ${st.operationInto}` : ''}`,
      );
    if (head) {
      const log = await git(repo, ['log', '-10', '--no-color', '--format=- %h %s (%an, %as)']);
      out.push('', '## Recent commits', '', log.trim());
    }
    const n = (/** @type {unknown[]} */ list, /** @type {string} */ what) => `${list.length} ${what}`;
    out.push(
      '',
      '## Uncommitted changes',
      '',
      [
        n(st.staged, 'staged'),
        n(st.unstaged, 'unstaged'),
        n(st.untracked, 'untracked'),
        ...(st.conflicted.length ? [n(st.conflicted, 'conflicted')] : []),
      ].join(', '),
    );
    if (st.untracked.length) {
      // Many new files: one line per top-level folder, with its count.
      /** @type {Map<string, number>} */
      const groups = new Map();
      for (const f of st.untracked) {
        const slash = f.path.indexOf('/');
        const key = st.untracked.length > 30 && slash > 0 ? f.path.slice(0, slash + 1) : f.path;
        groups.set(key, (groups.get(key) ?? 0) + 1);
      }
      const names = [...groups].slice(0, 100).map(([p, count]) => `- ${p}${count > 1 ? ` (${count} files)` : ''}`);
      if (groups.size > 100) names.push(`- … and ${groups.size - 100} more`);
      out.push('', 'New files not yet added (contents not included):', '', ...names);
    }
    // Staged and unstaged together: what the working copy changes from HEAD.
    let diff = head
      ? await git(repo, ['diff', 'HEAD', '--no-color', '--no-ext-diff'])
      : await git(repo, ['diff', '--cached', '--no-color', '--no-ext-diff']);
    if (diff.trim()) {
      if (diff.length > limit) diff = `${diff.slice(0, limit)}\n… cut at ${limit} of ${diff.length} characters`;
      const fence = '`'.repeat(Math.max(3, ...[...diff.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
      out.push('', `${fence}diff`, diff.replace(/\n$/, ''), fence);
    }
    return `${out.join('\n')}\n`;
  },

  // Everything a stash would take: tracked changes against HEAD plus the
  // names of untracked files.
  async aiStashContext(repo) {
    const diff = (await hasHead(repo))
      ? await git(repo, ['diff', 'HEAD', '--no-color', '--no-ext-diff'])
      : await git(repo, ['diff', '--cached', '--no-color', '--no-ext-diff']);
    const untracked = (await git(repo, ['ls-files', '--others', '--exclude-standard'])).trim();
    return { diff: untracked ? `${diff}\nUntracked files:\n${untracked}\n` : diff };
  },

  async mergeMessage(repo) {
    const p = (await git(repo, ['rev-parse', '--git-path', 'MERGE_MSG'])).trim();
    try {
      const text = await fs.readFile(path.resolve(repo, p), 'utf8');
      return text
        .split('\n')
        .filter((l) => !l.startsWith('#'))
        .join('\n')
        .trim();
    } catch {
      return '';
    }
  },

  formatPatch(repo, commit) {
    return git(repo, ['format-patch', '-1', '--stdout', sha(commit)]);
  },

  // One patch file (mbox) for several commits, applied oldest first.
  async formatPatches(repo, commits) {
    if (!Array.isArray(commits) || !commits.length) throw new Error('No commits given');
    const parts = [];
    for (const c of commits) parts.push(await git(repo, ['format-patch', '-1', '--stdout', sha(c)]));
    return parts.join('');
  },

  // `keep` (Undo of a merge, pull, rebase…) moves HEAD and the files that
  // differ, keeps uncommitted changes, and refuses when one is in the way.
  reset(repo, commit, mode) {
    if (!['soft', 'mixed', 'hard', 'keep'].includes(mode)) throw new Error(`Unknown reset mode: ${mode}`);
    return git(repo, ['reset', `--${mode}`, sha(commit)]);
  },

  // `noCommit` leaves the changes staged instead of committing them. A commit
  // whose changes the branch already has is skipped: { empty: true }.
  cherryPick(repo, commit, isMerge, noCommit) {
    return withAutoStash(repo, `Auto stash before cherry pick of ${sha(commit).slice(0, 7)}`, () =>
      git(repo, ['cherry-pick', ...(isMerge ? ['-m', '1'] : []), ...(noCommit ? ['--no-commit'] : []), commit]).catch(
        async (e) => {
          if (!/previous cherry-pick is now empty/.test(e.message)) throw e;
          await git(repo, ['cherry-pick', '--skip']);
          return { empty: true };
        },
      ),
    );
  },

  // Cherry pick several commits: oldest first, as one sequence.
  cherryPickMany(repo, commits, noCommit) {
    if (!Array.isArray(commits) || !commits.length) throw new Error('No commits given');
    commits.forEach(sha);
    return withAutoStash(repo, `Auto stash before cherry pick of ${commits.length} commits`, () =>
      git(repo, ['cherry-pick', ...(noCommit ? ['--no-commit'] : []), ...commits]),
    );
  },

  // Reverting several commits undoes the newest first.
  revertMany(repo, commits, noCommit) {
    if (!Array.isArray(commits) || !commits.length) throw new Error('No commits given');
    commits.forEach(sha);
    return withAutoStash(repo, `Auto stash before revert of ${commits.length} commits`, () =>
      git(repo, ['revert', '--no-edit', ...(noCommit ? ['--no-commit'] : []), ...commits]),
    );
  },

  revert(repo, commit, isMerge, noCommit) {
    return withAutoStash(repo, `Auto stash before revert of ${sha(commit).slice(0, 7)}`, () =>
      git(repo, ['revert', '--no-edit', ...(isMerge ? ['-m', '1'] : []), ...(noCommit ? ['--no-commit'] : []), commit]),
    );
  },
};
