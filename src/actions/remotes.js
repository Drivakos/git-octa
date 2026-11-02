export const PULL_MODES = {
  ff: 'Pull, fast-forward when possible',
  'ff-only': 'Pull, fast-forward or stop',
  rebase: 'Pull (rebase)',
};

const REJECTED = /\[rejected\]|non-fast-forward|fetch first|stale info/i;

// Remotes: fetch, pull, push, upstreams, add / edit / remove remotes.
export default function remoteActions(ctx) {
  const {
    act,
    api,
    defaultRemote,
    dialogs,
    errorToast,
    hostedRemotes,
    loadHosting,
    noteFetch,
    pullMode,
    refresh,
    refs,
    run,
    setBusy,
    status,
    toast,
    undoable,
    moveInverse,
  } = ctx;
  return {
    fetch: () =>
      run(
        'Fetching…',
        async () => {
          const r = await api.git('fetch');
          noteFetch(r.fetched);
          if (r.failed.length)
            throw Object.assign(
              new Error(r.failed.map((f) => `Fetch failed for '${f.remote}': ${f.error}`).join('\n\n')),
              { report: r.report },
            );
        },
        'Fetched all remotes',
      ).then((ok) => {
        if (ok && hostedRemotes) loadHosting();
        return ok;
      }),
    pull: async (mode = pullMode) => {
      if (status?.oid && !status.branch) {
        toast(`${PULL_MODES[mode]} is not available when in a detached HEAD state`, 'error');
        return false;
      }
      // Offer to add a remote or pick an upstream first.
      if (status?.branch && !status.upstream) {
        if (!refs?.remotes.length) {
          const add = await dialogs.confirm({
            title: 'No remotes',
            message: 'There are no remotes to pull from. Would you like to add one?',
            confirmLabel: 'Add Remote',
          });
          if (add) await act.addRemote();
          return false;
        }
        if (!(await act.setUpstream(status.branch))) return false;
      }
      const ok = await undoable(
        'pull',
        `${PULL_MODES[mode]}…`,
        () => api.git('pull', mode),
        'Pull complete',
        moveInverse,
      );
      // The pull fetched the upstream's remote.
      const remote = refs?.remote.find((b) => b.name === status?.upstream)?.remote;
      if (ok && remote) noteFetch([remote]);
      return ok;
    },
    push: async () => {
      setBusy('Pushing…');
      try {
        await api.git('push');
        toast('Push complete', 'success');
      } catch (e) {
        setBusy(REJECTED.test(e.message) ? 'Checking the remote branch…' : null);
        const info = REJECTED.test(e.message) ? await api.git('pushCheck').catch(() => null) : null;
        setBusy(null);
        // Nothing missing from the branch: the rejection is about something else (a hook, a protected branch).
        if (!info?.sha || info.count === 0) {
          errorToast(e);
          return;
        }
        const n = info.count === 1 ? '1 commit' : `${info.count} commits`;
        const by = info.authors.length ? ` by ${info.authors.join(', ')}` : '';
        const message =
          info.count === null
            ? `${info.label} has changed. Pull first, or force push to replace it with your branch.`
            : info.rewritten
              ? `${info.branch} was rewritten (amend, rebase or reset). ${info.label} still has ${n} from before the rewrite.\n\nForce push replaces ${info.label} with your branch.`
              : `${info.label} has ${n}${by} that your branch doesn't have.\n\nPull first to keep them. Force push removes them from ${info.label}.`;
        const choice = await dialogs.choose({
          title: 'Push rejected',
          message,
          choices: [
            { label: 'Force push', value: 'force', danger: true },
            ...(info.rewritten ? [] : [{ label: 'Pull and push', value: 'pull', primary: true }]),
          ],
        });
        if (choice === 'force') await run('Force pushing…', () => api.git('push', info.sha), 'Force push complete');
        if (choice === 'pull' && (await act.pull())) await run('Pushing…', () => api.git('push'), 'Push complete');
      } finally {
        setBusy(null);
        refresh();
      }
    },
    setUpstream: async (branch) => {
      const options = refs?.remote.map((r) => r.name) ?? [];
      const guess = options.find((o) => o.endsWith(`/${branch}`)) ?? `${defaultRemote() ?? 'origin'}/${branch}`;
      const r = await dialogs.prompt({
        title: `Set upstream for ${branch}`,
        message: `What remote/branch should "${branch}" push to and pull from?\n\n${options.length ? `Remote branches: ${options.join(', ')}` : 'This repository has no remote branches yet. Push the branch to create one.'}`,
        submitLabel: 'Set Upstream',
        fields: [{ name: 'upstream', label: 'Upstream branch', value: guess }],
      });
      if (!r?.upstream.trim()) return false;
      return run(
        'Setting upstream…',
        () => api.git('setUpstream', branch, r.upstream.trim()),
        `${branch} now tracks ${r.upstream.trim()}`,
      );
    },
    deleteRemoteBranch: async (b) => {
      const ok = await dialogs.confirm({
        title: 'Delete remote branch',
        message: `Delete ${b.branch} from ${b.remote}? This affects everyone using that remote.`,
        confirmLabel: 'Delete',
        danger: true,
      });
      if (ok)
        run('Deleting remote branch…', () => api.git('deleteRemoteBranch', b.remote, b.branch), `Deleted ${b.name}`);
    },
    addRemote: async () => {
      const r = await dialogs.prompt({
        title: 'Add remote',
        submitLabel: 'Add Remote',
        fields: [
          { name: 'name', label: 'Name', value: refs?.remotes.length ? '' : 'origin' },
          { name: 'url', label: 'Pull URL', placeholder: 'git@github.com:you/repo.git' },
          { name: 'pushUrl', label: 'Push URL (optional)', placeholder: 'Same as the pull URL' },
        ],
      });
      const n = r?.name.trim();
      if (n && r.url.trim()) {
        run(
          'Adding remote…',
          async () => {
            await api.git('addRemote', n, r.url.trim());
            if (r.pushUrl.trim()) await api.git('setRemotePushUrl', n, r.pushUrl.trim());
          },
          `Added remote ${n}`,
        );
      }
    },
    unshallow: () => run('Fetching full history…', () => api.git('unshallow'), 'Fetched the full history'),
    fetchRemote: (name) =>
      run(
        `Fetching ${name}…`,
        async () => {
          await api.git('fetchRemote', name);
          noteFetch([name]);
        },
        `Fetched ${name}`,
      ),
    pushTo: (remote, branch, dest = branch) =>
      run(
        `Pushing ${branch} to ${remote}/${dest}…`,
        () => api.git('pushTo', remote, branch, dest),
        `Pushed ${branch} to ${remote}/${dest}`,
      ),
    // Edit Remote: a pull URL and, if it differs, a push URL.
    editRemote: async (r) => {
      const v = await dialogs.prompt({
        title: `Edit ${r.name}`,
        submitLabel: 'Save',
        fields: [
          { name: 'url', label: 'Pull URL', value: r.url },
          {
            name: 'pushUrl',
            label: 'Push URL',
            value: r.pushUrl ?? '',
            placeholder: 'Same as the pull URL',
            help: 'Leave empty to push to the pull URL.',
          },
        ],
      });
      if (!v?.url.trim()) return;
      const url = v.url.trim();
      const pushUrl = v.pushUrl.trim() === url ? '' : v.pushUrl.trim();
      if (url === r.url && pushUrl === (r.pushUrl ?? '')) return;
      run(
        'Updating remote…',
        async () => {
          if (url !== r.url) await api.git('setRemoteUrl', r.name, url);
          if (pushUrl !== (r.pushUrl ?? '') || url !== r.url) await api.git('setRemotePushUrl', r.name, pushUrl);
        },
        pushUrl ? `${r.name} pulls from ${url} and pushes to ${pushUrl}` : `${r.name} now points to ${url}`,
      );
    },
    removeRemote: async (name) => {
      if (
        await dialogs.confirm({
          title: 'Remove remote',
          message: `Remove remote ${name}? Its remote-tracking branches will be removed locally.`,
          confirmLabel: 'Remove',
          danger: true,
        })
      ) {
        run('Removing remote…', () => api.git('removeRemote', name), `Removed ${name}`);
      }
    },
  };
}
