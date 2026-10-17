// Remotes: fetch, pull, push, remote branches and tags, adding and editing
// remotes.
const ops = require('./ops');
const { git } = require('./run');
const { autostashHint, pruneArg, quietRun } = require('./shared');
const { name } = require('./validate');

module.exports = {
  async remotes(repo) {
    const out = await git(repo, ['remote', '-v']);
    const map = new Map();
    for (const line of out.split('\n')) {
      const m = /^(\S+)\t(\S+) \((fetch|push)\)$/.exec(line);
      if (!m) continue;
      if (!map.has(m[1])) map.set(m[1], { name: m[1], url: m[2] });
      // The push URL: set only when it differs from the fetch URL.
      if (m[3] === 'push' && m[2] !== map.get(m[1]).url) map.get(m[1]).pushUrl = m[2];
    }
    return [...map.values()];
  },

  // Turn a shallow clone into a full one.
  unshallow(repo) {
    return git(repo, ['fetch', '--unshallow']);
  },

  deleteRemoteBranch(repo, remote, branch) {
    return git(repo, ['push', name(remote), '--delete', name(branch)]);
  },

  // Fetch each remote in turn, like `git fetch --all` (which skips remotes
  // with remote.<name>.skipFetchAll), but noting which ones failed: the
  // Remote section shows a warning when an auto-fetch of a remote fails. `quiet`
  // (auto-fetch) never asks for credentials; it just fails.
  // Resolves { fetched: [name], failed: [{ remote, error }] }.
  async fetch(repo, quiet) {
    const remotes = (await git(repo, ['remote'])).split('\n').filter(Boolean);
    const skip = (
      await git(repo, ['config', '--bool', '--get-regexp', '^remote\\..*\\.skipfetchall$'], { okCodes: [0, 1] })
    )
      .split('\n')
      .filter((l) => l.endsWith(' true'))
      .map((l) => l.slice('remote.'.length, -'.skipfetchall true'.length));
    const fetched = [];
    const failed = [];
    for (const r of remotes.filter((r) => !skip.includes(r))) {
      try {
        await git(repo, ['fetch', ...pruneArg(), r], quiet ? quietRun() : undefined);
        fetched.push(r);
      } catch (e) {
        if (e.cancelled) throw e;
        failed.push({ remote: r, error: e.message });
      }
    }
    return { fetched, failed };
  },

  // mode: 'ff' (fast-forward if possible, else merge), 'ff-only', 'rebase'
  async pull(repo, mode = 'ff') {
    const how = { 'ff-only': '--ff-only', rebase: '--rebase' }[mode] ?? '--no-rebase';
    return git(repo, ['pull', how, '--autostash']).catch(autostashHint);
  },

  fetchRemote(repo, remote) {
    return git(repo, ['fetch', ...pruneArg(), name(remote)]);
  },

  // Push a local branch to a chosen remote (to `dest`, the same name by
  // default); the first push sets its upstream.
  async pushTo(repo, remote, branch, dest = branch) {
    const upstream = (await git(repo, ['for-each-ref', '--format=%(upstream)', `refs/heads/${name(branch)}`])).trim();
    return git(repo, [
      'push',
      ...(upstream ? [] : ['-u']),
      name(remote),
      `refs/heads/${branch}:refs/heads/${name(dest)}`,
    ]);
  },

  async push(repo, force) {
    const st = await ops.status(repo);
    if (!st.branch) throw new Error('You are in detached HEAD state. Check out a branch before pushing.');
    const flags = force ? ['--force-with-lease'] : [];
    if (st.upstream) return git(repo, ['push', ...flags]);
    const remotes = (await ops.remotes(repo)).map((r) => r.name);
    const remote = remotes.includes('origin') ? 'origin' : remotes[0];
    if (!remote) throw new Error('This repository has no remotes. Add one from the sidebar first.');
    return git(repo, ['push', ...flags, '-u', remote, name(st.branch)]);
  },

  deleteRemoteTag(repo, remote, tag) {
    return git(repo, ['push', name(remote), '--delete', `refs/tags/${name(tag)}`]);
  },

  pushTag(repo, remote, tag) {
    return git(repo, ['push', name(remote), `refs/tags/${name(tag)}`]);
  },

  addRemote(repo, remote, url) {
    return git(repo, ['remote', 'add', name(remote), name(url)]);
  },

  setRemoteUrl(repo, remote, url) {
    return git(repo, ['remote', 'set-url', name(remote), name(url)]);
  },

  // A separate URL to push to; empty pushes to the fetch URL again.
  setRemotePushUrl(repo, remote, url) {
    if (!url) return git(repo, ['config', '--unset-all', `remote.${name(remote)}.pushurl`], { okCodes: [0, 5] });
    return git(repo, ['remote', 'set-url', '--push', name(remote), name(url)]);
  },

  removeRemote(repo, remote) {
    return git(repo, ['remote', 'remove', name(remote)]);
  },
};
