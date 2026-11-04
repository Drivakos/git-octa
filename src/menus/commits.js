import * as api from '../api.js';
import { short } from '../util.js';

// Context menus for commits and their files.
export default function commitMenus(ctx) {
  const { act, commitItems, menus, openMenu, regroupable, run, selectedCommits, selection, setDiff } = ctx;
  return {
    commit: (e, c) =>
      selection.type === 'commits' && selection.shas.includes(c.sha)
        ? menus.commits(e, selectedCommits)
        : openMenu(e, [
            ...commitItems(c),
            '-',
            { label: 'Copy commit SHA', onClick: () => act.copy(c.sha) },
            { label: 'Save as a patch', onClick: () => act.createPatch(c) },
          ]),
    // The uncommitted changes row at the top of the graph.
    wip: (e) =>
      openMenu(e, [
        { label: 'Copy context for AI chat', onClick: act.copyContext },
        '-',
        { label: 'Stash changes', onClick: act.stash },
        { label: 'Discard all changes', onClick: act.discardAll, danger: true },
      ]),
    commits: (e, list) =>
      openMenu(e, [
        { label: `${list.length} selected commits`, disabled: true },
        '-',
        { label: `Cherry pick ${list.length} commits`, onClick: () => act.cherryPickMany(list) },
        { label: `Revert ${list.length} commits`, onClick: () => act.revertMany(list) },
        { label: `Squash ${list.length} commits`, onClick: () => act.rebaseSelection(list, 'squash') },
        { label: `Drop ${list.length} commits`, onClick: () => act.rebaseSelection(list, 'drop'), danger: true },
        { label: `Move ${list.length} commits up`, onClick: () => act.moveCommits(list, 'up') },
        { label: `Move ${list.length} commits down`, onClick: () => act.moveCommits(list, 'down') },
        ...(regroupable(list)
          ? [{ label: `Regroup ${list.length} commits with AI`, onClick: () => act.regroup(list) }]
          : []),
        '-',
        { label: 'Save commits as a patch', onClick: () => act.createPatches(list) },
        { label: 'Copy commit SHAs', onClick: () => act.copy(list.map((c) => c.sha).join('\n')) },
      ]),
    commitFile: (e, f, { sha, stash, files = [f], folder }) =>
      openMenu(
        e,
        folder
          ? [
              ...(stash
                ? [
                    {
                      label: 'Apply this folder from the stash',
                      onClick: () =>
                        run(
                          'Applying files…',
                          async () => {
                            for (const x of files.filter((y) => y.status !== 'D'))
                              await api.git('stashApplyFile', stash.ref, x.path);
                          },
                          `Applied ${folder}/ from ${stash.ref}`,
                        ),
                    },
                  ]
                : [
                    {
                      label: 'Restore folder from this commit',
                      onClick: () =>
                        act.restoreFiles(
                          sha,
                          files.filter((x) => x.status !== 'D').map((x) => x.path),
                        ),
                    },
                  ]),
              '-',
              { label: 'Open folder', onClick: () => act.showInFolder(folder) },
              { label: 'Copy folder path', onClick: () => act.copy(folder) },
            ]
          : files.length > 1
            ? [
                { label: `${files.length} files selected`, disabled: true },
                '-',
                ...(stash
                  ? [
                      {
                        label: `Apply ${files.length} stashed files`,
                        onClick: () =>
                          run(
                            'Applying files…',
                            async () => {
                              for (const x of files.filter((y) => y.status !== 'D'))
                                await api.git('stashApplyFile', stash.ref, x.path);
                            },
                            `Applied ${files.length} files from ${stash.ref}`,
                          ),
                      },
                    ]
                  : [
                      {
                        label: 'Restore selected files to this version',
                        onClick: () =>
                          act.restoreFiles(
                            sha,
                            files.filter((x) => x.status !== 'D').map((x) => x.path),
                          ),
                      },
                    ]),
                '-',
                { label: 'Copy file paths', onClick: () => act.copy(files.map((x) => x.path).join('\n')) },
              ]
            : [
                ...(stash
                  ? [
                      {
                        label: 'Apply this file from the stash',
                        onClick: () => act.stashApplyFile(stash, f.path),
                        disabled: f.status === 'D',
                      },
                    ]
                  : [
                      {
                        label: 'Restore this version of the file',
                        onClick: () => act.restoreFile(sha, f.path),
                        disabled: f.status === 'D',
                      },
                      {
                        label: 'Compare with working copy',
                        onClick: () =>
                          setDiff({
                            kind: 'compare',
                            sha,
                            path: f.path,
                            status: f.status,
                            label: `${short(sha)} ↔ working copy`,
                          }),
                      },
                    ]),
                '-',
                { label: 'Open in external diff tool', onClick: () => act.difftool(f.path, sha), keys: 'Ctrl+D' },
                { label: 'Open file', onClick: () => act.openFile(f.path), disabled: f.status === 'D' },
                { label: 'Show in folder', onClick: () => act.showInFolder(f.path), disabled: f.status === 'D' },
                '-',
                { label: 'Copy file path', onClick: () => act.copy(f.path) },
                {
                  label: 'Copy file contents',
                  onClick: () => act.copyFileContents(f.path, sha),
                  disabled: f.status === 'D',
                },
              ],
      ),
  };
}
