// @ts-check
// Renderer-side wrapper around the preload bridge. Every call resolves with
// the data or throws an Error carrying git's own message.
import * as self from './api.js';

/**
 * @typedef {import('../electron/ipc').HostingProvider} HostingProvider
 * @typedef {import('../electron/ipc').HostingCredentials} HostingCredentials
 * @typedef {import('../electron/ipc').CreateOptions} CreateOptions
 * @typedef {import('../electron/ipc').ReportExtra} ReportExtra
 * @typedef {import('../electron/ipc').Invoke['repo:clone'][2]} CloneOptions
 */

/** @type {string | null} */
let repoPath = null;
export const setRepo = (/** @type {string | null} */ p) => {
  repoPath = p;
};

// An error the user may report carries `report` (electron/reporting.js), and
// `ipc`: it came from the main process, so it isn't a bug in the page.
/** @param {Promise<import('../electron/ipc').Result>} promise */
async function unwrap(promise) {
  const r = await promise;
  if (!r.ok) throw Object.assign(new Error(r.error), { ipc: true }, r.report ? { report: r.report } : {});
  return r.data;
}

// The calls that act on one repository, `current()`. With none, they send ''
// and the main process answers as for any repository that isn't open.
/** @param {() => string | null} current */
const repoCalls = (current) => {
  const repo = () => current() ?? '';
  return {
    /** @param {keyof import('../electron/git/ops').Ops} op @param {unknown[]} args */
    git: (op, ...args) => unwrap(window.octa.git(op, repo(), ...args)),
    openTerminal: () => unwrap(window.octa.openTerminal(repo())),
    openFile: (/** @type {string} */ file) => unwrap(window.octa.openFile(repo(), file)),
    openRepoInEditor: () => unwrap(window.octa.openRepoInEditor(repo())),
    hostingList: (p = repo()) => unwrap(window.octa.hostingList(p)),
    // A panel action on a hosted remote (by its name).
    hosting: (/** @type {string} */ remote, /** @type {string} */ action, /** @type {unknown[]} */ ...args) =>
      unwrap(window.octa.hostingCall(repo(), action, remote, ...args)),
    prTemplates: () => unwrap(window.octa.hostingTemplates(repo())),
    repoSettings: (p = repo()) => unwrap(window.octa.repoSettings(p)),
    setRepoSettings: (/** @type {object} */ value, p = repo()) => unwrap(window.octa.setRepoSettings(p, value)),
    aiCommitMessage: (/** @type {boolean | string | undefined} */ amend) =>
      unwrap(window.octa.aiCommitMessage(repo(), amend)),
    aiStashMessage: () => unwrap(window.octa.aiStashMessage(repo())),
    aiRegroup: (/** @type {string} */ newest, /** @type {string | undefined} */ oldest) =>
      unwrap(window.octa.aiRegroup(repo(), newest, oldest)),
    showInFolder: (/** @type {string} */ file) => unwrap(window.octa.showInFolder(repo(), file)),
    openAncestor: (/** @type {string} */ dir) => unwrap(window.octa.openAncestor(repo(), dir)),
  };
};

// Exported, they act on the current tab's repository (setRepo).
export const {
  git,
  openTerminal,
  openFile,
  openRepoInEditor,
  hostingList,
  hosting,
  prTemplates,
  repoSettings,
  setRepoSettings,
  aiCommitMessage,
  aiStashMessage,
  aiRegroup,
  showInFolder,
  openAncestor,
} = repoCalls(() => repoPath);

// This whole module with the calls above kept to `repo`, whichever tab is
// current later. Actions use it, so a commit-and-push or a stash, checkout and
// pop finishes in the repository it started in when the user switches tabs
// halfway. (The module imports itself for the namespace.)
/** @param {string | null} repo */
export const at = (repo) => ({ ...self, ...repoCalls(() => repo) });

