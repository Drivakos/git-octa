// @ts-check
const { contextBridge, ipcRenderer, webFrame } = require('electron');

/**
 * @typedef {import('./ipc').Invoke} Invoke @typedef {import('./ipc').Send} Send @typedef {import('./ipc').Events} Events
 * @typedef {import('./ipc').HostingProvider} HostingProvider @typedef {import('./ipc').ReportExtra} ReportExtra
 * @typedef {import('./ipc').CreateOptions} CreateOptions @typedef {import('./ipc').HostingCredentials} HostingCredentials
 * @typedef {Invoke['repo:clone'][2]} CloneOptions
 */

// Typed against the contract in ipc.d.ts (npm run typecheck).
/** @type {<K extends keyof Invoke>(channel: K, ...args: Invoke[K]) => Promise<import('./ipc').Result>} */
const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
/** @type {<K extends keyof Send>(channel: K, ...args: Send[K]) => void} */
const send = (channel, ...args) => ipcRenderer.send(channel, ...args);
/** @type {<K extends keyof Events>(channel: K, cb: (...args: Events[K]) => void) => () => void} */
function subscribe(channel, cb) {
  /** @param {Electron.IpcRendererEvent} _e @param {unknown[]} args */
  const handler = (_e, ...args) => cb(.../** @type {Events[typeof channel]} */ (args));
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}
/** The bridge's on…(cb) for an event: cb gets the event's arguments, and the call returns its unsubscribe.
 * @type {<K extends keyof Events>(channel: K) => (cb: (...args: Events[K]) => void) => () => void} */
const on = (channel) => (cb) => subscribe(channel, cb);

