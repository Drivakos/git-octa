// The Bitbucket Data Center (self-hosted Bitbucket Server) provider for
// ../hosting.js: the open pull requests of each remote on the server set in
// Preferences > Integrations, and what the panels do with them.
// That server's URL, the user's username and an HTTP access token (personal
// access token) are kept together. The REST API takes the token as a bearer
// token; git over HTTPS takes the username and the token as the password.
// Data Center has no issues of its own (they live in Jira), so it only
// fills the Pull Requests section.
const activity = require('../activity');
const { escapeRe, httpError, mergeMethods, names, text } = require('./shared');

const MAX_PAGES = 5;

// --- Server and credentials -------------------------------------------------

// { url, username, token }, or null.
let cred;
let store = {
  get: () => require('../settings').getKey('bitbucket-dc'),
  set: (v) => require('../settings').setKey('bitbucket-dc', v),
};
function saved() {
  if (cred === undefined) {
    try {
      const c = JSON.parse(store.get() || 'null');
      cred = c?.url && c.username && c.token ? c : null;
    } catch {
      cred = null;
    }
  }
  return cred;
}
function save(next) {
  store.set(next ? JSON.stringify(next) : '');
  cred = next;
  slugs = null;
}
// Tests keep the credentials in memory.
const useStore = (s) => {
  store = s;
  cred = undefined;
};
const server = () => saved()?.url ?? null;

// --- Remotes ------------------------------------------------------------------

// The host and path of a remote URL: https://host[/context]/scm/PROJ/repo.git,
// ssh://git@host:7999/proj/repo.git or git@host:proj/repo.git.
function hostAndPath(url) {
  const s = String(url ?? '').trim();
  const scp = /^[^@/\s]+@([^:/\s]+):(?!\/)(.+)$/.exec(s);
  if (scp) return { protocol: 'ssh:', host: scp[1].toLowerCase(), path: `/${scp[2]}` };
  try {
    const u = new URL(s);
    return { protocol: u.protocol, host: u.hostname.toLowerCase(), path: decodeURIComponent(u.pathname) };
  } catch {
    return null;
  }
}