/** In another open repository than the current one. @param {string} repo @param {keyof import('../electron/git/ops').Ops} op @param {unknown[]} args */
export const gitIn = (repo, op, ...args) => unwrap(window.octa.git(op, repo, ...args));
export const cancelGit = () => unwrap(window.octa.cancelGit());
export const activityList = () => unwrap(window.octa.activityList());
export const agentLog = () => unwrap(window.octa.agentLog());
export const pickDir = (/** @type {string} */ title) => unwrap(window.octa.pickDir(title));
export const openRepo = (/** @type {string} */ dir) => unwrap(window.octa.openRepo(dir));
export const takeOpens = () => unwrap(window.octa.takeOpens());
export const createRepo = (/** @type {CreateOptions | undefined} */ opts) => unwrap(window.octa.createRepo(opts));
export const initTemplates = () => unwrap(window.octa.initTemplates());
export const initAccounts = (/** @type {HostingProvider | undefined} */ provider) =>
  unwrap(window.octa.initAccounts(provider));
export const initProjects = (/** @type {HostingProvider} */ provider, /** @type {string} */ owner) =>
  unwrap(window.octa.initProjects(provider, owner));
export const cloneRepo = (/** @type {string} */ url, /** @type {string} */ dest, /** @type {CloneOptions} */ opts) =>
  unwrap(window.octa.cloneRepo(url, dest, opts));
export const closeRepo = (/** @type {string} */ p) => unwrap(window.octa.closeRepo(p));
export const version = () => unwrap(window.octa.version());
export const checkUpdates = () => unwrap(window.octa.checkUpdates());
export const updateState = () => unwrap(window.octa.updateState());
export const downloadUpdate = () => unwrap(window.octa.downloadUpdate());
export const installUpdate = () => unwrap(window.octa.installUpdate());
export const releaseNote = () => unwrap(window.octa.releaseNote());
export const savePatch = (/** @type {string} */ text, /** @type {string} */ name) =>
  unwrap(window.octa.savePatch(text, name));
export const pickPatch = () => unwrap(window.octa.pickPatch());
export const recentList = () => unwrap(window.octa.recentList());
export const recentRemove = (/** @type {string} */ p) => unwrap(window.octa.recentRemove(p));
export const homeDir = () => unwrap(window.octa.homeDir());
export const copy = (/** @type {string} */ text) => unwrap(window.octa.copy(text));
export const agentsStatus = () => unwrap(window.octa.agentsStatus());
export const addAgent = (/** @type {string} */ id) => unwrap(window.octa.addAgent(id));
export const agentTasks = () => unwrap(window.octa.agentTasks());
export const startAgentTask = (
  /** @type {string} */ dir,
  /** @type {string} */ agent,
  /** @type {string} */ task,
  /** @type {string | null | undefined} */ branch,
) => unwrap(window.octa.startAgentTask(dir, agent, task, branch));
export const forgetAgentTask = (/** @type {string} */ dir) => unwrap(window.octa.forgetAgentTask(dir));
export const agentRepos = () => unwrap(window.octa.agentRepos());
export const githubAvatar = (/** @type {string} */ repo, /** @type {string} */ email) =>
  unwrap(window.octa.githubAvatar(repo, email));
// Preferences > Integrations, by provider id (see HostingProvider in electron/ipc.d.ts).
export const hostingStatus = (/** @type {HostingProvider} */ provider) => unwrap(window.octa.hostingStatus(provider));
export const hostingSetToken = (/** @type {HostingProvider} */ provider, /** @type {HostingCredentials} */ value) =>
  unwrap(window.octa.hostingSetToken(provider, value));
export const hostingConnectStart = (/** @type {HostingProvider} */ provider) =>
  unwrap(window.octa.hostingConnectStart(provider));
export const hostingConnectWait = (/** @type {HostingProvider} */ provider) =>
  unwrap(window.octa.hostingConnectWait(provider));
export const hostingConnectCancel = (/** @type {HostingProvider} */ provider) =>
  unwrap(window.octa.hostingConnectCancel(provider));
