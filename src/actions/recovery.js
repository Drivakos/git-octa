import { short } from '../util.js';

// Recovery points: what Git Octa saved before a coding agent discarded or
// rewrote something. Restore files, put the branch back, keep a removed
// commit on a branch, delete. Restoring saves the current state as another
// point first, so it can be taken back the same way.
export default function recoveryActions(ctx) {
  const { api, dialogs, run, selection, setDiff, setSelection, status } = ctx;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  return {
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
  };
}
