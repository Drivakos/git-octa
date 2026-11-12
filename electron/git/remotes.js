// Remotes: fetch, pull, push, remote branches and tags, adding and editing
// remotes.
const ops = require('./ops');
const { git } = require('./run');
const { autostashHint, pruneArg, quietRun } = require('./shared');
const { name, sha } = require('./validate');

// Where push() sends the current branch: its push remote and, when that's the
// upstream's remote, the upstream branch; otherwise the same name. A branch
// with no upstream goes to origin (or the only remote) and gets one.
async function pushTarget(repo) {
  const st = await ops.status(repo);
  if (!st.branch) throw new Error('You are in detached HEAD state. Check out a branch before pushing.');
  const branch = name(st.branch);
  const [pushRemote, upRemote, upRef] = (
    await git(repo, [
      'for-each-ref',
      '--format=%(push:remotename)%1f%(upstream:remotename)%1f%(upstream:remoteref)',
      `refs/heads/${branch}`,
    ])
  )
    .trim()
    .split('\x1f');
  let remote = pushRemote || upRemote;
  let dest = upRef && remote === upRemote ? upRef : `refs/heads/${branch}`;
  const setUpstream = !upRemote;
  if (setUpstream) {
    const remotes = (await ops.remotes(repo)).map((r) => r.name);
    remote = remotes.includes('origin') ? 'origin' : remotes[0];
    if (!remote) throw new Error('This repository has no remotes. Add one from the sidebar first.');
    dest = `refs/heads/${branch}`;
  }
  if (remote === '.') throw new Error(`${branch} tracks a local branch. Set an upstream on a remote to push it.`);
  return { branch, remote: name(remote), dest, setUpstream, label: `${remote}/${dest.replace(/^refs\/heads\//, '')}` };
}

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

  // A branch already gone from the server (say deleted when its pull request
  // merged) counts as deleted: only the stale remote-tracking ref is removed.
  async deleteRemoteBranch(repo, remote, branch) {
    try {
      return await git(repo, ['push', name(remote), '--delete', name(branch)]);
    } catch (e) {
      if (!/remote ref does not exist/i.test(e.message)) throw e;
      await git(repo, ['update-ref', '-d', `refs/remotes/${name(remote)}/${name(branch)}`]);
      return '';
    }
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
        failed.push({ remote: r, error: e.message, network: !!e.network });
      }
    }
    return { fetched, failed };
  },

  // mode: 'ff' (fast-forward if possible, else merge), 'ff-only', 'rebase'.
  // `quiet` (coding agents, which have no window to ask in): as in fetch.
  async pull(repo, mode = 'ff', quiet) {
    const how = { 'ff-only': '--ff-only', rebase: '--rebase' }[mode] ?? '--no-rebase';
    return git(repo, ['pull', how, '--autostash'], quiet ? quietRun() : undefined).catch(autostashHint);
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

  // Push the current branch with an explicit refspec, so push.default can't
  // push other branches (matching) or refuse a differently named upstream
  // (simple): to its push remote (branch.<b>.pushRemote, remote.pushDefault),
  // into the upstream branch when that's on the same remote. `lease` is the
  // remote sha pushCheck saw: a force push overwrites exactly that, never a
  // commit that arrived since (auto-fetch keeps the remote-tracking ref fresh,
  // so a bare --force-with-lease wouldn't protect it). `quiet`: as in fetch.
  async push(repo, lease, quiet) {
    const t = await pushTarget(repo);
    const flags = lease ? [`--force-with-lease=${t.dest}:${sha(lease)}`] : [];
    return git(
      repo,
      ['push', ...flags, ...(t.setUpstream ? ['-u'] : []), t.remote, `refs/heads/${t.branch}:${t.dest}`],
      quiet ? quietRun() : undefined,
    ).catch((e) => {
      if (lease && /stale info/.test(e.message))
        throw new Error(
          `${t.label} changed since it was checked, so nothing was pushed. Push again to see what's new.`,
        );
      throw e;
    });
  },

  // After a rejected push: what's on the remote branch now, and whether the
  // commits there that the local branch lacks were once on it (it was
  // amended or rebased) or came from someone else. `quiet`: as in fetch.
  async pushCheck(repo, quiet) {
    const how = quiet ? quietRun() : undefined;
    const t = await pushTarget(repo);
    const info = {
      branch: t.branch,
      remote: t.remote,
      label: t.label,
      sha: null,
      count: null,
      rewritten: false,
      authors: [],
    };
    const line = (await git(repo, ['ls-remote', t.remote, t.dest], how))
      .split('\n')
      .find((l) => l.endsWith(`\t${t.dest}`));
    if (!line) return info;
    info.sha = line.split('\t')[0];
    await git(repo, ['fetch', '--no-tags', t.remote, t.dest], how);
    const local = `refs/heads/${t.branch}`;
    // A push after this fetch can leave the sha unknown here; the lease still holds.
    const known = (
      await git(repo, ['rev-parse', '--verify', '--quiet', `${info.sha}^{commit}`], { okCodes: [0, 1] })
    ).trim();
    if (!known) return info;
    const missing = `${local}..${info.sha}`;
    info.count = Number((await git(repo, ['rev-list', '--count', missing])).trim());
    if (!info.count) return info;
    const reflog = (await git(repo, ['log', '-g', '--format=%H', local], { okCodes: [0, 128] }))
      .split('\n')
      .filter(Boolean);
    const outside = await git(repo, ['rev-list', '--count', '--stdin'], {
      input: [info.sha, `^${local}`, ...reflog.map((h) => `^${h}`)].join('\n') + '\n',
    });
    info.rewritten = Number(outside.trim()) === 0;
    info.authors = [...new Set((await git(repo, ['log', '--format=%an', missing])).split('\n').filter(Boolean))];
    return info;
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
