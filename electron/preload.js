const { contextBridge, ipcRenderer, webFrame } = require('electron');

function subscribe(channel, handler) {
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('octa', {
  git: (op, repo, ...args) => ipcRenderer.invoke('git', op, repo, ...args),
  pickDir: (title) => ipcRenderer.invoke('repo:pickDir', title),
  openRepo: (dir) => ipcRenderer.invoke('repo:open', dir),
  initRepo: (dir) => ipcRenderer.invoke('repo:init', dir),
  cloneRepo: (url, dest, opts) => ipcRenderer.invoke('repo:clone', url, dest, opts),
  closeRepo: (repo) => ipcRenderer.invoke('repo:close', repo),
  openTerminal: (repo) => ipcRenderer.invoke('app:terminal', repo),
  version: () => ipcRenderer.invoke('app:version'),
  openFile: (repo, file) => ipcRenderer.invoke('app:openFile', repo, file),
  savePatch: (text, name) => ipcRenderer.invoke('app:savePatch', text, name),
  setZoom: (factor) => webFrame.setZoomFactor(factor),
  recentList: () => ipcRenderer.invoke('recent:list'),
  recentRemove: (p) => ipcRenderer.invoke('recent:remove', p),
  homeDir: () => ipcRenderer.invoke('app:home'),
  copy: (text) => ipcRenderer.invoke('app:copy', text),
  githubAvatar: (repo, email) => ipcRenderer.invoke('avatar:github', repo, email),
  favorites: () => ipcRenderer.invoke('dash:favorites'),
  toggleFavorite: (dir) => ipcRenderer.invoke('dash:toggleFavorite', dir),
  repoSummary: (dir) => ipcRenderer.invoke('dash:summary', dir),
  fetchRepo: (dir) => ipcRenderer.invoke('dash:fetch', dir),
  pullRepo: (dir) => ipcRenderer.invoke('dash:pull', dir),
  settingsGet: () => ipcRenderer.invoke('settings:get'),
  gitExecutables: () => ipcRenderer.invoke('gitexe:get'),
  setGitExecutable: (p) => ipcRenderer.invoke('gitexe:set', p),
  browseGitExecutable: () => ipcRenderer.invoke('gitexe:browse'),
  settingsUpdate: (patch) => ipcRenderer.invoke('settings:update', patch),
  repoSettings: (repo) => ipcRenderer.invoke('settings:repo', repo),
  setRepoSettings: (repo, value) => ipcRenderer.invoke('settings:setRepo', repo, value),
  gitConfigGet: () => ipcRenderer.invoke('gitconfig:get'),
  gitConfigSet: (key, value) => ipcRenderer.invoke('gitconfig:set', key, value),
  aiSetKey: (provider, key) => ipcRenderer.invoke('ai:setKey', provider, key),
  aiTest: (provider) => ipcRenderer.invoke('ai:test', provider),
  aiModels: (provider) => ipcRenderer.invoke('ai:models', provider),
  aiCommitMessage: (repo, amend) => ipcRenderer.invoke('ai:commitMessage', repo, amend),
  aiStashMessage: (repo) => ipcRenderer.invoke('ai:stashMessage', repo),
  aiRecompose: (repo, newest, oldest) => ipcRenderer.invoke('ai:recompose', repo, newest, oldest),
  onRepoChanged: (cb) => subscribe('repo:changed', () => cb()),
  onAskpass: (cb) => subscribe('askpass:prompt', (_e, id, prompt) => cb(id, prompt)),
  askpassReply: (id, value) => ipcRenderer.send('askpass:reply', id, value),
});
