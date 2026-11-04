import { fileSize, short } from '../util.js';
import { formatDate } from '../datefmt.js';

// Recovery points: what Git Octa saved before a coding agent discarded or
// rewrote something, or when one asked to keep a point. Restore files, put
// the branch back, keep a removed commit on a branch, delete one, or clean up
// many. Restoring saves the current state as another point first, so it can
// be taken back the same way. Points stay until the user deletes them.
export default function recoveryActions(ctx) {
  const { api, data, dialogs, revealCommit, run, selection, setDiff, setSelection, status } = ctx;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const OLD_DAYS = 30;
  return {
    // The reflog (left panel): an entry shows its commit, which may be on no branch any more.
    selectReflog: (r) => {
      setSelection({ type: 'reflog', sha: r.sha, entry: r });
      setDiff(null);
    },
    revealCommit,
    selectRecovery: (p) => {
      setSelection({ type: 'recovery', ref: p.ref, sha: p.sha });
      setDiff(null);
    },
    // `paths` empty: every file the point has.
    recoveryRestoreFiles: async (p, paths = []) => {
      const what = paths.length === 1 ? paths[0] : paths.length ? plural(paths.length, 'file') : 'every file';
      const ok = await dialogs.confirm({
        title: 'Restore files',
        message: `Put ${what} back the way ${paths.length === 1 ? 'it was' : 'they were'} before ${p.label}? Your current versions are saved in a new recovery point first. Your branch and staged changes stay as they are.`,
        confirmLabel: 'Restore',
      });
      if (ok)
        run(
          'Restoring…',
          () => api.git('restoreRecoveryFiles', p.ref, paths),
          (r) => `Restored ${plural(r.restored, 'file')}`,
        );
    },
    recoveryRollback: async (p) => {
      if (!p.branch || p.branch !== status?.branch) return;
      const ok = await dialogs.confirm({
        title: `Put ${p.branch} back`,
        message: `Put ${p.branch} back on ${short(p.head)} and every file back the way it was before ${p.label}? Commits made on ${p.branch} since and your current files are saved in a new recovery point first.`,
        confirmLabel: `Put ${p.branch} Back`,
        danger: true,
      });
      if (ok)
        run('Putting it back…', () => api.git('rollbackToRecovery', p.ref), `${p.branch} is back to before ${p.label}`);
    },
    // A commit the point kept (the old HEAD, or one the action removed) on a new branch.
    recoveryBranch: async (sha, suggestion = '') => {
      const r = await dialogs.prompt({
        title: `Create branch at ${short(sha)}`,
        submitLabel: 'Create Branch',
        fields: [{ name: 'name', label: 'Branch name', value: suggestion, placeholder: 'branch name' }],
      });
      const name = r?.name.trim();
      if (name) run('Creating branch…', () => api.git('createBranch', name, sha, false), `Created ${name}`);
    },
    recoveryDelete: async (p) => {
      const ok = await dialogs.confirm({
        title: 'Delete recovery point',
        message: `Delete the recovery point saved before ${p.label}? It can't be brought back.`,
        confirmLabel: 'Delete',
        danger: true,
      });
      if (!ok) return;
      if (await run('Deleting…', () => api.git('deleteRecoveryPoint', p.ref), 'Recovery point deleted'))
        if (selection.type === 'recovery' && selection.ref === p.ref) setSelection({ type: 'wip' });
    },
    // Deletes the points older than OLD_DAYS, or all of them, after saying
    // what they hold and what deleting them means.
    recoveryCleanUp: async () => {
      const points = data?.recovery ?? [];
      if (!points.length) return;
      const cutoff = Math.floor(Date.now() / 1000) - OLD_DAYS * 86400;
      const old = points.filter((p) => p.time < cutoff).length;
      const space = await api.git('recoveryDiskUsage').catch(() => null);
      const oldest = Math.min(...points.map((p) => p.time));
      const held = space == null ? '' : ` They keep ${fileSize(space)} on disk that no branch, tag or stash needs.`;
      const choice = await dialogs.choose({
        title: 'Clean up recovery points',
        message: `This repository has ${plural(points.length, 'recovery point')}, saved since ${formatDate(oldest, 'date')}.${held} Git Octa keeps them until you delete them. They're the only copy of what coding agents discarded or rewrote, and they keep every file they saved, even one you deleted on purpose, such as a password. Deleting them can't be undone. Git frees the space the next time it cleans up the repository.`,
        choices: [
          ...(old && old < points.length
            ? [{ label: `Delete ${old} Older Than ${OLD_DAYS} Days`, value: cutoff, danger: true }]
            : []),
          { label: points.length === 1 ? 'Delete It' : `Delete All ${points.length}`, value: 0, danger: true },
        ],
      });
      if (choice == null) return;
      const ok = await run(
        'Deleting…',
        () => api.git('deleteRecoveryPoints', choice),
        (n) => `Deleted ${plural(n, 'recovery point')}`,
      );
      if (ok && selection.type === 'recovery') {
        const kept = choice && points.find((p) => p.ref === selection.ref)?.time >= choice;
        if (!kept) setSelection({ type: 'wip' });
      }
    },
  };
}