// The Clone dialog's list of the connected account's repositories.
export const hostingRepos = (/** @type {HostingProvider} */ provider) => unwrap(window.octa.hostingRepos(provider));
export const settingsGet = () => unwrap(window.octa.settingsGet());
// Error reports: an error's report ID, or null for one the user writes.
export const reportPreview = (/** @type {string | null} */ id) => unwrap(window.octa.reportPreview(id));
export const reportEvent = (
  /** @type {string} */ id,
  /** @type {string[] | undefined} */ keys,
  /** @type {ReportExtra | undefined} */ extra,
) => unwrap(window.octa.reportEvent(id, keys, extra));
export const reportSend = (
  /** @type {string} */ id,
  /** @type {string[] | undefined} */ keys,
  /** @type {ReportExtra | undefined} */ extra,
) => unwrap(window.octa.reportSend(id, keys, extra));
export const reportPending = () => unwrap(window.octa.reportPending());
export const reportOpenLogs = () => unwrap(window.octa.reportOpenLogs());
export const gitExecutables = () => unwrap(window.octa.gitExecutables());
export const detectTools = () => unwrap(window.octa.detectTools());
export const systemFonts = () => unwrap(window.octa.systemFonts());
export const setGitExecutable = (/** @type {string} */ p) => unwrap(window.octa.setGitExecutable(p));
export const browseGitExecutable = () => unwrap(window.octa.browseGitExecutable());
export const settingsUpdate = (/** @type {object} */ patch) => unwrap(window.octa.settingsUpdate(patch));
export const gitConfigGet = () => unwrap(window.octa.gitConfigGet());
export const chooseFolder = (/** @type {string} */ title, /** @type {string | undefined} */ defaultPath) =>
  unwrap(window.octa.chooseFolder(title, defaultPath));
export const profilesGet = () => unwrap(window.octa.profilesGet());
export const profilesSave = (/** @type {object} */ next) => unwrap(window.octa.profilesSave(next));
export const sshGenerate = () => unwrap(window.octa.sshGenerate());
export const sshBrowse = (/** @type {string} */ kind) => unwrap(window.octa.sshBrowse(kind));
export const sshPublicKey = () => unwrap(window.octa.sshPublicKey());
export const sshAddToHost = (/** @type {HostingProvider} */ provider) => unwrap(window.octa.sshAddToHost(provider));
export const signingGet = () => unwrap(window.octa.signingGet());
export const signingSet = (/** @type {object} */ values) => unwrap(window.octa.signingSet(values));
export const signingKeys = (/** @type {string} */ format) => unwrap(window.octa.signingKeys(format));
export const signingGenerate = (/** @type {string | undefined} */ passphrase) =>
  unwrap(window.octa.signingGenerate(passphrase));
export const signingPublicKey = () => unwrap(window.octa.signingPublicKey());
export const signingBrowse = (/** @type {string} */ kind) => unwrap(window.octa.signingBrowse(kind));
export const gitConfigSet = (/** @type {string} */ key, /** @type {string} */ value) =>
  unwrap(window.octa.gitConfigSet(key, value));
export const trustFolder = (/** @type {string} */ dir) => unwrap(window.octa.trustFolder(dir));
export const aiSetKey = (/** @type {string} */ provider, /** @type {string} */ key) =>
  unwrap(window.octa.aiSetKey(provider, key));
export const aiTest = (/** @type {string} */ provider) => unwrap(window.octa.aiTest(provider));
export const aiModels = (/** @type {string} */ provider) => unwrap(window.octa.aiModels(provider));
export const favorites = () => unwrap(window.octa.favorites());
export const toggleFavorite = (/** @type {string} */ dir) => unwrap(window.octa.toggleFavorite(dir));
export const repoSummary = (/** @type {string} */ dir) => unwrap(window.octa.repoSummary(dir));
export const fetchRepo = (/** @type {string} */ dir) => unwrap(window.octa.fetchRepo(dir));
export const pullRepo = (/** @type {string} */ dir) => unwrap(window.octa.pullRepo(dir));
export const openRepoFolder = (/** @type {string} */ dir) => unwrap(window.octa.openRepoFolder(dir));
export const repoTerminal = (/** @type {string} */ dir) => unwrap(window.octa.repoTerminal(dir));
export const repoEditor = (/** @type {string} */ dir) => unwrap(window.octa.repoEditor(dir));
