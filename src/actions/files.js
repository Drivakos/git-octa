import { patchSummary } from '../diff.js';
import { ignorePattern, short } from '../util.js';

// The working copy: stage, unstage, discard, hunks, ignore, file edits.
export default function fileActions(ctx) {
  const {
    api,
    dialogs,
    diff,
    editorRef,
    moveInverse,
    repoPath,
    run,
    setDiff,
    setEncoding,
    setSelection,
    settleEditor,
    status,
    toast,
    undoable,
  } = ctx;
  // Discard with Undo: the backend keeps what it throws away (null when it
  // couldn't, e.g. too much), and Undo puts it back unless it was edited since.
  const discardUndoable = (label, success, discard) => {
    let kept = null;
    return undoable(
      label,
      'Discarding…',
      async () => {
        kept = await discard();
        if (!kept) toast(`These changes were too large to keep, so they can't be undone`, 'info');
      },
      success,
      () =>
        kept && {
          undo: () => api.git('restoreDiscarded', kept),
          redo: discard,
        },
    );
  };
  return {
    ignore: async (f, pattern) => {
      const tracked = f.status !== '?';
      const choice = await dialogs.choose({
        title: 'Ignore',
        message: `Add ${pattern} to .gitignore?${tracked ? `\n\n${f.path} is tracked; ignoring only affects files that aren't. "Untrack and Ignore" also removes it from the repository (the file stays on disk).` : ''}`,
        choices: [
          { label: 'Ignore', value: 'ignore', primary: !tracked },
          ...(tracked ? [{ label: 'Untrack and Ignore', value: 'untrack', primary: true }] : []),
        ],
      });
      if (choice)
        run(
          'Ignoring…',
          () => api.git('ignore', pattern, choice === 'untrack' ? [f.path] : []),
          `Added ${pattern} to .gitignore`,
        );
    },
    // Ignore several files at once.
    ignoreFiles: async (files) => {
      const tracked = files.filter((f) => f.status !== '?');
      const choice = await dialogs.choose({
        title: `Ignore ${files.length} files?`,
        message: `Add ${files.length} entries to .gitignore?${tracked.length ? `\n\n${tracked.length} of them are tracked; ignoring only affects files that aren't. "Untrack and Ignore" also removes them from the repository (the files stay on disk).` : ''}`,
        choices: [
          { label: 'Ignore', value: 'ignore', primary: !tracked.length },
          ...(tracked.length ? [{ label: 'Untrack and Ignore', value: 'untrack', primary: true }] : []),
        ],
      });
      if (choice) {
        run(
          'Ignoring…',
          () =>
            api.git(
              'ignore',
              files.map((f) => ignorePattern(f.path)),
              choice === 'untrack' ? tracked.map((f) => f.path) : [],
            ),
          `Added ${files.length} files to .gitignore`,
        );
      }
    },
    restoreFiles: async (sha, paths) => {
      if (!paths.length) return;
      const dirty = status
        ? paths.filter((p) => [...status.unstaged, ...status.staged, ...status.untracked].some((f) => f.path === p))
        : [];
      const ok = await dialogs.confirm({
        title: 'Restore files',
        message: `Restore ${paths.length} selected files to how they were in ${short(sha)}?${dirty.length ? ` Restoring the selected files will overwrite your local changes in ${dirty.length} files.` : ''}`,
        confirmLabel: 'Restore',
        danger: dirty.length > 0,
      });
      if (ok)
        run(
          'Restoring…',
          () => api.git('restoreFromCommit', sha, paths),
          `Restored ${paths.length} files from ${short(sha)}`,
        );
    },
    restoreFile: async (sha, path) => {
      const dirty = status && [...status.unstaged, ...status.staged, ...status.untracked].some((f) => f.path === path);
      const ok = await dialogs.confirm({
        title: 'Restore file',
        message: `Restore ${path} to how it was in ${short(sha)}?${dirty ? ' This will overwrite your local changes to it.' : ''}`,
        confirmLabel: 'Restore',
        danger: dirty,
      });
      if (ok) run('Restoring…', () => api.git('restoreFromCommit', sha, [path]), `Restored ${path} from ${short(sha)}`);
    },
    // "Copy file contents": `where` is 'worktree',
    // 'index' or a commit.
    copyFileContents: async (path, where = 'worktree') => {
      try {
        const f = await api.git('fileText', where, path);
        if (!f) throw new Error(`${path} doesn't exist there`);
        if (f.binary || f.tooLarge) throw new Error(`${path} is ${f.binary ? 'a binary file' : 'too large'}`);
        await api.copy(f.text);
        toast('Copied file contents to clipboard');
      } catch (e) {
        toast(e.message, 'error');
      }
    },
    saveFile: (path, text) => run('Saving…', () => api.git('saveFile', path, text), `Saved ${path}`),
    // "New file here" / "Create File".
    createFile: async (folder = '') => {
      const r = await dialogs.prompt({
        title: folder ? `Create a file in ${folder}/` : 'Create File',
        submitLabel: 'Create File',
        fields: [{ name: 'name', label: 'File name', placeholder: 'File name', value: folder ? `${folder}/` : '' }],
      });
      const name = r?.name.trim().replace(/^\/+/, '');
      if (!name) return;
      if (await run('Creating file…', () => api.git('createFile', name), `Created ${name}`)) {
        setSelection({ type: 'wip' });
        setDiff({ kind: 'wip', path: name, status: '?', mode: 'untracked', edit: true });
      }
    },
    // "Edit File": the File View of the working copy, editing.
    editFile: (path) => {
      setSelection({ type: 'wip' });
      setDiff({ kind: 'wip', path, status: 'M', mode: 'unstaged', edit: true });
    },
    deleteFile: async (path) => {
      if (
        await dialogs.confirm({
          title: 'Delete file',
          message: `This will delete the "${path}". Are you sure you want to continue?`,
          confirmLabel: 'Delete',
          danger: true,
        })
      ) {
        if ((await run('Deleting file…', () => api.git('deleteFile', path), `Deleted ${path}`)) && diff?.path === path)
          setDiff(null);
      }
    },
    // "Save folder changes as a patch".
    folderPatch: async (folder, paths, staged) => {
      try {
        const text = await api.git('wipPatch', paths, staged);
        if (!text.trim()) {
          toast('No changes to put in a patch');
          return;
        }
        const where = await api.savePatch(text, `${folder.replace(/\//g, '-')}.patch`);
        if (where) toast(`Saved patch to ${where}`, 'success');
      } catch (e) {
        toast(e.message, 'error');
      }
    },
    // Preferences > Encoding, also picked from the diff header.
    setEncoding: async (enc) => {
      try {
        const cur = await api.repoSettings(repoPath);
        await api.setRepoSettings({ ...cur, encoding: enc }, repoPath);
        setEncoding(enc);
      } catch (e) {
        toast(e.message, 'error');
      }
    },
    stage: async (paths) => (await settleEditor(paths)) && run('Staging…', () => api.git('stage', paths)),
    unstage: (paths) => run('Unstaging…', () => api.git('unstage', paths)),
    stageAll: async () => (await settleEditor(null)) && run('Staging…', () => api.git('stageAll')),
    // The file being edited in File View: { path, dirty(), save() }.
    trackEditor: (entry, old) => {
      if (entry || editorRef.current === old) editorRef.current = entry;
    },
    // Saving a file that changed on disk since editing started.
    askOverwrite: (path) =>
      dialogs.choose({
        title: `Save ${path}?`,
        message: `The file has been modified outside of Git Octa. Do you want to discard your changes, or overwrite the file?`,
        choices: [
          { label: 'Drop my edits', value: 'discard' },
          { label: 'Overwrite with my edits', value: 'overwrite', primary: true },
        ],
      }),
    unstageAll: () => run('Unstaging…', () => api.git('unstageAll')),
    discard: async (f) => {
      const untracked = f.status === '?';
      const ok = await dialogs.confirm({
        title: 'Discard changes',
        message: untracked ? `Delete the untracked file ${f.path}?` : `Discard unstaged changes to ${f.path}?`,
        confirmLabel: 'Discard',
        danger: true,
      });
      if (ok)
        discardUndoable(`discard ${f.path}`, `Discarded ${f.path}`, () => api.git('discard', [f.path], untracked));
    },
    discardFiles: async (files) => {
      const ok = await dialogs.confirm({
        title: 'Discard changes',
        message: `Discard unstaged changes to the ${files.length} selected files${files.some((f) => f.status === '?') ? ' and delete the untracked ones' : ''}?`,
        confirmLabel: 'Discard',
        danger: true,
      });
      if (!ok) return;
      const untracked = files.filter((f) => f.status === '?').map((f) => f.path);
      const tracked = files.filter((f) => f.status !== '?').map((f) => f.path);
      discardUndoable(`discard ${files.length} files`, `Discarded changes to ${files.length} files`, async () => {
        const kept = [
          tracked.length ? await api.git('discard', tracked, false) : [],
          untracked.length ? await api.git('discard', untracked, true) : [],
        ];
        return kept.every(Boolean) ? kept.flat() : null;
      });
    },
    discardAll: async () => {
      const ok = await dialogs.confirm({
        title: 'Discard all changes',
        message: 'This reverts every unstaged change and deletes all untracked files. Staged changes are kept.',
        confirmLabel: 'Discard all',
        danger: true,
      });
      if (ok) discardUndoable('discard all changes', 'Discarded unstaged changes', () => api.git('discardAll'));
    },
    applyPatch: (patch, opts) => run('Applying…', () => api.git('applyPatch', patch, opts)),
    // Apply Patch: a .patch / .diff file. format-patch output (Save as Patch
    // on commits) can go in as commits, keeping their authors and messages.
    applyPatchFile: async () => {
      let picked;
      try {
        picked = await api.pickPatch();
      } catch (e) {
        toast(e.message, 'error');
        return;
      }
      if (!picked) return;
      const { name, bytes } = picked;
      const { commits, files } = patchSummary(bytes);
      if (!files) {
        toast(`${name} has no changes in it`, 'error');
        return;
      }
      const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
      const onto = status?.branch ?? 'HEAD';
      const how = await dialogs.choose({
        title: 'Apply patch',
        message: commits
          ? `${name} has ${plural(commits, 'commit')} changing ${plural(files, 'file')}. Add them to ${onto} as commits, with their authors and messages, or only apply their changes to the working copy?`
          : `Apply the changes ${name} makes to ${plural(files, 'file')} to the working copy? "Apply and Stage" also stages them.`,
        choices: commits
          ? [
              { label: 'Apply to Working Copy', value: 'working' },
              { label: 'Add as Commits', value: 'commits', primary: true },
            ]
          : [
              { label: 'Apply and Stage', value: 'staged' },
              { label: 'Apply', value: 'working', primary: true },
            ],
      });
      if (!how) return;
      const apply = (reverse) => () => api.git('applyPatchFile', bytes, how, reverse);
      undoable(
        `apply ${name}`,
        'Applying patch…',
        apply(false),
        how === 'commits'
          ? `Added ${plural(commits, 'commit')} from ${name}`
          : how === 'staged'
            ? `Applied and staged ${name}`
            : `Applied ${name}`,
        how === 'commits' ? moveInverse : () => ({ undo: apply(true), redo: apply(false) }),
      );
    },
    // "Revert This Hunk" on a commit's diff.
    revertHunk: (patch) =>
      run(
        'Reverting hunk…',
        () => api.git('applyPatch', patch, { cached: false, reverse: true }),
        'Hunk reverted in the working copy',
      ),
    discardHunk: async (patch, what = 'this hunk') => {
      if (
        await dialogs.confirm({
          title: 'Discard changes',
          message: `Discard ${what} from the working copy?`,
          confirmLabel: 'Discard',
          danger: true,
        })
      ) {
        const apply = (reverse) => () => api.git('applyPatch', patch, { cached: false, reverse });
        undoable(`discard ${what}`, 'Discarding…', apply(true), null, () => ({
          undo: apply(false),
          redo: apply(true),
        }));
      }
    },
  };
}
