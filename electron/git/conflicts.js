// Resolving conflicts: take a side, conflict parts for the merge editor,
// external merge and diff tools.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { git } = require('./run');
const { TERMINAL_TOOLS, emptyTree, options, takeSide } = require('./shared');
const { files, inside, literal, sha } = require('./validate');

module.exports = {
  // Take one side of a conflict. When that side deleted the file
  // (modify/delete conflicts), taking it means deleting the file.
  resolveOurs(repo, file) {
    return takeSide(repo, file, '--ours');
  },

  resolveTheirs(repo, file) {
    return takeSide(repo, file, '--theirs');
  },

  // Modify/delete conflicts: keep the modified file or delete it.
  resolveKeep(repo, file) {
    return git(repo, ['add', '--', ...literal([file])]);
  },

  resolveDelete(repo, file) {
    return git(repo, ['rm', '-q', '--ignore-unmatch', '--', ...literal([file])]);
  },

  // The three versions of a conflicted file, merged with `--diff3` so the
  // conflict editor can show base / current / incoming for each conflict.
  async conflictParts(repo, file) {
    files([file]);
    const show = (stage) => git(repo, ['show', `:${stage}:${file}`]).catch(() => null);
    const [base, ours, theirs] = await Promise.all([1, 2, 3].map(show));
    if (ours == null || theirs == null) return { missing: true };
    if ([base, ours, theirs].some((t) => t?.includes('\0'))) return { binary: true };
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'octa-merge-'));
    try {
      const [o, b, t] = ['current', 'base', 'incoming'].map((n) => path.join(dir, n));
      await Promise.all([fs.writeFile(o, ours), fs.writeFile(b, base ?? ''), fs.writeFile(t, theirs)]);
      // exit code = number of conflicts
      const okCodes = Array.from({ length: 128 }, (_, i) => i);
      const merged = await git(
        repo,
        ['merge-file', '-p', '--diff3', '-L', 'current', '-L', 'base', '-L', 'incoming', o, b, t],
        { okCodes },
      );
      return { merged };
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  },

  // Open the merge tool (Preferences > External Tools, else git's merge.tool);
  // resolves when the tool exits. git stages the file if the tool reports it
  // resolved.
  async mergetool(repo, file) {
    files([file]);
    const tool = options.mergeTool || (await git(repo, ['config', '--get', 'merge.tool'], { okCodes: [0, 1] })).trim();
    if (!tool) throw new Error('There is no merge tool set. Choose one in Preferences > External Tools.');
    if (TERMINAL_TOOLS.test(tool))
      throw new Error(`"${tool}" runs in a terminal. Open the Terminal and run: git mergetool -- ${file}`);
    // "Delete .orig files after merging": git's backups of the conflicted file.
    return git(repo, [
      '-c',
      `mergetool.keepBackup=${options.deleteOrig ? 'false' : 'true'}`,
      'mergetool',
      '--no-prompt',
      `--tool=${tool}`,
      '--',
      file,
    ]);
  },

  // Open one file's changes in the external diff tool (Ctrl+D).
  // `at`: 'unstaged' | 'staged' | a commit sha (its changes against its first
  // parent). Resolves when the tool exits.
  async difftool(repo, file, at) {
    files([file]);
    const config = async (key) => (await git(repo, ['config', '--get', key], { okCodes: [0, 1] })).trim();
    const tool =
      options.diffTool === 'merge'
        ? options.mergeTool || (await config('diff.tool')) || (await config('merge.tool'))
        : options.diffTool || (await config('diff.tool')) || (await config('merge.tool'));
    if (!tool) throw new Error('There is no diff tool set. Choose one in Preferences > External Tools.');
    if (TERMINAL_TOOLS.test(tool))
      throw new Error(`"${tool}" runs in a terminal. Open the Terminal and run: git difftool -- ${file}`);
    let range;
    if (at === 'unstaged') range = [];
    else if (at === 'staged') range = ['--cached'];
    else {
      sha(at);
      const parent = (await git(repo, ['rev-parse', '-q', '--verify', `${at}^`], { okCodes: [0, 1] })).trim();
      range = [parent || (await emptyTree(repo)), at];
    }
    return git(repo, ['difftool', '--no-prompt', `--tool=${tool}`, ...range, '--', ...literal([file])]);
  },

  // Undo "Mark resolved": bring back the conflict entries, keeping whatever
  // is in the working copy; a file deleted while resolving comes back too.
  async markConflicted(repo, list) {
    await git(repo, ['update-index', '--unresolve', '--', ...files(list)]);
    const exists = (f) =>
      fs.access(inside(repo, f)).then(
        () => true,
        () => false,
      );
    for (const f of list) {
      // `-m` rebuilds a content conflict; a modify/delete one only has one side.
      for (const how of ['-m', '--ours', '--theirs']) {
        if (await exists(f)) break;
        await git(repo, ['checkout', how, '--', ...literal([f])]).catch(() => {});
      }
    }
  },
};