let slugs = null; // the server's host, for the cache below
// 'PROJECT/repo' (or '~user/repo' for a personal repository) for a remote on
// the configured server, else null.
function slugOf(url) {
  const base = server();
  if (!base) return null;
  const at = hostAndPath(url);
  slugs ??= new URL(base).hostname.toLowerCase();
  if (!at || at.host !== slugs) return null;
  // HTTPS paths go through /scm/ (after any context path); SSH paths don't.
  const rest = /^https?:$/.test(at.protocol) ? /\/scm\/(.+)$/.exec(at.path)?.[1] : at.path.replace(/^\/+/, '');
  const m = /^([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(rest ?? '');
  if (!m) return null;
  const project = m[1].startsWith('~') ? m[1] : m[1].toUpperCase();
  return `${project}/${m[2]}`;
}

const split = (slug) => {
  const [project, repo] = String(slug).split('/');
  return { project, repo };
};
const repoPath = (slug) => {
  const { project, repo } = split(slug);
  return `/rest/api/1.0/projects/${encodeURIComponent(project)}/repos/${encodeURIComponent(repo)}`;
};
function webUrl(slug) {
  const { project, repo } = split(slug);
  return project.startsWith('~')
    ? `${server()}/users/${encodeURIComponent(project.slice(1).toLowerCase())}/repos/${encodeURIComponent(repo)}`
    : `${server()}/projects/${encodeURIComponent(project)}/repos/${encodeURIComponent(repo)}`;
}

// --- REST -------------------------------------------------------------------

async function request(path, { method = 'GET', body } = {}) {
  const c = saved();
  if (!c) throw new Error('Set up Bitbucket Data Center in Preferences > Integrations.');
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'git-octa',
    Authorization: `Bearer ${c.token}`,
    // Bitbucket's XSRF check, for writes.
    'X-Atlassian-Token': 'no-check',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await activity.request(`${c.url}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (res.ok) {
    const raw = await res.text();
    return { body: raw ? JSON.parse(raw) : null, status: res.status };
  }
  const detail = await res
    .json()
    .then((b) =>
      (b?.errors ?? [])
        .map((e) => e.message)
        .filter(Boolean)
        .join(' '),
    )
    .catch(() => '');
  const fail = (msg) => httpError(res.status, msg);
  if (res.status === 401)
    throw fail('Bitbucket Data Center rejected the token. Update it in Preferences > Integrations.');
  if (res.status === 404 && method === 'GET' && !detail)
    throw fail('Repository not found on Bitbucket Data Center, or the token cannot read it.');
  throw fail(detail || `Bitbucket Data Center: ${res.status}`);
}

// Pages come `start` by `start` until the last one.
async function pages(path) {
  const out = [];
  let start = 0;
  for (let i = 0; i < MAX_PAGES; i++) {
    const { body } = await request(`${path}${path.includes('?') ? '&' : '?'}limit=100&start=${start}`);
    out.push(...(body?.values ?? []));
    if (body?.isLastPage !== false || body.nextPageStart == null) break;
    start = body.nextPageStart;
  }
  return out;
}

const user = async () => saved()?.username ?? null;

// --- Shapes the panels use ----------------------------------------------------

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const person = (u) => (u ? { login: u.name ?? u.slug ?? null, avatar: null } : null);
const refRepo = (ref) =>
  ref?.repository?.project?.key && ref.repository.slug ? `${ref.repository.project.key}/${ref.repository.slug}` : null;
const cloneUrl = (repo) => repo?.links?.clone?.find((l) => /^https?$/.test(l.name))?.href ?? null;

function pullRequest(p, slug) {
  const from = refRepo(p.fromRef) ?? slug;
  return {
    number: p.id,
    title: p.title,
    url: p.links?.self?.[0]?.href ?? `${webUrl(slug)}/pull-requests/${p.id}`,
    author: p.author?.user?.name ?? null,
    avatar: null,
    assignees: [],
    // Reviewers still asked: those who haven't approved or marked it as needing work.
    reviewers: (p.reviewers ?? [])
      .filter((r) => r.status === 'UNAPPROVED')
      .map((r) => r.user?.name)
      .filter(Boolean),
    labels: [],
    draft: Boolean(p.draft),
    head: {
      ref: p.fromRef?.displayId,
      sha: p.fromRef?.latestCommit ?? null,
      repo: from,
      // A remote name: git refuses "~" in ref names.
      owner: from.split('/')[0].replace(/^~/, '').toLowerCase(),
      cloneUrl: cloneUrl(p.fromRef?.repository),
    },
    base: { ref: p.toRef?.displayId, sha: p.toRef?.latestCommit ?? null, repo: refRepo(p.toRef) ?? slug },
    created: iso(p.createdDate),
    updated: iso(p.updatedDate),
  };
}

// Comments with their replies, oldest first.
function flatten(c, out = []) {
  out.push({
    id: c.id,
    user: person(c.author),
    body: c.text ?? '',
    html: null,
    created: iso(c.createdDate),
  });
  for (const reply of c.comments ?? []) flatten(reply, out);
  return out;
}

// The panel's merge methods, by Data Center's strategy ids.
const STRATEGIES = {
  merge: ['no-ff', 'ff'],
  squash: ['squash', 'squash-ff-only'],
  rebase: ['rebase-ff-only', 'rebase-no-ff'],
  ff: ['ff-only'],
};
async function strategies(slug) {
  const { body } = await request(`${repoPath(slug)}/settings/pull-requests`).catch(() => ({ body: null }));
  return (body?.mergeConfig?.strategies ?? []).filter((s) => s.enabled).map((s) => s.id);
}

// --- One pull request, for the right panel -----------------------------------

const prPath = (slug, n) => `${repoPath(slug)}/pull-requests/${Number(n)}`;

async function pullRequestDetails(slug, n) {
  const base = prPath(slug, n);
  const { body: p } = await request(base);
  const [activities, changes, commits, merge, statuses] = await Promise.all([
    pages(`${base}/activities`).catch(() => []),
    pages(`${base}/changes`).catch(() => []),
    pages(`${base}/commits`).catch(() => []),
    p.state === 'OPEN'
      ? request(`${base}/merge`)
          .then((r) => r.body)
          .catch(() => null)
      : null,
    p.fromRef?.latestCommit
      ? pages(`/rest/build-status/1.0/commits/${encodeURIComponent(p.fromRef.latestCommit)}`).catch(() => [])
      : [],
  ]);
  const comments = activities
    .filter((a) => a.action === 'COMMENTED' && a.commentAction === 'ADDED' && a.comment)
    .flatMap((a) => flatten(a.comment));
  const reviews = activities
    .filter((a) => a.action === 'APPROVED' || a.action === 'REVIEWED')
    .map((a) => ({
      id: a.id,
      user: person(a.user),
      body: '',
      html: null,
      created: iso(a.createdDate),
      state: a.action === 'APPROVED' ? 'APPROVED' : 'CHANGES_REQUESTED',
    }));
  const allowed = await strategies(slug);
  return {
    ...pullRequest(p, slug),
    body: p.description ?? '',
    html: null,
    state: { OPEN: 'open', MERGED: 'merged' }[p.state] ?? 'closed',
    mergeable: merge ? Boolean(merge.canMerge) : null,
    mergeableState: merge?.conflicted ? 'dirty' : null,
    // Why it can't be merged yet (approvals, builds, tasks).
    blockers: (merge?.vetoes ?? []).map((v) => v.summaryMessage ?? v.detailedMessage).filter(Boolean),
    mergedBy: activities.find((a) => a.action === 'MERGED')?.user?.name ?? null,
    milestone: null,
    mergeMethods: allowed.length ? mergeMethods(allowed, STRATEGIES) : { merge: true },
    // Data Center lists changed files without line counts.
    stats: { commits: commits.length, additions: null, deletions: null, files: changes.length },
    reviews,
    comments,
    files: changes.map((c) => ({
      path: c.path?.toString,
      orig: c.srcPath?.toString ?? null,
      status: { ADD: 'added', DELETE: 'removed', MOVE: 'renamed', COPY: 'copied' }[c.type] ?? 'modified',
      additions: null,
      deletions: null,
    })),
    checks: statuses.map((s) => ({
      name: s.name || s.key,
      state: s.state === 'SUCCESSFUL' ? 'success' : s.state === 'INPROGRESS' ? 'pending' : 'failure',
      url: s.url,
    })),
  };
}

async function repoInfo(slug) {
  const { project, repo } = split(slug);
  const [, defaultBranch, people, allowed] = await Promise.all([
    request(repoPath(slug)),
    request(`${repoPath(slug)}/default-branch`)
      .catch(() => request(`${repoPath(slug)}/branches/default`))
      .then(({ body }) => body?.displayId ?? null)
      .catch(() => null),
    pages(
      `/rest/api/1.0/users?${new URLSearchParams({ 'permission.1': 'REPO_READ', 'permission.1.projectKey': project, 'permission.1.repositorySlug': repo })}`,
    ).catch(() => []),
    strategies(slug),
  ]);
  return {
    defaultBranch,
    // The merge check says who may merge; Bitbucket refuses the rest.
    canPush: true,
    mergeMethods: allowed.length ? mergeMethods(allowed, STRATEGIES) : { merge: true },
    labels: [],
    assignees: people.map((u) => u.name).filter(Boolean),
  };
}

// Writes on a pull request name the version they were made against.
const version = async (slug, n) => (await request(prPath(slug, n))).body.version;

// Each takes the remote's { slug } first.
const actions = {
  pullRequest: ({ slug }, n) => pullRequestDetails(slug, n),
  issue: () => {
    throw new Error('Bitbucket Data Center has no issues.');
  },
  repoInfo: ({ slug }) => repoInfo(slug),
  comment: async ({ slug }, n, body) => {
    const { body: c } = await request(`${prPath(slug, n)}/comments`, { method: 'POST', body: { text: text(body) } });
    return flatten(c)[0];
  },
  // A review is its comment (if any), then the reviewer's status.
  review: async ({ slug }, n, event, body) => {
    if (!['COMMENT', 'APPROVE', 'REQUEST_CHANGES'].includes(event)) throw new Error(`Unknown review: ${event}`);
    if (String(body ?? '').trim())
      await request(`${prPath(slug, n)}/comments`, { method: 'POST', body: { text: text(body) } });
    if (event === 'COMMENT') return;
    const { username } = saved();
    const { body: who } = await request(`/rest/api/1.0/users/${encodeURIComponent(username)}`);
    await request(`${prPath(slug, n)}/participants/${encodeURIComponent(who.slug ?? username)}`, {
      method: 'PUT',
      body: { user: { name: username }, status: event === 'APPROVE' ? 'APPROVED' : 'NEEDS_WORK' },
    });
  },
  merge: async ({ slug }, n, { method, title, message }) => {
    if (!Object.hasOwn(STRATEGIES, method)) throw new Error(`Unknown merge method: ${method}`);
    const [v, allowed] = await Promise.all([version(slug, n), strategies(slug)]);
    const strategyId = STRATEGIES[method].find((s) => allowed.includes(s));
    const msg = [text(title, 1024), text(message)].filter((s) => s.trim()).join('\n\n');
    return (
      await request(`${prPath(slug, n)}/merge?version=${v}`, {
        method: 'POST',
        body: { version: v, ...(msg ? { message: msg } : {}), ...(strategyId ? { strategyId } : {}) },
      })
    ).body;
  },
  setState: async ({ slug }, n, kind, state) => {
    if (kind !== 'pr') throw new Error('Bitbucket Data Center has no issues.');
    if (!['open', 'closed'].includes(state)) throw new Error(`Unknown state: ${state}`);
    const v = await version(slug, n);
    await request(`${prPath(slug, n)}/${state === 'closed' ? 'decline' : 'reopen'}?version=${v}`, {
      method: 'POST',
      body: { version: v },
    });
  },
  deleteBranch: async ({ slug }, ref) => {
    const { project, repo } = split(slug);
    await request(
      `/rest/branch-utils/1.0/projects/${encodeURIComponent(project)}/repos/${encodeURIComponent(repo)}/branches`,
      { method: 'DELETE', body: { name: `refs/heads/${text(ref, 512)}`, dryRun: false } },
    );
  },
  createPullRequest: async ({ slug }, { headBranch, headRepo, base, title, body, draft, reviewers = [] }) => {
    const ref = (branch, s) => {
      const { project, repo } = split(s);
      return { id: `refs/heads/${text(branch, 512)}`, repository: { slug: repo, project: { key: project } } };
    };
    const { body: p } = await request(`${repoPath(slug)}/pull-requests`, {
      method: 'POST',
      body: {
        title: text(title, 1024),
        description: text(body),
        fromRef: ref(headBranch, headRepo || slug),
        toRef: ref(base, slug),
        reviewers: names(reviewers).map((name) => ({ user: { name } })),
        ...(draft ? { draft: true } : {}),
      },
    });
    return { number: p.id, url: p.links?.self?.[0]?.href ?? `${webUrl(slug)}/pull-requests/${p.id}`, warnings: [] };
  },
};

async function lists(slug) {
  const pulls = await pages(`${repoPath(slug)}/pull-requests?state=OPEN`);
  return { pulls: pulls.map((p) => pullRequest(p, slug)), issues: [] };
}

const links = (slug) => ({
  pull: `${webUrl(slug)}/pull-requests/{n}/overview`,
  files: `${webUrl(slug)}/pull-requests/{n}/diff`,
  compare: `${webUrl(slug)}/pull-requests?create&sourceBranch=refs/heads/{branch}&targetBranch=refs/heads/{base}`,
});
const FEATURES = { issues: false, labels: false, assignees: false, reopen: true, draft: true, lineStats: false };
const connected = async () => Boolean(saved());

// --- New repositories, the Clone dialog and SSH keys ---------------------------

const sshUrl = (repo) => repo?.links?.clone?.find((l) => l.name === 'ssh')?.href ?? null;

// The Clone dialog: repositories the account can read on the server.
async function repos() {
  const list = await pages('/rest/api/1.0/repos?permission=REPO_READ');
  return list.map((r) => ({
    slug: `${r.project?.key}/${r.slug}`,
    description: r.description ?? '',
    private: !r.public,
    https: cloneUrl(r),
    ssh: sshUrl(r),
    updated: null,
  }));
}

// The Init form: projects the account may create repositories in, and its
// personal project.
async function accounts() {
  const c = saved();
  if (!c) return { login: null, owners: [] };
  const list = await pages('/rest/api/1.0/projects?permission=REPO_CREATE')
    // Servers that don't know REPO_CREATE.
    .catch(() => pages('/rest/api/1.0/projects?permission=PROJECT_ADMIN'))
    .catch(() => []);
  return {
    login: c.username,
    owners: [
      ...list
        .filter((p) => p.key && p.type !== 'PERSONAL')
        .map((p) => ({ id: p.key, name: `${p.name || p.key} (${p.key})` })),
      { id: `~${c.username.toUpperCase()}`, name: `${c.username} (personal)` },
    ],
  };
}

// A new, empty repository in project `owner`. Data Center reads only the name
// (repositories follow their project's permissions).
async function createRepo({ owner, name } = {}) {
  if (!/^[\w.-]{1,128}$/.test(String(name ?? '')) || /^\.+$/.test(name))
    throw new Error('Repository names may use letters, digits, ".", "-" and "_"');
  if (!owner) throw new Error('Choose a project');
  const { body } = await request(`/rest/api/1.0/projects/${encodeURIComponent(text(owner, 256))}/repos`, {
    method: 'POST',
    body: { name, scmId: 'git' },
  });
  const slug = `${body.project?.key ?? owner}/${body.slug}`;
  return { url: body.links?.self?.[0]?.href ?? webUrl(slug), cloneUrl: cloneUrl(body), slug };
}

// Preferences > SSH: the public key on the account.
async function addSshKey({ key, title }) {
  try {
    await request('/rest/ssh/1.0/keys', { method: 'POST', body: { text: text(key, 16384), label: text(title, 256) } });
  } catch (e) {
    if (e.status === 401 || e.status === 403)
      throw new Error(
        'Bitbucket Data Center did not let the token add an SSH key. Add it in Bitbucket under Manage account > SSH keys.',
        { cause: e },
      );
    throw e;
  }
}

// --- Preferences > Integrations ---------------------------------------------

async function status() {
  const c = saved();
  if (!c) return { source: null, login: null };
  try {
    const { body } = await request(`/rest/api/1.0/users/${encodeURIComponent(c.username)}`);
    return { source: 'token', url: c.url, login: body?.name ?? c.username, name: body?.displayName ?? null };
  } catch (e) {
    return { source: 'token', url: c.url, login: null, error: e.message };
  }
}

// { url, username, token } saves the server; '' forgets it.
function setToken(value) {
  if (!value) save(null);
  else {
    let url;
    try {
      url = new URL(text(value.url, 2048).trim());
    } catch {
      throw new Error('Enter the server’s address, e.g. https://bitbucket.example.com');
    }
    if (!/^https?:$/.test(url.protocol)) throw new Error('The server’s address must start with https://');
    const username = text(value.username, 256).trim();
    const token = text(value.token, 4096).trim();
    if (!username) throw new Error('Enter your Bitbucket username');
    if (!token) throw new Error('Paste a Bitbucket HTTP access token');
    save({ url: `${url.origin}${url.pathname.replace(/\/+$/, '')}`, username, token });
  }
  return status();
}

function resetToken() {
  cred = undefined;
  slugs = null;
}

// git asks GIT_ASKPASS for HTTPS credentials to the server: answer with the
// username and the token.
async function credential(prompt) {
  const c = saved();
  if (!c) return null;
  const { protocol, host } = new URL(c.url);
  if (prompt.startsWith(`Username for '${protocol}//${host}'`)) return c.username;
  if (new RegExp(`^Password for '${escapeRe(protocol)}//[^@'/]+@${escapeRe(host)}'`).test(prompt)) return c.token;
  return null;
}

module.exports = {
  id: 'bitbucket-dc',
  name: 'Bitbucket',
  label: 'Bitbucket Data Center',
  slugOf,
  webUrl,
  links,
  features: () => FEATURES,
  lists,
  user,
  connected,
  actions,
  repos,
  accounts,
  createRepo,
  addSshKey,
  status,
  setToken,
  resetToken,
  credential,
  useStore,
};
