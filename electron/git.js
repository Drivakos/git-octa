// Thin wrapper around the `git` binary (the bundled one or the system's).
// Every operation the UI can trigger lives in `ops`; nothing else is
// reachable from the renderer. The operations are split by domain under
// electron/git/; this file puts them together and is what the main process loads.
const ops = require('./git/ops');
const {
  cancel,
  cancelAll,
  onNetworkChange,
  setEnv,
  setAskpass,
  setSsh,
  setIdentity,
  requireIdentity,
  setConnectedOrigins,
  setGitPath,
} = require('./git/run');
const {
  bundledGit,
  BUNDLED,
  gitVersion,
  findGits,
  linkSystemConfig,
  sshVersion,
  versionAtLeast,
  GIT_MINIMUM,
} = require('./git/run');
const { setEncoding } = require('./git/encoding');
const { setOptions, keepSubmodulesUpdated, identityFor } = require('./git/shared');
const repo = require('./git/repo');

for (const domain of [
  'history',
  'working',
  'commits',
  'branches',
  'conflicts',
  'remotes',
  'stash',
  'submodules',
  'worktrees',
  'lfs',
  'gitflow',
  'sparse',
  'signing',
  'recovery',
  'bisect',
]) {
  for (const [op, fn] of Object.entries(require(`./git/${domain}`))) {
    if (Object.hasOwn(ops, op)) throw new Error(`git operation ${op} is defined twice`);
    ops[op] = fn;
  }
}

module.exports = {
  ops,
  cancel,
  cancelAll,
  onNetworkChange,
  setEnv,
  setAskpass,
  setEncoding,
  setSsh,
  setIdentity,
  setConnectedOrigins,
  setOptions,
  availableTools: repo.availableTools,
  keepSubmodulesUpdated,
  identityFor,
  requireIdentity,
  credentialHelpers: repo.credentialHelpers,
  setGitPath,
  bundledGit,
  BUNDLED,
  gitVersion,
  findGits,
  linkSystemConfig,
  sshVersion,
  versionAtLeast,
  GIT_MINIMUM,
  toplevel: repo.toplevel,
  gitDir: repo.gitDir,
  gitDirs: repo.gitDirs,
  init: repo.init,
  createRepo: repo.createRepo,
  fillLicense: repo.fillLicense,
  clone: repo.clone,
  splitFlags: repo.splitFlags,
  globalConfig: repo.globalConfig,
  setGlobalConfig: repo.setGlobalConfig,
  trustFolder: repo.trustFolder,
  repoSummary: repo.repoSummary,
  fetchQuiet: repo.fetchQuiet,
  pullQuiet: repo.pullQuiet,
};
