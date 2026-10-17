import * as api from '../api.js';

// Conflicts and operations in progress (merge, rebase, cherry-pick).
export default function conflictActions(ctx) {
  const { dialogs, run } = ctx;
  return {
    rebaseContinue: () => run('Continuing rebase…', () => api.git('rebaseContinue'), 'Rebase complete'),
    rebaseSkip: async () => {
      const ok = await dialogs.confirm({
        title: 'Skip commit',
        message:
          'Leave the commit being replayed out of the rebased branch? Any changes you made while resolving it are discarded.',
        confirmLabel: 'Skip Commit',
        danger: true,
      });
      if (ok) run('Skipping commit…', () => api.git('rebaseSkip'), 'Skipped commit');
    },
    markConflicted: (paths) =>
      run(
        'Marking conflicted…',
        () => api.git('markConflicted', paths),
        `Marked ${paths.length > 1 ? `${paths.length} files` : paths[0]} conflicted`,
      ),
    markResolved: (paths) =>
      run(
        'Marking resolved…',
        () => api.git('stage', paths),
        paths.length > 1 ? 'Marked all conflicts resolved' : `Marked ${paths[0]} resolved`,
      ),
    resolveOurs: (path) => run('Resolving…', () => api.git('resolveOurs', path), `Kept the current version of ${path}`),
    resolveTheirs: (path) =>
      run('Resolving…', () => api.git('resolveTheirs', path), `Took the incoming version of ${path}`),
    abort: async (kind) => {
      if (
        await dialogs.confirm({
          title: `Abort ${kind}`,
          message: `Abort the ${kind} and return to the state before it started?`,
          confirmLabel: 'Abort',
          danger: true,
        })
      ) {
        run('Aborting…', () => api.git('abort', kind), `Aborted ${kind}`);
      }
    },
  };
}
