import * as api from '../api.js';
import { short } from '../util.js';

// Worktrees.
export default function worktreeActions(ctx) {
  const { dialogs, openPath, refresh, refs, repo, repoPath, run, setBusy, status, toast } = ctx;
  return {
    openWorktree: (p) => openPath(p),
    // With no branch or commit: a new branch from HEAD ("Add a new worktree").
    createWorktree: async (branch, start = branch ? undefined : status?.oid) => {
      if (!branch && !start) {
        toast('Make a commit first, then add a worktree', 'error');
        return;
      }
      const parent = repoPath.slice(0, repoPath.lastIndexOf('/'));
      const base = (branch ?? short(start)).replace(/[^\w.-]+/g, '-');
      const exists = branch && refs?.local.some((b) => b.name === branch);
      const r = await dialogs.prompt({
        title: branch ? `Create worktree from ${branch}` : `Create worktree from ${short(start)}`,
        message: 'A worktree is a second working folder for this repository, with its own checked-out branch.',
        submitLabel: 'Create Worktree',
        fields: [
          ...(exists ? [] : [{ name: 'branch', label: 'New branch name', value: branch ?? '' }]),
          { name: 'dir', label: 'Folder', value: `${parent}/${repo.name}-${base}` },
          { name: 'open', type: 'checkbox', label: 'Open it in a new tab', value: true },
        ],
      });
      if (!r?.dir.trim()) return;
      const name = exists ? branch : r.branch.trim();
      if (!name) return;
      const ok = await run(
        'Creating worktree…',
        () => api.git('addWorktree', r.dir.trim(), name, !exists, exists ? undefined : start),
        `Created worktree at ${r.dir.trim()}`,
      );
      if (ok && r.open) openPath(r.dir.trim());
    },
    // `deleteBranch`: also delete its branch ('local'), and the branch's
    // upstream on its remote too ('remote').
    removeWorktree: async (w, deleteBranch) => {
      const upstream =
        deleteBranch === 'remote'
          ? refs?.remote.find((r) => r.name === refs?.local.find((b) => b.name === w.branch)?.upstream)
          : null;
      const what = !deleteBranch
        ? `Its folder is deleted; the branch ${w.branch ?? ''} is kept.`
        : upstream
          ? `Its folder and the branch ${w.branch} are deleted, and ${upstream.name} is deleted from ${upstream.remote}.`
          : `Its folder and the branch ${w.branch} are deleted.`;
      const ok = await dialogs.confirm({
        title: 'Remove worktree',
        message: `Remove the worktree at ${w.path}? ${what}`,
        confirmLabel: 'Remove',
        danger: true,
      });
      if (!ok) return;
      let removed = false;
      try {
        setBusy('Removing worktree…');
        await api.git('removeWorktree', w.path, false);
        removed = true;
      } catch (e) {
        setBusy(null);
        if (!/contains modified or untracked files|is dirty|is locked/.test(e.message)) {
          toast(e.message, 'error');
          refresh();
          return;
        }
        const locked = /is locked/.test(e.message);
        if (
          await dialogs.confirm({
            title: locked ? 'Worktree is locked' : 'Worktree has changes',
            message: locked
              ? `${w.path} is locked${w.lockReason ? ` (${w.lockReason})` : ''}. Remove it anyway?`
              : `${w.path} has uncommitted changes. Remove it anyway? They will be lost.`,
            confirmLabel: 'Force Remove',
            danger: true,
          })
        )
          removed = !!(await run('Removing worktree…', () => api.git('removeWorktree', w.path, true)));
      } finally {
        setBusy(null);
      }
      if (!removed) {
        refresh();
        return;
      }
      toast(`Removed worktree ${w.path}`, 'success');
      if (deleteBranch && w.branch) {
        try {
          await api.git('deleteBranch', w.branch, false);
        } catch (e) {
          if (!/not fully merged/.test(e.message)) {
            toast(e.message, 'error');
            refresh();
            return;
          }
          if (
            !(await dialogs.confirm({
              title: 'Branch not merged',
              message: `${w.branch} has commits that aren't merged anywhere. Delete it anyway?`,
              confirmLabel: 'Force delete',
              danger: true,
            }))
          ) {
            refresh();
            return;
          }
          if (!(await run('Deleting branch…', () => api.git('deleteBranch', w.branch, true)))) return;
        }
        toast(`Deleted ${w.branch}`, 'success');
        if (upstream)
          await run(
            'Deleting remote branch…',
            () => api.git('deleteRemoteBranch', upstream.remote, upstream.branch),
            `Deleted ${upstream.name}`,
          );
      }
      refresh();
    },
    lockWorktree: async (w) => {
      const r = await dialogs.prompt({
        title: 'Lock this worktree',
        message: 'A locked worktree is kept by "Prune worktrees", say while its drive is unplugged.',
        submitLabel: 'Lock',
        fields: [{ name: 'reason', label: 'Reason (optional)', placeholder: 'Why it is locked' }],
      });
      if (r) run('Locking worktree…', () => api.git('lockWorktree', w.path, r.reason), `Locked ${w.path}`);
    },
    unlockWorktree: (w) => run('Unlocking worktree…', () => api.git('unlockWorktree', w.path), `Unlocked ${w.path}`),
    pruneWorktrees: () => run('Pruning worktrees…', () => api.git('pruneWorktrees'), 'Pruned worktrees'),
  };
}
