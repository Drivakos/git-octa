// @ts-check
// Tools that discard or rewrite (agentsRewrite). Each asks the user first
// while that setting is on and saves a recovery point (guarded). The user may
// take minutes to answer, so a delete names what it was asked about (a sha)
// and refuses when that changed in the meantime, as force_push's lease does.
const git = require('../../git');
const { guarded } = require('../access');
const { commitOf, headCommit, COMMIT, FILES, ALL, filesOf, rewriteTool, SAVES } = require('../tool');

/** @type {import('../tool').Tool[]} */
module.exports = [
  rewriteTool(
    'discard',
    'Discard changes',
    `Throws away the unstaged changes of files and deletes new (untracked) files, or every unstaged change and new file with all: true. What is staged stays. ${SAVES} Returns the status after.`,
    { files: FILES, all: ALL('changed') },
    [],
    async (repo, a) => {
      const list = a.all ? [] : filesOf(a);
      const label = a.all ? 'discarding every change' : `discarding changes to ${list.length} file(s)`;
      return guarded(repo, label, [], async () => {
        if (a.all) await git.ops.discardAll(repo);
        else {
          const fresh = new Set((await git.ops.status(repo)).untracked.map((f) => f.path));
          const tracked = list.filter((f) => !fresh.has(f));
          const untracked = list.filter((f) => fresh.has(f));
          if (tracked.length) await git.ops.discard(repo, tracked, false);
          if (untracked.length) await git.ops.discard(repo, untracked, true);
        }
        return git.ops.status(repo);
      });
    },
  ),
  rewriteTool(
    'reset',
    'Reset the branch',
    `Moves the current branch to a commit. mode: soft keeps the changes since then staged, mixed (default) keeps them unstaged, hard throws them away with every uncommitted change, keep moves only when no uncommitted change is in the way. ${SAVES} Returns the status after.`,
    {
      commit: COMMIT,
      mode: {
        type: 'string',
        enum: ['soft', 'mixed', 'hard', 'keep'],
        description: 'soft, mixed, hard or keep. Default mixed.',
      },
    },
    ['commit'],
    async (repo, a) => {
      const to = await commitOf(repo, a.commit);
      const mode = a.mode ?? 'mixed';
      return guarded(repo, `reset --${mode} to ${to.slice(0, 8)}`, [], async () => {
        await git.ops.reset(repo, to, mode);
        return git.ops.status(repo);
      });
    },
  ),
  rewriteTool(
    'amend',
    'Amend the last commit',
    `Replaces the last commit with one that also has what is staged, with message if given, otherwise the same message. Hooks and signing as in commit. ${SAVES} Returns the new commit.`,
    { message: { type: 'string', description: 'The new commit message. Default: the current one.' } },
    [],
    async (repo, a, prefs) =>
      guarded(repo, 'amending the last commit', [], async () => {
        const message = a.message ?? (await git.ops.lastMessage(repo));
        await git.ops.commit(repo, message, true, !!prefs.skipHooks);
        return headCommit(repo);
      }),
  ),
  rewriteTool(
    'rebase',
    'Rebase',
    `Replays the commits of the current branch that onto lacks on top of it, carrying local changes over. A conflict stops it: resolve the files, stage them and call rebase_continue, or call abort. ${SAVES} Returns the status after.`,
    { onto: { ...COMMIT, description: `The branch or commit to rebase onto. ${COMMIT.description}` } },
    ['onto'],
    async (repo, a) => {
      const onto = await commitOf(repo, a.onto);
      return guarded(repo, `rebasing onto ${onto.slice(0, 8)}`, [], async () => {
        await git.ops.rebase(repo, onto);
        return git.ops.status(repo);
      });
    },
  ),
  rewriteTool(
    'rebase_continue',
    'Continue a rebase',
    'Goes on with a rebase that stopped on a conflict, once the conflicted files are resolved and staged. Each commit keeps its message. Returns the status after.',
    {},
    [],
    async (repo) => {
      await git.ops.rebaseContinue(repo);
      return git.ops.status(repo);
    },
  ),
  rewriteTool(
    'abort',
    'Abort an operation',
    `Stops the merge, rebase, cherry-pick or revert in progress and goes back to where it started. Conflicts resolved so far are lost. ${SAVES} Returns the status after.`,
    {},
    [],
    async (repo) => {
      const { operation } = await git.ops.status(repo);
      if (!operation) throw new Error('No merge, rebase, cherry-pick or revert is in progress');
      return guarded(repo, `aborting the ${operation}`, [], async () => {
        await git.ops.abort(repo, operation);
        return git.ops.status(repo);
      });
    },
  ),
  rewriteTool(
    'delete_branch',
    'Delete a branch',
    `Deletes a local branch, even one whose commits no other branch has. ${SAVES}`,
    { branch: { type: 'string', description: 'The local branch name.' } },
    ['branch'],
    async (repo, a) => {
      const b = (await git.ops.refs(repo)).local.find((x) => x.name === a.branch);
      if (!b) throw new Error(`No local branch named ${a.branch}`);
      if (b.current) throw new Error(`${a.branch} is checked out. Switch to another branch first.`);
      return guarded(repo, `deleting branch ${a.branch} at ${b.sha.slice(0, 8)}`, [b.sha], async () => {
        await git.ops.deleteBranch(repo, a.branch, true, b.sha);
        return { deleted: a.branch, sha: b.sha };
      });
    },
  ),
  rewriteTool(
    'delete_tag',
    'Delete a tag',
    `Deletes a local tag. Tags on remotes stay. ${SAVES}`,
    { tag: { type: 'string', description: 'The tag name.' } },
    ['tag'],
    async (repo, a) => {
      const t = (await git.ops.refs(repo)).tags.find((x) => x.name === a.tag);
      if (!t) throw new Error(`No tag named ${a.tag}`);
      return guarded(repo, `deleting tag ${a.tag} at ${t.sha.slice(0, 8)}`, [t.sha], async () => {
        const object = await git.ops.deleteTag(repo, a.tag, t.sha);
        return { deleted: a.tag, sha: t.sha, object };
      });
    },
  ),
  rewriteTool(
    'drop_stash',
    'Drop a stash',
    `Removes a stash from the list without applying it. ${SAVES}`,
    { stash: { type: 'string', description: 'The stash, as stash@{n}. Default: stash@{0}, the newest.' } },
    [],
    async (repo, a) => {
      const ref = a.stash ?? 'stash@{0}';
      const s = (await git.ops.stashes(repo)).find((x) => x.ref === ref);
      if (!s) throw new Error(`No stash ${ref}`);
      return guarded(repo, `dropping ${ref} (${s.sha.slice(0, 8)})`, [s.sha], async () => {
        await git.ops.stashDropSha(repo, s.sha);
        return { dropped: ref, sha: s.sha };
      });
    },
  ),
  {
    ...rewriteTool(
      'force_push',
      'Force push',
      'Pushes the current branch over what its remote branch has, as after an amend or rebase. Only replaces commits that were on this branch before; when the remote has commits from elsewhere it refuses, so pull first. The remote commits it replaces are kept in a recovery point. Returns the status after.',
      {},
      [],
      async (repo) => {
        const info = await git.ops.pushCheck(repo, true);
        if (info.sha && info.count === null)
          throw new Error(`Could not check what ${info.label} has, so nothing was pushed. Fetch and try again.`);
        if (info.count && !info.rewritten)
          throw new Error(
            `${info.label} has commits that were never on ${info.branch}, so Git Octa didn't force push over them. Pull first.`,
          );
        const label = `force pushing ${info.branch} to ${info.label}`;
        return guarded(repo, label, info.sha ? [info.sha] : [], async () => {
          await git.ops.push(repo, info.sha ?? undefined, true);
          return git.ops.status(repo);
        });
      },
    ),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    needs: ['write', 'remote', 'rewrite'],
  },
];
