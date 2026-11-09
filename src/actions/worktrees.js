import * as agentApi from '../api.js';
import { short } from '../util.js';

// Worktrees.
export default function worktreeActions(ctx) {
  const { api, dialogs, loadAgentTasks, openPath, refresh, refs, repo, repoPath, run, setBusy, status, toast } = ctx;
  // A branch and folder name from the task's first words.
  const slug = (text) =>
    text
      .toLowerCase()
      .split(/\s+/)
      .slice(0, 5)
      .join('-')
      .replace(/[^a-z0-9-]+/g, '')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'task';
  // The installed agents, or null (with a toast) when there is none.
  const installedAgents = async () => {
    const found = (await agentApi.agentsStatus()).agents.filter((a) => a.found);
    if (found.length) return found;
    toast('Install Claude Code or Codex first. Preferences ▸ Coding Agents shows what Git Octa found.', 'error');
    return null;
  };
  // Starts the agent in `dir` with the task, then shows it on the worktree.
  const launch = async (dir, agent, task, branch) => {
    const ok = await run(
      'Starting the agent…',
      () => agentApi.startAgentTask(dir, agent, task, branch),
      (t) => `Started ${t.name} in ${dir}`,
    );
    if (ok) loadAgentTasks();
    return ok;
  };
  return {
    // New Agent Task: a branch and worktree for the task, then the agent in a
    // terminal there, with the task as its first prompt.
    newAgentTask: async () => {
      if (!status?.oid) {
        toast('Make a commit first, then start an agent task', 'error');
        return;
      }
      const found = await installedAgents();
      if (!found) return;
      const parent = repoPath.slice(0, repoPath.lastIndexOf('/'));
      const r = await dialogs.prompt({
        title: 'New agent task',
        message: `The agent works on a new branch in a worktree of its own, so your working copy here stays as it is. It starts from ${status.branch ?? short(status.oid)}.`,
        submitLabel: 'Start Task',
        fields: [
          { name: 'task', type: 'textarea', label: 'Task', rows: 4, placeholder: 'What should the agent do?' },
          ...(found.length > 1
            ? [
                {
                  name: 'agent',
                  type: 'select',
                  label: 'Agent',
                  value: found[0].id,
                  options: found.map((a) => ({ value: a.id, label: a.name })),
                },
              ]
            : []),
          { name: 'branch', label: 'Branch', placeholder: 'agent/ and the task’s first words' },
          { name: 'dir', label: 'Folder', placeholder: `${parent}/${repo.name}- and the task’s first words` },
        ],
      });
      const task = r?.task.trim();
      if (!task) return;
      const agent = r.agent || found[0].id;
      const branch = r.branch.trim() || `agent/${slug(task)}`;
      const dir = r.dir.trim() || `${parent}/${repo.name}-${slug(task)}`;
      const made = await run(
        'Creating worktree…',
        () => api.git('addWorktree', dir, branch, true, status.oid),
        `Created ${branch} in ${dir}`,
      );
      if (made) await launch(dir, agent, task, branch);
    },
    // A coding agent in an existing worktree.
    agentInWorktree: async (w) => {
      const found = await installedAgents();
      if (!found) return;
      const r = await dialogs.prompt({
        title: `Start a coding agent in ${w.path.split('/').pop()}`,
        submitLabel: 'Start Agent',
        fields: [
          { name: 'task', type: 'textarea', label: 'Task', rows: 4, placeholder: 'What should the agent do?' },
          ...(found.length > 1
            ? [
                {
                  name: 'agent',
                  type: 'select',
                  label: 'Agent',
                  value: found[0].id,
                  options: found.map((a) => ({ value: a.id, label: a.name })),
                },
              ]
            : []),
        ],
      });
      const task = r?.task.trim();
      if (task) await launch(w.path, r.agent || found[0].id, task, w.branch ?? null);
    },
    openWorktree: (p) => openPath(p),
    // With no branch or commit: a new branch from HEAD ("Add Worktree").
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
        // git: "cannot remove a locked working tree, lock reason: …".
        const locked = /locked working tree|is locked/.test(e.message);
        if (!locked && !/contains modified or untracked files|is dirty/.test(e.message)) {
          toast(e.message, 'error');
          refresh();
          return;
        }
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
      agentApi.forgetAgentTask(w.path).then(loadAgentTasks, () => {});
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
        title: 'Lock worktree',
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
