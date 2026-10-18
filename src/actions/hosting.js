import * as api from '../api.js';
import { hostedRemote, issueBranchName, parseQuery } from '../hosting.js';

// Hosted remotes (GitHub, GitLab, Bitbucket, Azure DevOps): pull requests, issues and their saved filters.
export default function hostingActions(ctx) {
  const {
    act,
    data,
    dialogs,
    hosting,
    loadHosting,
    noteFetch,
    refs,
    run,
    selection,
    setCreatingPr,
    setDiff,
    setFocus,
    setHosting,
    setPrefs,
    setSelection,
    status,
    toast,
  } = ctx;
  return {
    // The page of the first host that isn't connected.
    openIntegrations: () => {
      const id = hosting?.missingIds?.[0];
      setPrefs(id ? `integrations:${id}` : 'integrations');
    },
    // The Create Pull Request panel, over the graph.
    // `from` / `to` ({ remote, branch }) preset the dialog's head and base.
    createPullRequest: (branch = status?.branch, from, to) => {
      if (hosting?.remotes.length) setCreatingPr({ branch, from, to });
    },
    // A pull request or issue opens in the right panel; the pull request's
    // head commit is highlighted in the graph. Clicking it again closes it.
    selectPullRequest: (repo, number) => {
      if (selection.type === 'pr' && selection.remote === repo.remote && selection.number === number) {
        setSelection({ type: 'wip' });
        return;
      }
      const pr = hosting?.remotes.find((r) => r.remote === repo.remote)?.pulls.find((p) => p.number === number);
      setDiff(null);
      setSelection({ type: 'pr', remote: repo.remote, number, sha: pr?.head.sha });
      if (pr && data?.log.some((c) => c.sha === pr.head.sha)) setFocus({ sha: pr.head.sha, n: Date.now() });
    },
    selectIssue: (repo, number) => {
      if (selection.type === 'issue' && selection.remote === repo.remote && selection.number === number) {
        setSelection({ type: 'wip' });
        return;
      }
      setDiff(null);
      setSelection({ type: 'issue', remote: repo.remote, number });
    },
    refreshHosting: () => loadHosting(),
    saveHostingFilters: async (kind, filters) => {
      const [key, setting] = kind === 'pr' ? ['prFilters', 'pullRequests'] : ['issueFilters', 'issues'];
      setHosting((h) => h && { ...h, [key]: filters });
      try {
        await api.setRepoSettings({ [setting]: { filters } });
      } catch (e) {
        toast(e.message, 'error');
      }
    },
    // The filter form: a name and a query. `filter` null creates one.
    editHostingFilter: async (kind, filters, filter = null) => {
      const what = kind === 'pr' ? 'Pull Request' : 'Issue';
      const r = await dialogs.prompt({
        title: `${filter ? 'Edit' : 'Create'} ${what} Filter`,
        submitLabel: filter ? 'Save' : 'Create Filter',
        fields: [
          {
            name: 'name',
            label: 'Filter name',
            value: filter?.name ?? '',
            placeholder: 'Filter name',
          },
          {
            name: 'query',
            label: 'Filter',
            value: filter?.query ?? '',
            placeholder:
              kind === 'pr'
                ? 'Enter a query to filter pull requests, e.g. author:@me base:main'
                : 'Enter a query to filter issues, e.g. assignee:@me label:bug',
          },
        ],
      });
      if (!r) return;
      const name = r.name.trim();
      const [, err] = parseQuery(r.query, kind);
      if (!name) {
        toast('Filter name', 'error');
        return;
      }
      if (filters.some((f) => f.name === name && f.id !== filter?.id)) {
        toast('A filter with this name already exists', 'error');
        return;
      }
      if (err) {
        toast(err.message, 'error');
        return;
      }
      const next = { id: filter?.id ?? `custom-${Date.now()}`, name, query: r.query.trim() };
      act.saveHostingFilters(kind, filter ? filters.map((f) => (f.id === filter.id ? next : f)) : [...filters, next]);
    },
    removeHostingFilter: async (kind, filters, filter) => {
      if (
        await dialogs.confirm({
          title: 'Remove filter',
          message: `Do you want to remove the "${filter.name}" filter?`,
          confirmLabel: 'Remove',
          danger: true,
        })
      ) {
        act.saveHostingFilters(
          kind,
          filters.filter((f) => f.id !== filter.id),
        );
      }
    },
    moveHostingFilter: (kind, filters, filter, by) => {
      const i = filters.findIndex((f) => f.id === filter.id);
      const next = [...filters];
      next.splice(i, 1);
      next.splice(Math.max(0, Math.min(filters.length - 1, i + by)), 0, filter);
      act.saveHostingFilters(kind, next);
    },
    // Check out a pull request's branch: from the remote it lives on, or, for
    // a fork, after adding that fork as a remote named after its owner.
    checkoutPullRequest: async (pr, repo) => {
      let remote = hostedRemote(hosting, repo.provider, pr.head.repo ?? repo.slug)?.remote;
      if (!remote) {
        if (!pr.head.cloneUrl) {
          toast("The pull request's repository is private or was deleted", 'error');
          return;
        }
        remote = refs?.remotes.some((r) => r.name === pr.head.owner)
          ? `${pr.head.owner}-PR${pr.number}`
          : pr.head.owner;
        if (
          !(await run(
            `Adding remote ${remote}…`,
            () => api.git('addRemote', remote, pr.head.cloneUrl),
            `Added remote ${remote}`,
          ))
        )
          return;
      }
      const name = `${remote}/${pr.head.ref}`;
      if (
        !refs?.remote.some((b) => b.name === name) &&
        !(await run(`Fetching ${remote}…`, async () => {
          await api.git('fetchRemote', remote);
          noteFetch([remote]);
        }))
      )
        return;
      await act.checkoutRemote({ name, remote, branch: pr.head.ref });
    },
    issueBranch: async (issue) => {
      const r = await dialogs.prompt({
        title: 'Start a Branch for This Issue',
        submitLabel: 'Create branch',
        fields: [
          { name: 'name', label: 'Branch name', value: issueBranchName(issue), placeholder: 'e.g. fix/login-timeout' },
        ],
      });
      if (r?.name.trim()) act.doCreateBranch(r.name.trim(), undefined, true);
    },
  };
}
