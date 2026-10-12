// Renderer-side wrapper around the preload bridge. Every call resolves with
// the data or throws an Error carrying git's own message.
let repoPath = null;
export const setRepo = (p) => { repoPath = p; };

async function unwrap(promise) {
  const r = await promise;
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

export const git = (op, ...args) => unwrap(window.octa.git(op, repoPath, ...args));
export const pickDir = (title) => unwrap(window.octa.pickDir(title));
export const openRepo = (dir) => unwrap(window.octa.openRepo(dir));
export const initRepo = (dir) => unwrap(window.octa.initRepo(dir));
export const cloneRepo = (url, dest, opts) => unwrap(window.octa.cloneRepo(url, dest, opts));
export const closeRepo = (p) => unwrap(window.octa.closeRepo(p));
export const openTerminal = () => unwrap(window.octa.openTerminal(repoPath));
export const version = () => unwrap(window.octa.version());
export const openFile = (file) => unwrap(window.octa.openFile(repoPath, file));
export const savePatch = (text, name) => unwrap(window.octa.savePatch(text, name));
export const recentList = () => unwrap(window.octa.recentList());
export const recentRemove = (p) => unwrap(window.octa.recentRemove(p));
export const homeDir = () => unwrap(window.octa.homeDir());
export const copy = (text) => unwrap(window.octa.copy(text));
