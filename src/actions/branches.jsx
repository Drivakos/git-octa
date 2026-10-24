import RebaseEditor from '../components/RebaseEditor.jsx';
import * as api from '../api.js';
import { WIP } from '../graph.js';
import { short } from '../util.js';

// Branches: create, check out, merge, rebase, rename, delete.
export default function branchActions(ctx) {
  const {
    act,
    bumpHistory,
    cur,
    data,
    dialogs,
    goTo,
    headNow,
    history,
    moveInverse,
    refresh,
    refs,
    repoPath,
    run,
    setBusy,
    setDiff,
    setFocus,
    setInline,
    setSelection,
    setWipMessage,
    smartCheckout,
    status,
    toast,
    undoable,
    wipMessage,
  } = ctx;
  return {
    // The name is asked for inline, in the graph's branch column.
    createBranch: (start) => {
      setDiff(null);
      const wipVisible =
        !start &&
        status &&
        (status.staged.length || status.unstaged.length || status.untracked.length || status.conflicted.length);
      const sha = start ?? (wipVisible ? WIP : status?.oid);
      if (!sha) return;
      if (sha !== WIP) setFocus({ sha, n: Date.now() });
      setInline({ kind: 'create', sha, start: start ?? undefined });
    },
    doCreateBranch: async (n, start, checkout = true) => {
      await undoable(
        `create branch ${n}`,
        'Creating branch…',
        () => api.git('createBranch', n, start, checkout),
        `Created branch ${n}`,
        async (before) => {
          const sha = (await api.git('refs')).local.find((b) => b.name === n)?.sha;
          if (!sha) return null;
          return {
            undo: async () => {
              if (checkout) await goTo(before);
              await api.git('deleteBranch', n, true);
            },
            redo: () => api.git('createBranch', n, sha, checkout),
          };
        },
      );
    },
    checkout: (name, auto = false) =>
      undoable(
        `checkout ${name}`,
        `Checking out ${name}…`,
        () => smartCheckout(name, () => api.git('checkout', name), auto),
        `Checked out ${name}`,
        (before, after) => ({ undo: () => goTo(before), redo: () => goTo(after) }),
      ),
    checkoutRemote: (b, auto = false) => {
      const existed = refs?.local.some((l) => l.name === b.branch);
      return undoable(
        `checkout ${b.branch}`,
        `Checking out ${b.branch}…`,
        () => smartCheckout(b.branch, () => api.git('checkoutRemote', b.name, b.branch), auto),
        existed ? `Checked out ${b.branch}` : `Created ${b.branch} tracking ${b.name}`,
        (before, after) => ({
          undo: async () => {
            await goTo(before);
            if (!existed) await api.git('deleteBranch', b.branch, true);
          },
          redo: () => api.git('checkoutRemote', b.name, b.branch).then(() => goTo(after)),
        }),
      );
    },
    checkoutCommit: async (sha) => {
      const ok = await dialogs.confirm({
        title: 'Check out commit',
        message: `Check out ${short(sha)}? You'll be in "detached HEAD" state. Create a branch if you want to keep new commits.`,
        confirmLabel: 'Check out',
      });
      if (ok) {
        undoable(
          `checkout ${short(sha)}`,
          'Checking out…',
          () => smartCheckout(short(sha), () => api.git('checkoutDetached', sha)),
          `Checked out ${short(sha)}`,
          (before, after) => ({ undo: () => goTo(before), redo: () => goTo(after) }),
        );
      }
    },
    // "Merge X into Y" always makes a merge commit (the menu's
    // "Fast-forward" item is the other choice), and starts right away, with
    // no confirmation. For `into` other than the checked-out branch it merges
    // there and comes back (git.mergeInto).
    merge: async (name, into = status?.branch) => {
      const other = into && into !== status?.branch;
      // Preferences > Commit > Merge Behavior > Squash.
      const squash = await api
        .repoSettings(repoPath)
        .then((r) => !!r.squashMerge)
        .catch(() => false);
      if (other) {
        let result;
        if (
          !(await run(`Merging ${name} into ${into}…`, async () => {
            result = await api.git('mergeInto', name, into, squash);
          }))
        )
          return;
        if (result.conflict) {
          const stay = await dialogs.confirm({
            title: 'Merge conflicts',
            message: `Merge conflicts detected. To proceed with the merge, you must stash any changes and checkout branch ${into}. Do you want to do this now?`,
            confirmLabel: 'Yes',
          });
          if (!stay)
            run(
              'Aborting merge…',
              () => api.git('mergeIntoAbort', result.back, result.stash),
              `Merge of ${name} into ${into} cancelled`,
            );
          else setSelection({ type: 'wip' });
        } else if (result.squashed) {
          if (!wipMessage.trim()) setWipMessage(`Merge branch '${name}' into ${into}`);
          setSelection({ type: 'wip' });
          toast(
            `Staged the changes from ${name} on ${into}; commit them to finish the merge.${result.stashed ? ` Your uncommitted changes are in the stash "${result.stashed}".` : ''}`,
            'success',
          );
        } else toast(`Merged ${name} into ${into}`, 'success');
        return;
      }
      if (!squash) {
        undoable(
          `merge ${name}`,
          `Merging ${name}…`,
          () => api.git('merge', name, false, true),
          `Merged ${name}`,
          moveInverse,
        );
        return;
      }
      if (
        await run(
          `Merging ${name}…`,
          () => api.git('merge', name, true),
          `Staged the changes from ${name}; commit them to finish the merge`,
        )
      ) {
        if (!wipMessage.trim()) setWipMessage(`Merge branch '${name}'`);
        setSelection({ type: 'wip' });
      }
    },
    renameBranch: async (name) => {
      const b = refs?.local.find((l) => l.name === name);
      if (b && data?.log.some((c) => c.sha === b.sha)) {
        setDiff(null);
        setFocus({ sha: b.sha, n: Date.now() });
        setInline({ kind: 'rename', name });
        return;
      }
      const r = await dialogs.prompt({
        title: `Rename ${name}`,
        submitLabel: 'Rename',
        fields: [{ name: 'name', label: 'New name', value: name }],
      });
      if (r?.name.trim()) act.doRename(name, r.name.trim());
    },
    doRename: (name, n) => {
      if (!n || n === name) return undefined;
      return undoable(
        `rename ${name}`,
        'Renaming…',
        () => api.git('renameBranch', name, n),
        `Renamed to ${n}`,
        () => ({ undo: () => api.git('renameBranch', n, name), redo: () => api.git('renameBranch', name, n) }),
      );
    },
    // `branch` (one dropped onto another) is checked out by the rebase.
    rebase: async (onto, branch = status?.branch, label = onto) => {
      const cur = branch ?? 'HEAD';
      const other = branch && branch !== status?.branch ? branch : undefined;
      if (
        await dialogs.confirm({
          title: 'Rebase',
          message: `Rebase ${cur} onto ${label}? Your commits on ${cur} will be replayed on top of ${label}.${other ? ` This checks out ${cur}.` : ''}`,
          confirmLabel: 'Rebase',
        })
      ) {
        undoable(
          `rebase onto ${label}`,
          `Rebasing ${cur} onto ${label}…`,
          () => api.git('rebase', onto, other),
          `Rebased ${cur} onto ${label}`,
          moveInverse,
        );
      }
    },
    // With `ontoSha`, the commits after `base` move onto it
    // ("Interactive Rebase onto X > N selected commits").
    interactiveRebase: async (base, onto, branch = status?.branch, ontoSha) => {
      const name = branch ?? cur;
      const other = branch && branch !== status?.branch ? branch : undefined;
      let commits;
      try {
        commits = await api.git('rebaseCommits', base, other);
      } catch (e) {
        toast(e.message, 'error');
        return;
      }
      if (!commits.length) {
        toast(`${name} has no commits after ${onto} to rebase`);
        return;
      }
      const steps = await dialogs.custom(
        ({ close }) => <RebaseEditor commits={commits} branch={name} onto={onto} close={close} />,
        { wide: true },
      );
      if (steps)
        undoable(
          'interactive rebase',
          `Rebasing ${name}…`,
          () => api.git('rebaseInteractive', base, steps, other, ontoSha),
          `Rebased ${name}`,
          moveInverse,
        );
    },
    // "Rebase onto X > N selected commits": only the commits after
    // `upstream` move onto `onto` (`git rebase --onto`).
    rebaseSelected: async (onto, upstream, count) => {
      const cur = status?.branch ?? 'HEAD';
      const ok = await dialogs.confirm({
        title: 'Rebase',
        message: `Rebase ${count} selected commits of ${cur} onto ${onto}? The commits below them stay where they are.`,
        confirmLabel: 'Rebase',
      });
      if (ok)
        undoable(
          `rebase onto ${onto}`,
          `Rebasing ${count} commits onto ${onto}…`,
          () => api.git('rebase', onto, undefined, upstream),
          `Rebased ${count} commits onto ${onto}`,
          moveInverse,
        );
    },
    // Fast-forward `branch` to `ref`; a branch that isn't checked out moves
    // without a checkout.
    fastForwardBranch: (branch, ref) =>
      branch === status?.branch
        ? act.fastForward(ref)
        : run(
            `Fast-forwarding ${branch}…`,
            () => api.git('fastForwardBranch', branch, ref),
            `Fast-forwarded ${branch} to ${ref}`,
          ),
    fastForward: (ref) =>
      undoable(
        `fast-forward to ${ref}`,
        `Fast-forwarding to ${ref}…`,
        () => api.git('fastForward', ref),
        `Fast-forwarded ${status?.branch} to ${ref}`,
        (before, after) => ({
          undo: () => api.git('reset', before.sha, 'hard'),
          redo: () => api.git('reset', after.sha, 'hard'),
        }),
      ),
    deleteBranch: async (name) => {
      if (
        !(await dialogs.confirm({
          title: 'Delete branch',
          message: `Delete local branch ${name}?`,
          confirmLabel: 'Delete',
          danger: true,
        }))
      )
        return;
      const sha = refs?.local.find((b) => b.name === name)?.sha;
      const inverse = () =>
        sha
          ? { undo: () => api.git('createBranch', name, sha, false), redo: () => api.git('deleteBranch', name, true) }
          : null;
      const before = await headNow().catch(() => null);
      setBusy('Deleting branch…');
      try {
        await api.git('deleteBranch', name, false);
      } catch (e) {
        setBusy(null);
        if (!/not fully merged/.test(e.message)) {
          toast(e.message, 'error');
          refresh();
          return;
        }
        const force = await dialogs.confirm({
          title: 'Branch not merged',
          message: `${name} has commits that aren't merged anywhere. Delete it anyway? You can undo this right after.`,
          confirmLabel: 'Force delete',
          danger: true,
        });
        if (!force) {
          refresh();
          return;
        }
        try {
          await api.git('deleteBranch', name, true);
        } catch (e2) {
          toast(e2.message, 'error');
          refresh();
          return;
        }
      } finally {
        setBusy(null);
      }
      toast(`Deleted ${name}`, 'success');
      const inv = inverse();
      if (inv && before) {
        const h = history();
        h.undo = [...h.undo.slice(-49), { label: `delete ${name}`, before, after: before, ...inv }];
        h.redo = [];
        bumpHistory();
      }
      refresh();
    },
    // "Delete {0} and {1}": the local branch and its remote one.
    deleteBranchAndRemote: async (b, rb) => {
      const ok = await dialogs.confirm({
        title: 'Delete branches',
        message: `Delete local branch ${b.name} and ${rb.name}? Deleting ${rb.name} affects everyone using ${rb.remote}.`,
        confirmLabel: 'Delete',
        danger: true,
      });
      if (!ok) return;
      run(
        `Deleting ${b.name} and ${rb.name}…`,
        async () => {
          await api.git('deleteBranch', b.name, true);
          await api.git('deleteRemoteBranch', rb.remote, rb.branch);
        },
        `Deleted ${b.name} and ${rb.name}`,
      );
    },
    // "Delete {0} local branches" (also every branch in a folder). Branches
    // with unmerged commits are listed and deleted only after a second yes;
    // Undo brings them all back.
    deleteBranches: async (list, folder) => {
      const names = list.filter((b) => !b.current).map((b) => b.name);
      if (!names.length) {
        toast("The checked-out branch can't be deleted", 'error');
        return;
      }
      const ok = await dialogs.confirm({
        title: 'Delete branches',
        message: folder
          ? `This is a destructive operation, are you sure you want to delete ${names.length === 1 ? '1 local branch' : `${names.length} local branches`} in "${folder}"?`
          : `This is a destructive operation, are you sure you want to delete ${names.length} local branches?\n\n${names.join('\n')}`,
        confirmLabel: 'Delete',
        danger: true,
      });
      if (!ok) return;
      const shas = new Map(names.map((n) => [n, refs?.local.find((b) => b.name === n)?.sha]));
      const before = await headNow().catch(() => null);
      const deleted = [];
      const unmerged = [];
      setBusy('Deleting branches…');
      try {
        for (const n of names) {
          try {
            await api.git('deleteBranch', n, false);
            deleted.push(n);
          } catch (e) {
            if (/not fully merged/.test(e.message)) unmerged.push(n);
            else toast(`${n}: ${e.message}`, 'error');
          }
        }
      } finally {
        setBusy(null);
      }
      if (
        unmerged.length &&
        (await dialogs.confirm({
          title: 'Branches not merged',
          message: `${unmerged.join(', ')} ${unmerged.length === 1 ? 'has' : 'have'} commits that aren't merged anywhere. Delete ${unmerged.length === 1 ? 'it' : 'them'} anyway? You can undo this right after.`,
          confirmLabel: 'Force delete',
          danger: true,
        }))
      ) {
        for (const n of unmerged)
          await api
            .git('deleteBranch', n, true)
            .then(() => deleted.push(n))
            .catch((e) => toast(`${n}: ${e.message}`, 'error'));
      }
      if (deleted.length) {
        toast(`Deleted ${deleted.length === 1 ? deleted[0] : `${deleted.length} branches`}`, 'success');
        if (before) {
          const h = history();
          h.undo = [
            ...h.undo.slice(-49),
            {
              label: `delete ${deleted.length} branches`,
              before,
              after: before,
              undo: async () => {
                for (const n of deleted) await api.git('createBranch', n, shas.get(n), false);
              },
              redo: async () => {
                for (const n of deleted) await api.git('deleteBranch', n, true);
              },
            },
          ];
          h.redo = [];
          bumpHistory();
        }
      }
      refresh();
    },
  };
}
