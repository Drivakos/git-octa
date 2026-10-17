import * as api from '../api.js';

// Submodules.
export default function submoduleActions(ctx) {
  const { dialogs, openPath, repoPath, run, setDiff, setSelection, setWipMessage, status, wipMessage } = ctx;
  return {
    // "Add a new submodule".
    addSubmodule: async () => {
      const r = await dialogs.prompt({
        title: 'Add a new submodule',
        submitLabel: 'Add Submodule',
        fields: [
          { name: 'url', label: 'URL', placeholder: 'https://github.com/owner/repo.git' },
          { name: 'path', label: 'Path (optional)', placeholder: 'Defaults to the repository name' },
        ],
      });
      const url = r?.url.trim();
      if (url)
        run(
          'Adding submodule…',
          () => api.git('submoduleAdd', url, r.path.trim().replace(/\/+$/, '') || undefined),
          'Submodule Added',
        );
    },
    updateSubmodules: (paths) =>
      run(
        'Updating submodules…',
        () => api.git('submoduleUpdate', paths),
        paths?.length === 1 ? `Updated ${paths[0]}` : 'Submodules updated',
      ),
    openSubmodule: (p) => openPath(`${repoPath}/${p}`),
    selectSubmodule: (p) => {
      setSelection({ type: 'submodule', path: p });
      setDiff(null);
    },
    submoduleSetUrl: (m, url) =>
      run('Updating submodule…', () => api.git('submoduleSetUrl', m.path, url), `${m.name} now points to ${url}`),
    submoduleReset: async (m) => {
      const ok = await dialogs.confirm({
        title: 'Discard Submodule Changes',
        message: `Check out the commit this repository records for ${m.name} and discard its uncommitted changes and untracked files? This cannot be undone.`,
        confirmLabel: 'Discard',
        danger: true,
      });
      if (ok)
        run('Discarding submodule changes…', () => api.git('submoduleReset', m.path), `Discarded changes in ${m.name}`);
    },
    // The pending summary (the "// WIP" text) leads the commit message.
    submoduleCommit: async (m) => {
      const others = (status?.staged ?? []).filter((f) => f.path !== m.path && f.path !== '.gitmodules');
      if (
        others.length &&
        !(await dialogs.confirm({
          title: 'Commit Changes',
          message: 'You already have staged changes, would you like to commit these too?',
          confirmLabel: 'Yes',
        }))
      )
        return;
      if (await run('Committing…', () => api.git('submoduleCommit', m.path, wipMessage), `Committed ${m.name}`))
        setWipMessage('');
    },
    submoduleRemove: async (m) => {
      const choice = await dialogs.choose({
        title: 'Delete this submodule',
        message: `This is a destructive operation, are you sure you want to delete "${m.name}"? Its folder and local copy are removed.`,
        choices: [
          { label: 'Delete', value: 'delete', danger: true },
          { label: 'Delete and Commit', value: 'commit', danger: true },
        ],
      });
      if (!choice) return;
      if (
        await run(
          'Deleting submodule…',
          () => api.git('submoduleRemove', m.path, choice === 'commit'),
          `Deleted ${m.name}`,
        )
      )
        setSelection({ type: 'wip' });
    },
  };
}
