import { ignorePattern } from '../util.js';

// Context menus for working copy files, folders and conflicts.
export default function fileMenus(ctx) {
  const { act, editConflict, isDeleteConflict, openMenu, openMergeTool, resolveDeleted, status } = ctx;
  return {
    // A folder in the working copy's tree view (the Folder menu).
    wipFolder: (e, folder, files, mode) => {
      const paths = files.map((f) => f.path);
      if (mode === 'conflicted') {
        return openMenu(e, [
          { label: 'Mark all resolved', onClick: () => act.markResolved(paths) },
          '-',
          { label: 'Copy folder path', onClick: () => act.copy(folder) },
        ]);
      }
      return openMenu(e, [
        mode === 'staged'
          ? { label: 'Unstage folder', onClick: () => act.unstage(paths) }
          : { label: 'Stage folder', onClick: () => act.stage(paths) },
        ...(mode === 'staged'
          ? []
          : [{ label: 'Discard all changes in folder', onClick: () => act.discardFiles(files), danger: true }]),
        { label: 'Stash folder', onClick: () => act.stashFiles(paths) },
        ...(mode === 'staged'
          ? []
          : [
              {
                label: `Ignore all files in '${folder}/'`,
                onClick: () => act.ignore(files[0], `${ignorePattern(folder)}/`),
              },
            ]),
        '-',
        {
          label: 'Create Patch from changes in directory',
          onClick: () => act.folderPatch(folder, paths, mode === 'staged'),
        },
        { label: 'Create a file in this folder', onClick: () => act.createFile(folder) },
        '-',
        { label: 'Open folder', onClick: () => act.showInFolder(folder) },
        { label: 'Copy folder path', onClick: () => act.copy(folder) },
      ]);
    },
    sparse: (e) =>
      openMenu(e, [
        { label: 'Edit sparse checkout paths', onClick: act.sparseEdit },
        { label: 'Reapply sparse checkout', onClick: act.sparseReapply },
        '-',
        { label: 'Disable sparse checkout', onClick: act.sparseDisable, danger: true },
      ]),
    // The LFS section (`p` is a pattern when the click was on one).
    lfsPattern: (e, p) =>
      openMenu(e, [
        { label: 'Fetch all LFS files', onClick: () => act.lfsCommand('fetch') },
        { label: 'Pull all LFS files', onClick: act.lfsPull },
        { label: 'Push all LFS files', onClick: () => act.lfsCommand('push') },
        { label: 'Checkout all LFS files', onClick: () => act.lfsCommand('checkout') },
        { label: 'Prune local LFS repository', onClick: () => act.lfsCommand('prune') },
        '-',
        { label: 'Add tracking pattern…', onClick: act.lfsAddPattern },
        { label: 'View .gitattributes in editor', onClick: () => act.editFile('.gitattributes') },
        ...(p ? ['-', { label: `Stop tracking ${p}`, onClick: () => act.lfsUntrack(p), danger: true }] : []),
      ]),
    conflict: (e, f) =>
      openMenu(e, [
        isDeleteConflict(f)
          ? { label: 'Keep modified version or delete…', onClick: () => resolveDeleted(f) }
          : { label: 'Open in merge editor', onClick: () => editConflict(f.path) },
        ...(isDeleteConflict(f)
          ? []
          : [{ label: 'Open in external merge tool', onClick: () => openMergeTool(f.path) }]),
        { label: `Take current (${status?.operationInto ?? 'ours'})`, onClick: () => act.resolveOurs(f.path) },
        { label: `Take incoming (${status?.operationFrom ?? 'theirs'})`, onClick: () => act.resolveTheirs(f.path) },
        { label: 'Mark resolved', onClick: () => act.markResolved([f.path]) },
      ]),
    wipFile: (e, f, mode, files = [f]) => {
      if (files.length > 1) {
        const paths = files.map((x) => x.path);
        const n = `${files.length} files`;
        return openMenu(e, [
          { label: `${files.length} files selected`, disabled: true },
          '-',
          mode === 'staged'
            ? { label: `Unstage ${n}`, onClick: () => act.unstage(paths) }
            : { label: `Stage ${n}`, onClick: () => act.stage(paths) },
          ...(mode === 'staged'
            ? []
            : [{ label: `Discard changes to ${n}`, onClick: () => act.discardFiles(files), danger: true }]),
          { label: `Stash ${n}`, onClick: () => act.stashFiles(paths) },
          { label: `Ignore ${n}`, onClick: () => act.ignoreFiles(files) },
          '-',
          { label: 'Copy file paths', onClick: () => act.copy(paths.join('\n')) },
        ]);
      }
      const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : null;
      const ext = /\.([^./]+)$/.exec(f.path)?.[1];
      openMenu(e, [
        mode === 'staged'
          ? { label: 'Unstage', onClick: () => act.unstage([f.path]) }
          : { label: 'Stage', onClick: () => act.stage([f.path]) },
        ...(mode === 'staged' ? [] : [{ label: 'Discard changes', onClick: () => act.discard(f), danger: true }]),
        { label: 'Stash file', onClick: () => act.stashFiles([f.path]) },
        '-',
        {
          label: 'Track with Git LFS',
          submenu: [
            { label: `Track '${f.path}'`, onClick: () => act.lfsTrack(f.path.replace(/ /g, '[[:space:]]')) },
            ...(ext ? [{ label: `Track all .${ext} files`, onClick: () => act.lfsTrack(`*.${ext}`) }] : []),
            ...(dir
              ? [
                  {
                    label: `Track all files in '${dir}/'`,
                    onClick: () => act.lfsTrack(`${dir.replace(/ /g, '[[:space:]]')}/**`),
                  },
                ]
              : []),
          ],
        },
        {
          label: 'Ignore',
          submenu: [
            { label: `Ignore '${f.path}'`, onClick: () => act.ignore(f, ignorePattern(f.path)) },
            ...(ext ? [{ label: `Ignore all .${ext} files`, onClick: () => act.ignore(f, `*.${ext}`) }] : []),
            ...(dir
              ? [{ label: `Ignore all files in '${dir}/'`, onClick: () => act.ignore(f, `${ignorePattern(dir)}/`) }]
              : []),
          ],
        },
        '-',
        {
          label: 'Open in external diff tool',
          onClick: () => act.difftool(f.path, mode),
          disabled: mode === 'untracked' || f.status === '?',
          keys: 'Ctrl+D',
        },
        { label: 'Open file', onClick: () => act.openFile(f.path) },
        { label: 'Edit file', onClick: () => act.editFile(f.path), disabled: f.status === 'D' },
        { label: 'Show in folder', onClick: () => act.showInFolder(f.path), disabled: f.status === 'D' },
        '-',
        { label: 'Copy file path', onClick: () => act.copy(f.path) },
        {
          label: 'Copy file contents to clipboard',
          onClick: () => act.copyFileContents(f.path, mode === 'staged' ? 'index' : 'worktree'),
          disabled: f.status === 'D',
        },
        ...(f.status === 'D'
          ? []
          : ['-', { label: 'Delete file', onClick: () => act.deleteFile(f.path), danger: true }]),
      ]);
    },
  };
}
