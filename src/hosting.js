// Filters for the Pull Requests and Issues sections.
// A filter is { id, name, query }; the query uses this
// syntax: `property:value` terms (comma for "any of", a leading "-" to
// exclude, quotes for values with spaces) and free text matched against
// "#number title". The value @me is you, on each remote's own host.

// The defaults: "my" filters only when it knows who you are. "Assigned To
// Me" only where pull requests have assignees (GitHub).
export function defaultPullRequestFilters(known, assignees = true) {
  return [
    ...(known
      ? [
          { id: 'my', name: 'My Pull Requests', query: 'author:@me' },
          ...(assignees ? [{ id: 'assigned', name: 'Assigned To Me', query: 'assignee:@me' }] : []),
          { id: 'review', name: 'Awaiting My Review', query: 'review-requested:@me' },
        ]
      : []),
    { id: 'all', name: 'All Pull Requests', query: '' },
  ];
}

export function defaultIssueFilters(known) {
  return [
    { id: 'all-open', name: 'All Open Issues', query: 'state:open' },
    ...(known ? [{ id: 'my-open', name: 'My Open Issues', query: 'assignee:@me state:open' }] : []),
  ];
}

// A hosted remote's web page: `kind` is one of its links (pull, files,
// compare, issue, newIssue), with {n}, {base}, {head} and {branch} filled in.
export const hostLink = (repo, kind, vars = {}) =>
  repo?.links?.[kind]?.replace(/\{(\w+)\}/g, (_, k) =>
    encodeURIComponent(String(vars[k] ?? ''))
      .replace(/%2F/gi, '/')
      .replace(/%3A/gi, ':'),
  ) ?? null;

// The hosted remote (from the hosting list) for a provider's repository slug.
export const hostedRemote = (hosting, provider, slug) =>
  hosting?.remotes.find((r) => r.provider === provider && r.slug.toLowerCase() === String(slug).toLowerCase()) ?? null;

// The sections' names: "GitHub Issues" when every remote with issues is on
// GitHub, and so on.
export function issuesTitle(remotes) {
  const hosts = [...new Set(remotes.map((r) => r.providerName))];
  return hosts.length === 1 ? `${hosts[0]} Issues` : 'Issues';
}

const lower = (s) => String(s ?? '').toLowerCase();
const has = (list, v) => (list ?? []).some((x) => lower(x) === lower(v));
const isEmpty = (list) => !(list ?? []).length;

// What each property tests, by item kind.
const PROPS = {
  pr: {
    author: (p, v) => lower(p.author) === lower(v),
    assignee: (p, v) => has(p.assignees, v),
    'review-requested': (p, v) => has(p.reviewers, v),
    involves: (p, v) => lower(p.author) === lower(v) || has(p.assignees, v) || has(p.reviewers, v),
    label: (p, v) => has(p.labels, v),
    base: (p, v) => lower(p.base?.ref) === lower(v),
    head: (p, v) => lower(p.head?.ref) === lower(v),
    draft: (p, v) => String(p.draft) === lower(v),
    no: (p, v) =>
      ({ assignee: isEmpty(p.assignees), label: isEmpty(p.labels), 'review-requested': isEmpty(p.reviewers) })[
        lower(v)
      ] ?? false,
  },
  issue: {
    author: (i, v) => lower(i.author) === lower(v),
    assignee: (i, v) => has(i.assignees, v),
    label: (i, v) => has(i.labels, v),
    milestone: (i, v) => lower(i.milestone) === lower(v),
    state: (_i, v) => lower(v) === 'open', // only open issues are loaded
    no: (i, v) =>
      ({ assignee: isEmpty(i.assignees), label: isEmpty(i.labels), milestone: !i.milestone })[lower(v)] ?? false,
  },
};

// [terms, error]: terms are { prop, not, values } or { text }.
export function parseQuery(query, kind = 'pr') {
  const terms = [];
  const re = /(-?)([\w-]+):("(?:[^"\\]|\\.)*"|[^\s"]+(?:,(?:"(?:[^"\\]|\\.)*"|[^\s",]+))*)|"((?:[^"\\]|\\.)*)"|(\S+)/g;
  for (const m of String(query ?? '').matchAll(re)) {
    if (m[2]) {
      if (!PROPS[kind][m[2]]) return [[], new Error(`Invalid property name ${m[2]}`)];
      const values = [...m[3].matchAll(/"((?:[^"\\]|\\.)*)"|([^,]+)/g)].map((v) =>
        (v[1] ?? v[2]).replace(/\\(.)/g, '$1'),
      );
      terms.push({ prop: m[2], not: m[1] === '-', values });
    } else terms.push({ text: m[4] ?? m[5] });
  }
  return [terms, null];
}

// `me`: who @me is on the item's host (null: nobody).
export function matches(item, query, kind = 'pr', me = null) {
  const [terms, err] = parseQuery(query, kind);
  if (err) return false;
  const name = lower(`#${item.number} ${item.title}`);
  return terms.every((t) => {
    if (t.text != null) return name.includes(lower(t.text));
    const prop = PROPS[kind][t.prop];
    const test = (v) => (lower(v) === '@me' ? me != null && prop(item, me) : prop(item, v));
    return t.not ? t.values.every((v) => !test(v)) : t.values.some(test);
  });
}

// The branch name for an issue: "<number>-<title>", spaces to
// dashes, other characters dropped, at most 40 characters.
export const issueBranchName = (issue) =>
  `${issue.number}-${issue.title.toLowerCase()}`
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 40);
