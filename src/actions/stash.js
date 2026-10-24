import * as api from '../api.js';
import { stashName } from '../util.js';

// Stashes: stash, apply, pop, rename, drop.
export default function stashActions(ctx) {
  const {
    act,
    data,
    dialogs,
    repoPath,
    run,
    setDiff,
    setSelection,
    setWipBody,
    setWipMessage,
    status,
    toast,
    undoable,
    wipBody,
    wipMessage,
  } = ctx;
  return {
    aiStashMessage: async () => {
      if (!(await act.aiReady())) return undefined;
      try {
        return (await api.aiStashMessage()).message;
      } catch (e) {
        toast(`AI: ${e.message}`, 'error');
        return undefined;
      }
    },
    // A message typed on the "Work in progress" row names the stash
    // straight away; with none, ask for one (AI can write it).
    // One click: the commit summary and description are the
    // stash's message; with no summary it is "WIP on <branch>".
    stash: async () => {
      // A commit template ("chore: ") is not a name.
      const template = await api
        .repoSettings(repoPath)
        .then((r) => (r.template?.apply ? r.template : null))
        .catch(() => null);
      const named = wipMessage.trim() === (template?.summary?.trim() ?? '') ? '' : wipMessage.trim();
      const body = wipBody.trim() === (template?.body?.trim() ?? '') ? '' : wipBody.trim();
      const name = named || (status?.branch ? `WIP on ${status.branch}` : '');
      const message = [name, body].filter(Boolean).join('\n\n');
      if (await run('Stashing…', () => api.git('stashPush', message), name ? `Stashed "${name}"` : 'Changes stashed')) {
        if (named || body) {
          setWipMessage('');
          setWipBody('');
        }
      }
    },
    // Applying a named stash brings its name and description back to the
    // commit message, unless one is already typed. "WIP on …" isn't a name.
    restoreWipName: (s) => {
      const n = stashName(s?.message);
      if (!n || /^WIP on /.test(n) || wipMessage.trim()) return;
      setWipMessage(n);
      if (s.body && !wipBody.trim()) setWipBody(s.body);
    },
    pop: async () => {
      const top = data?.stashes[0];
      if (await run('Popping stash…', () => api.git('stashPop', 'stash@{0}'), 'Stash popped')) act.restoreWipName(top);
    },
    stashApply: async (s) => {
      if (await run('Applying stash…', () => api.git('stashApply', s.ref), 'Stash applied')) act.restoreWipName(s);
    },
    stashPop: async (s) => {
      if (await run('Popping stash…', () => api.git('stashPop', s.ref), 'Stash popped')) {
        act.restoreWipName(s);
        setSelection({ type: 'wip' });
      }
    },
    stashFiles: async (paths) => {
      const r = await dialogs.prompt({
        title: `Stash ${paths.length > 1 ? `${paths.length} files` : paths[0]}`,
        submitLabel: 'Stash',
        fields: [{ name: 'message', label: 'Message (optional)' }],
      });
      if (r)
        run(
          'Stashing…',
          () => api.git('stashFiles', paths, r.message.trim()),
          `Stashed ${paths.length > 1 ? `${paths.length} files` : paths[0]}`,
        );
    },
    stashRename: async (s) => {
      const r = await dialogs.prompt({
        title: 'Rename stash',
        submitLabel: 'Save',
        fields: [{ name: 'message', label: 'Message', value: s.message.replace(/^(?:WIP on|On) [^:]+: /, '') }],
      });
      if (r?.message.trim()) act.stashRenameTo(s, r.message);
    },
    // The stash keeps its place (stash@{n}), so the selection stays on it.
    stashRenameTo: (s, message) =>
      run('Updating stash…', () => api.git('stashRename', s.ref, message.trim()), 'Stash message updated'),
    // From the conflict prevention popover: deal with the conflicts now.
    resolveTarget: async (method, target) => {
      const cur = status?.branch ?? 'HEAD';
      setSelection({ type: 'wip' });
      setDiff(null);
      if (method === 'merge')
        await run(`Merging ${target} into ${cur}…`, () => api.git('merge', target), `Merged ${target} into ${cur}`);
      else
        await run(`Rebasing ${cur} onto ${target}…`, () => api.git('rebase', target), `Rebased ${cur} onto ${target}`);
    },
    stashApplyFile: (s, path) =>
      run('Applying file…', () => api.git('stashApplyFile', s.ref, path), `Applied ${path} from ${s.ref}`),
    stashDrop: async (s) => {
      if (
        !(await dialogs.confirm({
          title: 'Delete stash',
          message: `Delete "${s.message}"? Undo brings it back while the app is open.`,
          confirmLabel: 'Delete',
          danger: true,
        }))
      )
        return;
      let dropped;
      const ok = await undoable(
        'delete stash',
        'Deleting stash…',
        async () => {
          dropped = await api.git('stashDrop', s.ref);
        },
        'Stash deleted',
        () =>
          dropped
            ? {
                undo: () => api.git('stashRestore', dropped),
                redo: () => api.git('stashDrop', `stash@{${dropped.index}}`),
              }
            : null,
      );
      if (ok) setSelection({ type: 'wip' });
    },
  };
}
