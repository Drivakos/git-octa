// @ts-check
// Pull requests and issues for the left panel (GitHub, GitLab, Bitbucket
// Cloud and Data Center, Azure DevOps), connecting accounts (their
// credentials under Preferences > Integrations, kept with the other secrets),
// and avatars.
const avatars = require('../avatars');
const hosting = require('../hosting');
const openRepos = require('../open-repos');
const window = require('../window');
const { handle } = require('./channel');

function register() {
  handle('avatar:github', (repo, email) => avatars.lookup(openRepos.has(repo) ? repo : null, email));
  handle('hosting:list', (repo) => hosting.list(openRepos.requireOpen(repo)));
  handle('hosting:call', (repo, action, remote, ...args) =>
    hosting.call(openRepos.requireOpen(repo), action, remote, ...args),
  );
  handle('hosting:templates', (repo) => hosting.templates(openRepos.requireOpen(repo)));
  handle('hosting:status', (provider) => hosting.status(provider));
  handle('hosting:setToken', (provider, value) => hosting.setToken(provider, value));
  handle('hosting:connectStart', (provider) => hosting.connectStart(provider));
  // Come back to the front once the browser sends the sign-in back.
  handle('hosting:connectWait', async (provider) => {
    const next = await hosting.connectWait(provider);
    if (next) window.show();
    return next;
  });
  handle('hosting:connectCancel', (provider) => hosting.connectCancel(provider));
  handle('hosting:repos', (provider) => hosting.repos(provider));
}

module.exports = { register };
