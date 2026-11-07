// @ts-check
// Tools that talk to remotes without overwriting anything there (agentsRemote).
const git = require('../../git');
const { remoteTool } = require('../tool');

/** @type {import('../tool').Tool[]} */
module.exports = [
  remoteTool(
    'fetch',
    'Fetch',
    'Downloads new commits, branches and tags from every remote. Returns the remotes fetched and those that failed, with why.',
    {},
    [],
    (repo) => git.ops.fetch(repo, true),
  ),
  remoteTool(
    'pull',
    'Pull',
    'Fetches the upstream of the current branch and brings its commits in, carrying local changes over. mode: ff (default) fast-forwards when it can and merges otherwise, ff-only stops instead of merging, rebase replays the local commits on top. A conflict stops it, as in rebase. Returns the status after.',
    { mode: { type: 'string', enum: ['ff', 'ff-only', 'rebase'], description: 'ff, ff-only or rebase. Default ff.' } },
    [],
    async (repo, a) => {
      await git.ops.pull(repo, a.mode ?? 'ff', true);
      return git.ops.status(repo);
    },
  ),
  remoteTool(
    'push',
    'Push',
    'Pushes the current branch to its upstream, or to origin when it has none (which then becomes its upstream). Never forced: git refuses when the remote branch has commits this one lacks, so pull first. Returns the status after.',
    {},
    [],
    async (repo) => {
      await git.ops.push(repo, undefined, true);
      return git.ops.status(repo);
    },
  ),
];
