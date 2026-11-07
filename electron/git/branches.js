// Branches and tags: refs, checkout, create, rename, delete, merge, rebase,
// fast-forward and upstreams.
const fs = require('node:fs/promises');
const path = require('node:path');
const ops = require('./ops');
const { gitDir } = require('./repo');
const { git } = require('./run');
const { autostashHint, moved, popStash, shq, signHint, stashPushed } = require('./shared');
const { name, sha } = require('./validate');

module.exports = {
  async refs(repo) {
    const remotes = await ops.remotes(repo);
    const names = remotes.map((r) => r.name).sort((a, b) => b.length - a.length);
    const out = await git(repo, [
      'for-each-ref',
      '--format=%(refname)%1f%(objectname)%1f%(*objectname)%1f%(upstream:short)%1f%(upstream:track,nobracket)%1f%(HEAD)',
      'refs/heads',
      'refs/remotes',
      'refs/tags',
    ]);
    const res = { local: [], remote: [], tags: [], remotes };
    for (const line of out.split('\n')) {
      if (!line) continue;
      const [refname, oid, peeled, upstream, track, head] = line.split('\x1f');
      if (refname.startsWith('refs/heads/')) {
        res.local.push({ name: refname.slice(11), sha: oid, upstream, track, current: head === '*' });
      } else if (refname.startsWith('refs/tags/')) {
        res.tags.push({ name: refname.slice(10), sha: peeled || oid, annotated: !!peeled });
      } else {
        const short = refname.slice(13);
        if (short.endsWith('/HEAD')) continue;
        const remote = names.find((r) => short.startsWith(r + '/')) ?? short.split('/')[0];
        res.remote.push({ name: short, remote, branch: short.slice(remote.length + 1), sha: oid });
      }
    }
    return res;
  },

  checkout(repo, branch) {
    return git(repo, ['switch', name(branch)]);
  },

  async checkoutRemote(repo, remoteBranch, localName) {
    name(remoteBranch);
    name(localName);
    const exists = (
      await git(repo, ['rev-parse', '-q', '--verify', `refs/heads/${localName}`], { okCodes: [0, 1] })
    ).trim();
    if (exists) return git(repo, ['switch', localName]);
    return git(repo, ['switch', '-c', localName, '--track', remoteBranch]);
  },

  checkoutDetached(repo, commit) {
    return git(repo, ['switch', '--detach', sha(commit)]);
  },

  async createBranch(repo, branch, start, checkout) {
    name(branch);
    await git(repo, ['check-ref-format', '--branch', branch]).catch(() => {
      throw new Error(`"${branch}" is not a valid branch name`);
    });
    const from = start ? [sha(start)] : [];
    return git(repo, checkout ? ['switch', '-c', branch, ...from] : ['branch', branch, ...from]);
  },

  renameBranch(repo, oldName, newName) {
    return git(repo, ['branch', '-m', name(oldName), name(newName)]);
  },

  // `expected`: delete it only while it still points there, for a delete the
  // user agreed to a while ago (a coding agent's, after asking).
  async deleteBranch(repo, branch, force, expected) {
    name(branch);
    if (expected !== undefined) {
      const now = (
        await git(repo, ['rev-parse', '-q', '--verify', `refs/heads/${branch}`], { okCodes: [0, 1] })
      ).trim();
      if (now !== sha(expected)) throw moved(`Branch ${branch}`, expected, now);
    }
    return git(repo, ['branch', force ? '-D' : '-d', branch]);
  },

  // `squash` (Preferences > Commit > Merge Behavior): stage the branch's
  // changes without a merge commit; you commit them yourself. `noFf` always
  // makes a merge commit, as "Merge X into Y" does (the menu's
  // "Fast-forward" item is the other choice).
  merge(repo, ref, squash, noFf) {
    return git(repo, [
      'merge',
      ...(squash ? ['--squash'] : ['--no-edit', ...(noFf ? ['--no-ff'] : [])]),
      '--autostash',
      name(ref),
    ]).catch(autostashHint);
  },

  // Merge into a branch that isn't checked out: stash local
  // changes ("Auto stash before merge of ..."), check `into` out, merge, then
  // check the original branch out again and restore the changes. On a
  // conflict it stops on `into` and returns { conflict, back, stashed } so the
  // app can ask whether to stay and resolve it
  // (mergeIntoAbort goes back). A squash merge stays on `into`, staged, with
  // the changes left in the stash.
  async mergeInto(repo, ref, into, squash) {
    name(ref);
    name(into);
    const branch = (await git(repo, ['symbolic-ref', '-q', '--short', 'HEAD'], { okCodes: [0, 1] })).trim();
    const back = branch || (await git(repo, ['rev-parse', 'HEAD'])).trim();
    const message = `Auto stash before merge of "${ref}" and "${into}"`;
    // `stash`: its sha, to pop exactly that one; `stashed`: its message, to show.
    const stash = (await git(repo, ['status', '--porcelain'])).trim() ? await stashPushed(repo, message) : null;
    const stashed = stash ? message : null;
    const goBack = async () => {
      await git(repo, branch ? ['switch', branch] : ['switch', '--detach', back]);
      if (stash) await popStash(repo, stash);
    };
    try {
      await git(repo, ['switch', into]);
    } catch (e) {
      if (stash) await popStash(repo, stash).catch(() => {});
      throw e;
    }
    try {
      await git(repo, ['merge', ...(squash ? ['--squash'] : ['--no-edit', '--no-ff']), ref]);
    } catch (e) {
      const unmerged = (await git(repo, ['diff', '--name-only', '--diff-filter=U'])).trim();
      if (unmerged) return { conflict: true, back, stashed, stash };
      await git(repo, ['merge', '--abort']).catch(() => {});
      await goBack().catch(() => {});
      throw e;
    }
    if (squash) return { squashed: true, back, stashed, stash };
    await goBack();
    return { back, stashed: null, stash: null };
  },

  // Cancelling the "Merge conflicts detected ..." prompt: abort the
  // merge, go back to the branch it started from and restore the changes.
  async mergeIntoAbort(repo, back, stash) {
    await git(repo, ['merge', '--abort']).catch(() => git(repo, ['reset', '--hard', 'HEAD']));
    await git(repo, /^[0-9a-f]{40,64}$/.test(back) ? ['switch', '--detach', back] : ['switch', name(back)]);
    if (stash) await popStash(repo, stash);
  },

  abort(repo, kind) {
    if (!['merge', 'cherry-pick', 'revert', 'rebase'].includes(kind)) throw new Error(`Cannot abort ${kind}`);
    return git(repo, [kind, '--abort']);
  },

  // With `branch`, git checks it out first (a branch dropped onto another).
  // With `upstream`, only the commits after it move: "Rebase onto
  // X > N selected commits" (`git rebase --onto X <upstream> <branch>`).
  rebase(repo, onto, branch, upstream) {
    const from = upstream ? ['--onto', name(onto), sha(upstream)] : [name(onto)];
    return git(repo, ['rebase', '--autostash', ...from, ...(branch ? [name(branch)] : [])]).catch(autostashHint);
  },

  // `true` as the editor accepts each commit message unchanged.
  rebaseContinue(repo) {
    return git(repo, ['-c', 'core.editor=true', 'rebase', '--continue']);
  },

  // The commits an interactive rebase onto `base` would replay, oldest first.
  async rebaseCommits(repo, base, branch) {
    const tip = branch ? `refs/heads/${name(branch)}` : 'HEAD';
    const out = await git(repo, [
      'log',
      '--reverse',
      '--format=%H%x1f%P%x1f%an%x1f%s%x1f%B%x1e',
      `${sha(base)}..${tip}`,
    ]);
    return out
      .split('\x1e')
      .map((r) => r.replace(/^\n/, ''))
      .filter(Boolean)
      .map((rec) => {
        const [hash, parents, author, subject, body] = rec.split('\x1f');
        return { sha: hash, merge: parents.split(' ').length > 1, author, subject, message: body.replace(/\n+$/, '') };
      });
  },

  // Interactive rebase: `steps` (oldest first) are
  // { sha, action: pick | reword | squash | fixup | drop, message }. The todo
  // list is written for git; rewording runs `commit --amend` from the todo,
  // so no editor is ever needed.
  // With `onto`, the commits after `base` are replayed onto it instead
  // ("Interactive Rebase onto X > N selected commits").
  async rebaseInteractive(repo, base, steps, branch, onto) {
    sha(base);
    if (onto) sha(onto);
    if (!Array.isArray(steps) || !steps.length) throw new Error('Nothing to rebase');
    const dir = path.join(await gitDir(repo), 'octa-rebase');
    await fs.rm(dir, { recursive: true, force: true });
    await fs.mkdir(dir, { recursive: true });
    const todo = [];
    let kept = 0;
    for (const [i, s] of steps.entries()) {
      sha(s.sha);
      if (!['pick', 'reword', 'squash', 'fixup', 'drop'].includes(s.action))
        throw new Error(`Unknown rebase action: ${s.action}`);
      if ((s.action === 'squash' || s.action === 'fixup') && !kept) {
        throw new Error(
          'The oldest commit kept in the rebase cannot be squashed: there is no earlier commit to squash it into.',
        );
      }
      if (s.action !== 'drop') kept++;
      if (s.action === 'reword') {
        if (typeof s.message !== 'string' || !s.message.trim())
          throw new Error('Enter a message for every reworded commit');
        const msg = path.join(dir, `message-${i}`);
        await fs.writeFile(msg, s.message);
        todo.push(`pick ${s.sha}`, `exec git commit --amend --only --no-verify --allow-empty -F ${shq(msg)}`);
      } else {
        todo.push(`${s.action} ${s.sha}`);
      }
    }
    const file = path.join(dir, 'todo');
    await fs.writeFile(file, `${todo.join('\n')}\n`);
    const env = { GIT_SEQUENCE_EDITOR: `cp ${shq(file)}`, GIT_EDITOR: 'true' };
    return git(
      repo,
      ['rebase', '-i', '--autostash', ...(onto ? ['--onto', onto] : []), base, ...(branch ? [name(branch)] : [])],
      { env },
    ).catch(autostashHint);
  },

  // Drop the commit being replayed (e.g. its change is already applied).
  rebaseSkip(repo) {
    return git(repo, ['-c', 'core.editor=true', 'rebase', '--skip']);
  },

  fastForward(repo, ref) {
    return git(repo, ['merge', '--ff-only', '--autostash', name(ref)]);
  },

  // Fast-forward a branch that isn't checked out to `ref`; refuses anything
  // that isn't a fast-forward, as `merge --ff-only` does.
  async fastForwardBranch(repo, branch, ref) {
    const target = `refs/heads/${name(branch)}`;
    const old = (await git(repo, ['rev-parse', '--verify', target])).trim();
    const tip = (await git(repo, ['rev-parse', '--verify', `${name(ref)}^{commit}`])).trim();
    const ff = await git(repo, ['merge-base', '--is-ancestor', old, tip]).then(
      () => true,
      () => false,
    );
    if (!ff) throw new Error(`Cannot fast-forward ${branch} to ${ref}: ${branch} has commits that ${ref} doesn't.`);
    return git(repo, ['update-ref', '-m', `fast-forward: ${ref}`, target, tip, old]);
  },

  setUpstream(repo, branch, upstream) {
    return git(repo, ['branch', `--set-upstream-to=${name(upstream)}`, name(branch)]);
  },

  // Only annotated tags (with a message) can be signed; `sign` undefined
  // follows tag.gpgSign.
  createTag(repo, tag, commit, message, sign) {
    name(tag);
    if (message) {
      const signing = sign === true ? ['-s'] : sign === false ? ['--no-sign'] : [];
      return git(repo, ['tag', '-a', ...signing, tag, '-m', String(message), sha(commit)]).catch(signHint);
    }
    return git(repo, ['tag', '--no-sign', tag, sha(commit)]);
  },

  // Resolves with the tag's object (the tag object of an annotated tag), which
  // restoreTag puts back as it was, message and signature included.
  // `expected` (the tag's object or the commit it points to): delete it only
  // while it is still that, as deleteBranch.
  async deleteTag(repo, tag, expected) {
    const oid = (await git(repo, ['rev-parse', '--verify', `refs/tags/${name(tag)}`])).trim();
    if (expected === undefined) {
      await git(repo, ['tag', '-d', tag]);
      return oid;
    }
    const commit = (await git(repo, ['rev-parse', '--verify', `${oid}^{}`])).trim();
    if (oid !== sha(expected) && commit !== expected) throw moved(`Tag ${tag}`, expected, commit);
    // Fails if the tag changed since it was read.
    await git(repo, ['update-ref', '-d', `refs/tags/${tag}`, oid]);
    return oid;
  },

  // Fails when a tag of that name exists again.
  restoreTag(repo, tag, oid) {
    return git(repo, ['update-ref', `refs/tags/${name(tag)}`, sha(oid), '']);
  },

  // "Annotate <tag>": a lightweight tag becomes an annotated one
  // on the same commit.
  async annotateTag(repo, tag, message, sign) {
    name(tag);
    if (!String(message ?? '').trim()) throw new Error('An annotated tag needs a message');
    const commit = (await git(repo, ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`])).trim();
    const signing = sign === true ? ['-s'] : sign === false ? ['--no-sign'] : [];
    return git(repo, ['tag', '-a', '-f', ...signing, tag, '-m', String(message), commit]).catch(signHint);
  },
};
