// @ts-check
const { contextBridge, ipcRenderer, webFrame } = require('electron');

/** @typedef {import('./ipc').Invoke} Invoke @typedef {import('./ipc').Send} Send @typedef {import('./ipc').Events} Events */

// Typed against the contract in ipc.d.ts (npm run typecheck).
/** @type {<K extends keyof Invoke>(channel: K, ...args: Invoke[K]) => Promise<import('./ipc').Result>} */
const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
/** @type {<K extends keyof Send>(channel: K, ...args: Send[K]) => void} */
const send = (channel, ...args) => ipcRenderer.send(channel, ...args);
/** @type {<K extends keyof Events>(channel: K, cb: (...args: Events[K]) => void) => () => void} */
function subscribe(channel, cb) {
  const handler = (_e, ...args) => cb(.../** @type {Events[typeof channel]} */ (args));
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const octa = {
  /** @param {keyof import('./git/ops').Ops} op @param {string} repo @param {unknown[]} args */
  git: (op, repo, ...args) => invoke('git', op, repo, ...args),
  cancelGit: () => invoke('git:cancel'),
  onGitNetwork: (cb) => subscribe('git:network', cb),
  activityList: () => invoke('activity:list'),
  onActivity: (cb) => subscribe('activity:changed', cb),
  pickDir: (title) => invoke('repo:pickDir', title),
  openRepo: (dir) => invoke('repo:open', dir),
  takeOpens: () => invoke('app:takeOpens'),
  onOpenRequest: (cb) => subscribe('app:open', cb),
  createRepo: (opts) => invoke('repo:create', opts),
  initTemplates: () => invoke('init:templates'),
  initAccounts: (provider) => invoke('init:accounts', provider),
  initProjects: (provider, owner) => invoke('init:projects', provider, owner),
  cloneRepo: (url, dest, opts) => invoke('repo:clone', url, dest, opts),
  closeRepo: (repo) => invoke('repo:close', repo),
  openTerminal: (repo) => invoke('app:terminal', repo),
  version: () => invoke('app:version'),
  checkUpdates: () => invoke('app:checkUpdates'),
  updateState: () => invoke('app:updateState'),
  downloadUpdate: () => invoke('app:downloadUpdate'),
  installUpdate: () => invoke('app:installUpdate'),
  onUpdateState: (cb) => subscribe('updates:state', cb),
  releaseNote: () => invoke('app:releaseNote'),
  openFile: (repo, file) => invoke('app:openFile', repo, file),
  savePatch: (text, name) => invoke('app:savePatch', text, name),
  pickPatch: () => invoke('app:pickPatch'),
  setZoom: (factor) => webFrame.setZoomFactor(factor),
  recentList: () => invoke('recent:list'),
  recentRemove: (p) => invoke('recent:remove', p),
  homeDir: () => invoke('app:home'),
  copy: (text) => invoke('app:copy', text),
  githubAvatar: (repo, email) => invoke('avatar:github', repo, email),
  hostingList: (repo) => invoke('hosting:list', repo),
  hostingCall: (repo, action, remote, ...args) => invoke('hosting:call', repo, action, remote, ...args),
  hostingTemplates: (repo) => invoke('hosting:templates', repo),
  hostingStatus: (provider) => invoke('hosting:status', provider),
  hostingSetToken: (provider, value) => invoke('hosting:setToken', provider, value),
  hostingConnectStart: (provider) => invoke('hosting:connectStart', provider),
  hostingConnectWait: (provider) => invoke('hosting:connectWait', provider),
  hostingConnectCancel: (provider) => invoke('hosting:connectCancel', provider),
  hostingRepos: (provider) => invoke('hosting:repos', provider),
  favorites: () => invoke('dash:favorites'),
  toggleFavorite: (dir) => invoke('dash:toggleFavorite', dir),
  repoSummary: (dir) => invoke('dash:summary', dir),
  fetchRepo: (dir) => invoke('dash:fetch', dir),
  pullRepo: (dir) => invoke('dash:pull', dir),
  openRepoFolder: (dir) => invoke('dash:openFolder', dir),
  repoTerminal: (dir) => invoke('dash:terminal', dir),
  repoEditor: (dir) => invoke('dash:editor', dir),
  showInFolder: (repo, file) => invoke('app:showInFolder', repo, file),
  openAncestor: (repo, dir) => invoke('app:openAncestor', repo, dir),
  settingsGet: () => invoke('settings:get'),
  gitExecutables: () => invoke('gitexe:get'),
  detectTools: () => invoke('tools:detect'),
  systemFonts: () => invoke('fonts:list'),
  focusWindow: () => send('window:focus'),
  reloadWindow: () => send('window:reload'),
  setIcon: (variant) => send('window:icon', variant),
  setTheme: (theme) => send('window:theme', theme),
  openRepoInEditor: (repo) => invoke('app:openRepoInEditor', repo),
  setGitExecutable: (p) => invoke('gitexe:set', p),
  browseGitExecutable: () => invoke('gitexe:browse'),
  settingsUpdate: (patch) => invoke('settings:update', patch),
  repoSettings: (repo) => invoke('settings:repo', repo),
  setRepoSettings: (repo, value) => invoke('settings:setRepo', repo, value),
  gitConfigGet: () => invoke('gitconfig:get'),
  sshGenerate: () => invoke('ssh:generate'),
  profilesGet: () => invoke('profiles:get'),
  chooseFolder: (title, defaultPath) => invoke('dialog:folder', title, defaultPath),
  profilesSave: (next) => invoke('profiles:save', next),
  sshBrowse: (kind) => invoke('ssh:browse', kind),
  sshPublicKey: () => invoke('ssh:publicKey'),
  sshAddToHost: (provider) => invoke('ssh:addToHost', provider),
  signingGet: () => invoke('signing:get'),
  signingSet: (values) => invoke('signing:set', values),
  signingKeys: (format) => invoke('signing:keys', format),
  signingGenerate: (passphrase) => invoke('signing:generate', passphrase),
  signingPublicKey: () => invoke('signing:publicKey'),
  signingBrowse: (kind) => invoke('signing:browse', kind),
  gitConfigSet: (key, value) => invoke('gitconfig:set', key, value),
  trustFolder: (dir) => invoke('gitconfig:trust', dir),
  aiSetKey: (provider, key) => invoke('ai:setKey', provider, key),
  aiTest: (provider) => invoke('ai:test', provider),
  aiModels: (provider) => invoke('ai:models', provider),
  aiCommitMessage: (repo, amend) => invoke('ai:commitMessage', repo, amend),
  aiStashMessage: (repo) => invoke('ai:stashMessage', repo),
  aiRegroup: (repo, newest, oldest) => invoke('ai:regroup', repo, newest, oldest),
  menuState: (state) => send('menu:state', state),
  onMenu: (cb) => subscribe('menu:command', cb),
  onRepoChanged: (cb) => subscribe('repo:changed', cb),
  onAskpass: (cb) => subscribe('askpass:prompt', cb),
  askpassReply: (id, value, useConnected) => send('askpass:reply', id, value, useConnected),
};

/** @typedef {typeof octa} OctaBridge window.octa in the renderer (src/global.d.ts). */
contextBridge.exposeInMainWorld('octa', octa);
