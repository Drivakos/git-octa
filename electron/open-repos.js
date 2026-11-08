// @ts-check
// The repositories open in tabs. The page may only run git, open files or
// call hosting services in one of these. The last one opened has its .git
// folder watched, so the page hears when something outside changes it.
const path = require('node:path');
const git = require('./git');
const recent = require('./recent');
const window = require('./window');
const { watchGitDir } = require('./watch');

/** @type {Set<string>} */
const open = new Set();
let unwatch = () => {};

function closeWatcher() {
  unwatch();
  unwatch = () => {};
}

/** Opens the repository `dir` is in: its top folder becomes an open one. @param {string} dir */
async function add(dir) {
  const top = await git.toplevel(dir);
  open.add(top);
  await recent.add(top);
  closeWatcher();
  unwatch = watchGitDir(await git.gitDir(top), (scope) => window.emit('repo:changed', scope));
  window.setTitle(`${path.basename(top)} — Git Octa`);
  return { path: top, name: path.basename(top) };
}

/** @param {string} repo */
function remove(repo) {
  open.delete(repo);
  if (!open.size) {
    closeWatcher();
    window.setTitle('Git Octa');
  }
}

/** @param {string} repo */
const has = (repo) => open.has(repo);

/** `repo`, when it is open; throws otherwise. @param {string} repo */
function requireOpen(repo) {
  if (!open.has(repo)) throw new Error('That repository is not open');
  return repo;
}

const list = () => [...open];

module.exports = { add, remove, has, requireOpen, list };