const octa = {
  /** @param {keyof import('./git/ops').Ops} op @param {string} repo @param {unknown[]} args */
  git: (op, repo, ...args) => invoke('git', op, repo, ...args),
  cancelGit: () => invoke('git:cancel'),
  onGitNetwork: on('git:network'),
  activityList: () => invoke('activity:list'),
  onActivity: on('activity:changed'),
  agentLog: () => invoke('agents:log'),
  onAgentLog: on('agents:logChanged'),
  pickDir: (/** @type {string} */ title) => invoke('repo:pickDir', title),
  openRepo: (/** @type {string} */ dir) => invoke('repo:open', dir),
  takeOpens: () => invoke('app:takeOpens'),
  onOpenRequest: on('app:open'),
  createRepo: (/** @type {CreateOptions | undefined} */ opts) => invoke('repo:create', opts),
  initTemplates: () => invoke('init:templates'),
  initAccounts: (/** @type {HostingProvider | undefined} */ provider) => invoke('init:accounts', provider),
  initProjects: (/** @type {HostingProvider} */ provider, /** @type {string} */ owner) =>
    invoke('init:projects', provider, owner),
  cloneRepo: (/** @type {string} */ url, /** @type {string} */ dest, /** @type {CloneOptions} */ opts) =>
    invoke('repo:clone', url, dest, opts),
  closeRepo: (/** @type {string} */ repo) => invoke('repo:close', repo),
  openTerminal: (/** @type {string} */ repo) => invoke('app:terminal', repo),
  version: () => invoke('app:version'),
  checkUpdates: () => invoke('app:checkUpdates'),
  updateState: () => invoke('app:updateState'),
  downloadUpdate: () => invoke('app:downloadUpdate'),
  installUpdate: () => invoke('app:installUpdate'),
  onUpdateState: on('updates:state'),
  releaseNote: () => invoke('app:releaseNote'),
  openFile: (/** @type {string} */ repo, /** @type {string} */ file) => invoke('app:openFile', repo, file),
  savePatch: (/** @type {string} */ text, /** @type {string} */ name) => invoke('app:savePatch', text, name),
  pickPatch: () => invoke('app:pickPatch'),
  setZoom: (/** @type {number} */ factor) => webFrame.setZoomFactor(factor),
  // Background transparency: whether this window was created see-through,
  // and whether this OS can have it at all (window.js).
  transparentWindow: process.argv.includes('--octa-transparent'),
  // The window has no title bar and macOS draws its buttons over the tab bar.
  trafficLights: process.argv.includes('--octa-traffic-lights'),
  canBeTransparent: process.platform !== 'win32',
  relaunch: () => invoke('app:relaunch'),
  recentList: () => invoke('recent:list'),
  recentRemove: (/** @type {string} */ p) => invoke('recent:remove', p),
  homeDir: () => invoke('app:home'),
  copy: (/** @type {string} */ text) => invoke('app:copy', text),
  agentsStatus: () => invoke('agents:status'),
  addAgent: (/** @type {string} */ id) => invoke('agents:add', id),
  agentRepos: () => invoke('agents:repos'),
  agentTasks: () => invoke('agents:tasks'),
  startAgentTask: (
    /** @type {string} */ dir,
    /** @type {string} */ agent,
    /** @type {string} */ task,
    /** @type {string | null | undefined} */ branch,
  ) => invoke('agents:startTask', dir, agent, task, branch),
  forgetAgentTask: (/** @type {string} */ dir) => invoke('agents:forgetTask', dir),
  githubAvatar: (/** @type {string} */ repo, /** @type {string} */ email) => invoke('avatar:github', repo, email),
  hostingList: (/** @type {string} */ repo) => invoke('hosting:list', repo),
  hostingCall: (
    /** @type {string} */ repo,
    /** @type {string} */ action,
    /** @type {string} */ remote,
    /** @type {unknown[]} */ ...args
  ) => invoke('hosting:call', repo, action, remote, ...args),
  hostingTemplates: (/** @type {string} */ repo) => invoke('hosting:templates', repo),
  hostingStatus: (/** @type {HostingProvider} */ provider) => invoke('hosting:status', provider),
  hostingSetToken: (/** @type {HostingProvider} */ provider, /** @type {HostingCredentials} */ value) =>
    invoke('hosting:setToken', provider, value),
  hostingConnectStart: (/** @type {HostingProvider} */ provider) => invoke('hosting:connectStart', provider),
  hostingConnectWait: (/** @type {HostingProvider} */ provider) => invoke('hosting:connectWait', provider),
  hostingConnectCancel: (/** @type {HostingProvider} */ provider) => invoke('hosting:connectCancel', provider),
  hostingRepos: (/** @type {HostingProvider} */ provider) => invoke('hosting:repos', provider),
  favorites: () => invoke('dash:favorites'),
  toggleFavorite: (/** @type {string} */ dir) => invoke('dash:toggleFavorite', dir),
  repoSummary: (/** @type {string} */ dir) => invoke('dash:summary', dir),
  fetchRepo: (/** @type {string} */ dir) => invoke('dash:fetch', dir),
  pullRepo: (/** @type {string} */ dir) => invoke('dash:pull', dir),
  openRepoFolder: (/** @type {string} */ dir) => invoke('dash:openFolder', dir),
  repoTerminal: (/** @type {string} */ dir) => invoke('dash:terminal', dir),
  repoEditor: (/** @type {string} */ dir) => invoke('dash:editor', dir),
  showInFolder: (/** @type {string} */ repo, /** @type {string} */ file) => invoke('app:showInFolder', repo, file),
  openAncestor: (/** @type {string} */ repo, /** @type {string} */ dir) => invoke('app:openAncestor', repo, dir),
  settingsGet: () => invoke('settings:get'),
  gitExecutables: () => invoke('gitexe:get'),
  detectTools: () => invoke('tools:detect'),
  systemFonts: () => invoke('fonts:list'),
  focusWindow: () => send('window:focus'),
  reloadWindow: () => send('window:reload'),
  setIcon: (/** @type {string} */ variant) => send('window:icon', variant),
  setTheme: (/** @type {'dark' | 'light' | 'system'} */ theme) => send('window:theme', theme),
  openRepoInEditor: (/** @type {string} */ repo) => invoke('app:openRepoInEditor', repo),
  setGitExecutable: (/** @type {string} */ p) => invoke('gitexe:set', p),
  browseGitExecutable: () => invoke('gitexe:browse'),
  settingsUpdate: (/** @type {object} */ patch) => invoke('settings:update', patch),
  uiPrefs: () => invoke('ui:get'),
  setUiPrefs: (/** @type {Record<string, unknown>} */ patch) => invoke('ui:set', patch),
  repoSettings: (/** @type {string} */ repo) => invoke('settings:repo', repo),
  setRepoSettings: (/** @type {string} */ repo, /** @type {object} */ value) => invoke('settings:setRepo', repo, value),
  gitConfigGet: () => invoke('gitconfig:get'),
  sshGenerate: () => invoke('ssh:generate'),
  profilesGet: () => invoke('profiles:get'),
  chooseFolder: (/** @type {string} */ title, /** @type {string | undefined} */ defaultPath) =>
    invoke('dialog:folder', title, defaultPath),
  profilesSave: (/** @type {object} */ next) => invoke('profiles:save', next),
  sshBrowse: (/** @type {string} */ kind) => invoke('ssh:browse', kind),
  sshPublicKey: () => invoke('ssh:publicKey'),
  sshAddToHost: (/** @type {HostingProvider} */ provider) => invoke('ssh:addToHost', provider),
  signingGet: () => invoke('signing:get'),
  signingSet: (/** @type {object} */ values) => invoke('signing:set', values),
  signingKeys: (/** @type {string} */ format) => invoke('signing:keys', format),
  signingGenerate: (/** @type {string | undefined} */ passphrase) => invoke('signing:generate', passphrase),
  signingPublicKey: () => invoke('signing:publicKey'),
  signingBrowse: (/** @type {string} */ kind) => invoke('signing:browse', kind),
  gitConfigSet: (/** @type {string} */ key, /** @type {string} */ value) => invoke('gitconfig:set', key, value),
  trustFolder: (/** @type {string} */ dir) => invoke('gitconfig:trust', dir),
  aiSetKey: (/** @type {string} */ provider, /** @type {string} */ key) => invoke('ai:setKey', provider, key),
  aiTest: (/** @type {string} */ provider) => invoke('ai:test', provider),
  aiModels: (/** @type {string} */ provider) => invoke('ai:models', provider),
  aiCommitMessage: (/** @type {string} */ repo, /** @type {boolean | string | undefined} */ amend) =>
    invoke('ai:commitMessage', repo, amend),
  aiStashMessage: (/** @type {string} */ repo) => invoke('ai:stashMessage', repo),
  aiRegroup: (/** @type {string} */ repo, /** @type {string} */ newest, /** @type {string | undefined} */ oldest) =>
    invoke('ai:regroup', repo, newest, oldest),
  menuState: (/** @type {object} */ state) => send('menu:state', state),
  onMenu: on('menu:command'),
  onRepoChanged: on('repo:changed'),
  onAskpass: on('askpass:prompt'),
  askpassReply: (
    /** @type {number} */ id,
    /** @type {string | null} */ value,
    /** @type {boolean | undefined} */ useConnected,
  ) => send('askpass:reply', id, value, useConnected),
  reportPreview: (/** @type {string | null} */ id) => invoke('report:preview', id),
  reportEvent: (
    /** @type {string} */ id,
    /** @type {string[] | undefined} */ keys,
    /** @type {ReportExtra | undefined} */ extra,
  ) => invoke('report:event', id, keys, extra),
  reportSend: (
    /** @type {string} */ id,
    /** @type {string[] | undefined} */ keys,
    /** @type {ReportExtra | undefined} */ extra,
  ) => invoke('report:send', id, keys, extra),
  reportPending: () => invoke('report:pending'),
  onReportPending: on('report:pending'),
  reportOpenLogs: () => invoke('report:openLogs'),
  reportCapture: (/** @type {{ message: string; stack?: string }} */ error) => send('report:capture', error),
};

/** @typedef {typeof octa} OctaBridge window.octa in the renderer (src/global.d.ts). */
contextBridge.exposeInMainWorld('octa', octa);
