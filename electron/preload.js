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
  onRepoChanged: (cb) => subscribe('repo:changed', () => cb()),
  onAskpass: (cb) => subscribe('askpass:prompt', (_e, id, prompt) => cb(id, prompt)),
  askpassReply: (id, value) => ipcRenderer.send('askpass:reply', id, value),
});
