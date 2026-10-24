import * as api from '../api.js';
import ConflictEditor from '../components/ConflictEditor.jsx';
import { conflictCount, parseDiff3 } from '../merge.js';

// A conflict where one side deleted the file (DU, UD, DD).
export const isDeleteConflict = (f) => /D/.test(f.kind ?? '');

// Conflicts and operations in progress (merge, rebase, cherry-pick).
export default function conflictActions(ctx) {
  const { act, dialogs, refresh, run, status, toast, undoable } = ctx;

  // "<file> has been modified on X, but deleted on Y" prompt.
  const resolveDeleted = async (f) => {
    const into = status?.operationInto ?? 'the current branch';
    const from = status?.operationFrom ?? 'the incoming branch';
    const [modifiedOn, deletedOn] = f.kind === 'DU' ? [from, into] : [into, from];
    const choice = await dialogs.choose({
      title: 'Modified on one side, deleted on the other',
      message:
        f.kind === 'DD'
          ? `${f.path} was deleted on both sides.`
          : `${f.path} has been modified on ${modifiedOn}, but deleted on ${deletedOn}.`,
      choices: [
        ...(f.kind === 'DD' ? [] : [{ label: 'Keep the Modified File', value: 'keep', primary: true }]),
        { label: 'Delete The File', value: 'delete', danger: true },
      ],
    });
    if (choice === 'keep') run('Resolving…', () => api.git('resolveKeep', f.path), `Kept ${f.path}`);
    if (choice === 'delete') run('Resolving…', () => api.git('resolveDelete', f.path), `Deleted ${f.path}`);
  };
  const openMergeTool = (path) =>
    run('Waiting for the merge tool…', () => api.git('mergetool', path), `Merge tool finished for ${path}`);
  const editConflict = async (path) => {
    const f = status?.conflicted.find((c) => c.path === path);
    if (f && isDeleteConflict(f)) return resolveDeleted(f);
    let parts;
    try {
      parts = await api.git('conflictParts', path);
    } catch (e) {
      toast(e.message, 'error');
      return undefined;
    }
    const labels = { a: status?.operationInto ?? 'current', b: status?.operationFrom ?? 'incoming' };
    if (parts.binary || parts.missing) {
      const side = await dialogs.choose({
        title: 'Resolve conflict',
        message: `${path} is ${parts.binary ? 'a binary file' : 'missing on one side'}, so it can't be merged line by line. Which version do you want?`,
        choices: [
          { label: `Take current (${labels.a})`, value: 'ours' },
          { label: `Take incoming (${labels.b})`, value: 'theirs' },
        ],
      });
      if (side === 'ours') act.resolveOurs(path);
      if (side === 'theirs') act.resolveTheirs(path);
      return undefined;
    }
    const segments = parseDiff3(parts.merged);
    if (!conflictCount(segments)) {
      return run(
        'Resolving…',
        async () => {
          await api.git('writeFile', path, parts.merged);
          await api.git('stage', [path]);
        },
        'The merge tool resolved this conflict on its own',
      );
    }
    const saved = await dialogs.custom(
      ({ close }) => (
        <ConflictEditor
          path={path}
          segments={segments}
          labels={labels}
          close={close}
          onExternal={() => openMergeTool(path)}
        />
      ),
      { full: true },
    );
    if (saved === 'resolved') toast(`Marked ${path} as resolved`, 'success');
    if (saved === 'markers') toast(`Saved ${path} with conflict markers; it is still conflicted`);
    if (saved) refresh();
    return undefined;
  };

  return {
    resolveDeleted,
    openMergeTool,
    editConflict,
    // Once the rebase finishes, Undo puts the branch back where it was before
    // the rebase started (ORIG_HEAD).
    rebaseContinue: () =>
      undoable(
        'rebase',
        'Continuing rebase…',
        () => api.git('rebaseContinue'),
        'Rebase complete',
        async (_, after) => {
          if (!after.branch || (await api.git('status')).operation) return null;
          const orig = await api.git('resolveCommit', 'ORIG_HEAD').catch(() => null);
          if (!orig || orig === after.sha) return null;
          return {
            before: { sha: orig, branch: after.branch },
            undo: () => api.git('reset', orig, 'keep'),
            redo: () => api.git('reset', after.sha, 'keep'),
          };
        },
      ),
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
