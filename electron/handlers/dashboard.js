// @ts-check
// The dashboard (a new tab): favorites and repositories opened before. These
// only touch repositories the user has opened before.
const { shell } = require('electron');
const tools = require('../external-tools');
const git = require('../git');
const { existing } = require('../paths');
const recent = require('../recent');
const settings = require('../settings');
const { handle } = require('./channel');

/** `dir`, when it was opened before; throws otherwise. @param {string} dir */
function known(dir) {
  if (!recent.paths().includes(dir) && !settings.get().favorites.includes(dir)) throw new Error('Unknown repository');
  return dir;
}

function register() {
  handle('dash:favorites', () => existing(settings.get().favorites));
  handle('dash:toggleFavorite', (dir) => {
    const favs = settings.get().favorites;
    const next = favs.includes(dir) ? favs.filter((/** @type {string} */ p) => p !== dir) : [...favs, known(dir)];
    settings.update({ favorites: next });
    return next;
  });
  handle('dash:summary', (dir) => git.repoSummary(known(dir)));
  // A repository's row menu: open it elsewhere without opening it here.
  handle('dash:openFolder', async (dir) => {
    const err = await shell.openPath(known(dir));
    if (err) throw new Error(err);
  });
  handle('dash:terminal', (dir) => tools.openTerminal(known(dir)));
  handle('dash:editor', (dir) => tools.openFolderInEditor(known(dir)));
  handle('dash:fetch', (dir) => git.fetchQuiet(known(dir)));
  handle('dash:pull', (dir) => git.pullQuiet(known(dir)));
}

module.exports = { register };
