// @ts-check
// Things outside the app for an open repository: its files in the editor or
// file manager, a terminal there, patch files, and the clipboard.
const { clipboard, dialog, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tools = require('../external-tools');
const openRepos = require('../open-repos');
const settings = require('../settings');
const window = require('../window');
const { handle } = require('./channel');

// Apply Patch: the largest file taken as a patch.
const PATCH_LIMIT = 50 * 1024 * 1024;

function register() {
  handle('app:terminal', (repo) => tools.openTerminal(openRepos.requireOpen(repo)));
  handle('app:savePatch', async (text, suggested) => {
    const r = await dialog.showSaveDialog(window.dialogParent(), {
      title: 'Save patch',
      defaultPath: path.join(os.homedir(), String(suggested).replace(/[^\w.-]+/g, '-')),
      filters: [{ name: 'Patch files', extensions: ['patch', 'diff'] }],
    });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, String(text));
    return r.filePath;
  });
  // Apply Patch: the file's bytes, unchanged (git reads the patch's own encoding).
  handle('app:pickPatch', async () => {
    const r = await dialog.showOpenDialog(window.dialogParent(), {
      title: 'Apply patch',
      properties: ['openFile'],
      filters: [
        { name: 'Patch files', extensions: ['patch', 'diff', 'eml', 'mbox'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const file = r.filePaths[0];
    if ((await fs.promises.stat(file)).size > PATCH_LIMIT) throw new Error('That file is too large to be a patch');
    return { name: path.basename(file), bytes: await fs.promises.readFile(file) };
  });
  handle('app:openFile', async (repo, file) => {
    openRepos.requireOpen(repo);
    const full = path.resolve(repo, String(file));
    if (!full.startsWith(repo + path.sep)) throw new Error('Path is outside the repository');
    const editor = settings.get().tools.editor.trim();
    if (editor) {
      await tools.run(editor, { d: repo, f: full }, repo);
      return;
    }
    const err = await shell.openPath(full);
    if (err) throw new Error(err);
  });
  // "Show in folder": the file manager, with the file selected.
  handle('app:showInFolder', (repo, file) => {
    openRepos.requireOpen(repo);
    const full = path.resolve(repo, String(file ?? ''));
    if (full !== repo && !full.startsWith(repo + path.sep)) throw new Error('Path is outside the repository');
    if (full === repo || (fs.existsSync(full) && fs.statSync(full).isDirectory()))
      return shell.openPath(full).then((err) => {
        if (err) throw new Error(err);
      });
    if (!fs.existsSync(full)) throw new Error(`${file} is not in the working copy`);
    shell.showItemInFolder(full);
    return null;
  });
  // The status bar's path: open the repository folder or any folder above it.
  handle('app:openAncestor', async (repo, dir) => {
    openRepos.requireOpen(repo);
    const full = path.resolve(String(dir));
    const rel = path.relative(full, repo);
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('That folder does not contain the repository');
    const err = await shell.openPath(full);
    if (err) throw new Error(err);
  });
  // Open the repository folder in the external editor (Preferences > External Tools).
  handle('app:openRepoInEditor', (repo) => tools.openFolderInEditor(openRepos.requireOpen(repo)));
  handle('app:home', () => os.homedir());
  handle('app:copy', (text) => clipboard.writeText(String(text)));
}

module.exports = { register };
