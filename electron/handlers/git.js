// @ts-check
// Git in an open repository, cancelling network commands, and the answers
// to git's credential prompts.
const askpass = require('../askpass-server');
const git = require('../git');
const openRepos = require('../open-repos');
const reporting = require('../reporting');
const settings = require('../settings');
const window = require('../window');
const { handle, listen } = require('./channel');

function register() {
  handle('git', async (op, repo, ...args) => {
    if (!Object.hasOwn(git.ops, op)) throw new Error(`Unknown operation: ${op}`);
    openRepos.requireOpen(repo);
    git.setEncoding(repo, settings.get().repos[repo]?.encoding);
    await git.identityFor(repo, op);
    const result = await /** @type {any} */ (git.ops)[op](repo, ...args);
    await git.keepSubmodulesUpdated(repo, op);
    // Fetch lists the remotes it couldn't fetch instead of failing; one that
    // failed on the network may be reported. Auto-fetch (quiet) never is.
    const failure = op === 'fetch' && !args[0] && result?.failed?.find((/** @type {any} */ f) => f.network);
    if (failure) {
      const report = reporting.fromRequest(op, Object.assign(new Error(failure.error), { network: true }));
      if (report) return { ...result, report };
    }
    return result;
  });
  // A push, pull, fetch or clone the user started can wait on a hung ssh or
  // credential helper; the status bar offers Cancel while one runs.
  git.onNetworkChange((count) => window.emit('git:network', count));
  handle('git:cancel', () => git.cancel());
  listen('askpass:reply', (_e, id, value, useConnected) => askpass.reply(id, value, useConnected === true));
}

module.exports = { register };
