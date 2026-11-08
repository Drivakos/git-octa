// @ts-check
// AI (bring your own key): keys, models, and commit and stash messages and
// commit regrouping for an open repository.
const ai = require('../ai');
const git = require('../git');
const openRepos = require('../open-repos');
const settings = require('../settings');
const { handle } = require('./channel');

function register() {
  handle('ai:setKey', (provider, key) => {
    if (!Object.hasOwn(ai.PROVIDERS, provider)) throw new Error(`Unknown AI provider: ${provider}`);
    settings.setKey(provider, key);
    return settings.keyStatus();
  });
  handle('ai:test', (provider) => ai.test(provider));
  handle('ai:models', (provider) => ai.listModels(provider));
  handle('ai:commitMessage', async (repo, amend) => {
    openRepos.requireOpen(repo);
    return ai.commitMessage(await git.ops.aiCommitContext(repo, typeof amend === 'string' ? amend : !!amend));
  });
  // Regroup commits with AI: the plan (the commits' changes as units) and
  // the AI's grouping of them; nothing changes until regroupApply.
  handle('ai:regroup', async (repo, newest, oldest) => {
    openRepos.requireOpen(repo);
    const plan = await git.ops.regroupPlan(repo, newest, oldest);
    const ctx = await git.ops.aiCommitContext(repo, newest);
    const proposal = await ai.regroup({
      ...plan,
      branch: ctx.branch,
      repoMessages: ctx.repoMessages,
      authorMessages: ctx.authorMessages,
    });
    return { plan, ...proposal };
  });
  handle('ai:stashMessage', async (repo) => {
    openRepos.requireOpen(repo);
    return ai.stashMessage(await git.ops.aiStashContext(repo));
  });
}

module.exports = { register };
