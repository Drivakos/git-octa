import { slugOf } from '../hosting.js';

// Context menus for GitHub pull requests, issues and saved filters.
export default function hostingMenus(ctx) {
  const { act, data, openMenu, refs, selectSha } = ctx;
  return {
    // The pull request and issue menus.
    pullRequest: (e, pr, repo) => {
      const headSlug = (pr.head.repo ?? repo.slug).toLowerCase();
      const known = refs?.remotes.some((r) => slugOf(r.url)?.toLowerCase() === headSlug);
      openMenu(e, [
        { label: `View pull request #${pr.number} on GitHub`, onClick: () => act.openUrl(pr.url) },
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
        { label: 'Create a Branch for This Issue', onClick: () => act.issueBranch(issue) },
      ]),
    hostingFilter: (e, kind, filters, f) => {
      const i = filters.findIndex((x) => x.id === f.id);
      openMenu(e, [
        { label: 'Edit this filter', onClick: () => act.editHostingFilter(kind, filters, f) },
        { label: 'Move this filter up', disabled: i === 0, onClick: () => act.moveHostingFilter(kind, filters, f, -1) },
        {
          label: 'Move this filter down',
          disabled: i === filters.length - 1,
          onClick: () => act.moveHostingFilter(kind, filters, f, 1),
        },
        '-',
        { label: 'Remove this filter', danger: true, onClick: () => act.removeHostingFilter(kind, filters, f) },
      ]);
    },
  };
}
