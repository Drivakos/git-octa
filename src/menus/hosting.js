import { hostedRemote } from '../hosting.js';

// Context menus for hosted pull requests, issues and saved filters.
export default function hostingMenus(ctx) {
  const { act, data, hosting, openMenu, selectSha } = ctx;
  return {
    // The pull request and issue menus.
    pullRequest: (e, pr, repo) => {
      const known = !!hostedRemote(hosting, repo.provider, pr.head.repo ?? repo.slug);
      openMenu(e, [
        { label: `View pull request #${pr.number} on ${repo.providerName}`, onClick: () => act.openUrl(pr.url) },
        { label: `Copy link for pull request #${pr.number}`, onClick: () => act.copy(pr.url) },
        '-',
        {
          label: `Go to ${pr.head.ref} in graph`,
          disabled: !data?.log.some((c) => c.sha === pr.head.sha),
          onClick: () => selectSha(pr.head.sha),
        },
        {
          label: known ? `Checkout ${pr.head.ref}` : `Add remote and checkout ${pr.head.ref}`,
          onClick: () => act.checkoutPullRequest(pr, repo),
        },
      ]);
    },
    issue: (e, issue) =>
      openMenu(e, [
        { label: `View issue #${issue.number} in browser`, onClick: () => act.openUrl(issue.url) },
        { label: 'Copy issue link', onClick: () => act.copy(issue.url) },
        '-',
        { label: 'Start a Branch for This Issue', onClick: () => act.issueBranch(issue) },
      ]),
    hostingFilter: (e, kind, filters, f) => {
      const i = filters.findIndex((x) => x.id === f.id);
      openMenu(e, [
        { label: 'Edit this filter', onClick: () => act.editHostingFilter(kind, filters, f) },
        { label: 'Move up', disabled: i === 0, onClick: () => act.moveHostingFilter(kind, filters, f, -1) },
        {
          label: 'Move down',
          disabled: i === filters.length - 1,
          onClick: () => act.moveHostingFilter(kind, filters, f, 1),
        },
        '-',
        { label: 'Delete filter', danger: true, onClick: () => act.removeHostingFilter(kind, filters, f) },
      ]);
    },
  };
}
