// The Bitbucket Cloud provider for ../hosting.js: the open pull requests of
// each bitbucket.org remote's repository, and what the panels do with them.
// Bitbucket Cloud removed its issue tracker (and its API) in August 2026, so,
// as on Data Center, there is no Issues section.
// Preferences > Integrations keeps either an Atlassian API token with the
// account's email (the REST API takes email:token; git takes the token with
// the username x-bitbucket-api-token-auth) or an OAuth login from "Connect to
// Bitbucket". OAuth access tokens last two hours and are refreshed here.
// GITOCTA_BITBUCKET_API / _WEB / _GIT point the client at another server (tests).
const { PAGE, escapeRe, fullShas, httpError, mergeMethods, names, text } = require('./shared');

const API = (process.env.GITOCTA_BITBUCKET_API || 'https://api.bitbucket.org/2.0').replace(/\/$/, '');
const WEB = (process.env.GITOCTA_BITBUCKET_WEB || 'https://bitbucket.org').replace(/\/$/, '');
// Git Octa's Bitbucket OAuth client (GITOCTA_BITBUCKET_CLIENT_ID /
// GITOCTA_BITBUCKET_CLIENT_SECRET override them). Bitbucket wants the secret
// for every token request, so "Connect to Bitbucket" stays off without both.
// The client's only callback URL must be http://127.0.0.1:<CALLBACK_PORT>/callback.
const CLIENT_ID = 'wV3RdUg6CUn5hzuhRcdVs5MCBq9nwxlE';
const CLIENT_SECRET = 'ATOASOpK2kjDH9ocTax8nAacepWYXfAITHX1LAgN6aDSZ0xoJ6lPJMZTqNL28kFXmyarECBE9974';
const CALLBACK_PORT = Number(process.env.GITOCTA_BITBUCKET_CALLBACK_PORT) || 47290;
const REMOTE = /bitbucket\.org[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;
const MAX_PAGES = 5;
const clientId = () => process.env.GITOCTA_BITBUCKET_CLIENT_ID ?? CLIENT_ID;
const clientSecret = () => process.env.GITOCTA_BITBUCKET_CLIENT_SECRET ?? CLIENT_SECRET;

// 'workspace/repo' for a bitbucket.org remote URL, else null.
function slugOf(url) {
  const m = REMOTE.exec(String(url ?? ''));
  return m ? `${m[1]}/${m[2]}` : null;
}

// --- Credentials -------------------------------------------------------------

// { kind: 'token', email, token } or { kind: 'oauth', access, refresh, expires }, or null.
let cred;
let store = {
  get: () => require('../settings').getKey('bitbucket'),
  set: (v) => require('../settings').setKey('bitbucket', v),
};
function saved() {
  if (cred === undefined) {
    try {
      cred = JSON.parse(store.get() || 'null');
    } catch {
      cred = null;
    }
  }
  return cred;
}
function save(next) {
  store.set(next ? JSON.stringify(next) : '');
  cred = next;
  me = undefined;
}
// Tests keep the credentials in memory.
const useStore = (s) => {
  store = s;
  cred = undefined;
  me = undefined;
};

async function oauth(body) {
  const res = await fetch(`${WEB}/site/oauth2/access_token`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${clientId()}:${clientSecret()}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      'User-Agent': 'git-octa',
    },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || !out.access_token)
    throw new Error(out.error_description || out.error || `Bitbucket sign-in failed (${res.status})`);
  return {
    kind: 'oauth',
    access: out.access_token,
    refresh: out.refresh_token ?? body.refresh_token ?? '',
    expires: Date.now() + (out.expires_in ?? 7200) * 1000,
  };
}

let refreshing = null;
// A current OAuth access token, refreshed when it is about to expire (or `force`).
async function access(force = false) {
  const c = saved();
  if (c?.kind !== 'oauth') return null;
  if (!force && c.expires > Date.now() + 60000) return c.access;
  refreshing ??= oauth({ grant_type: 'refresh_token', refresh_token: c.refresh })
    .then((next) => {
      save(next);
      return next.access;
    })
    .catch(() => {
      throw new Error('The Bitbucket login expired. Connect again in Preferences > Integrations.');
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

async function authHeader() {
  const c = saved();
  if (c?.kind === 'token') return 'Basic ' + Buffer.from(`${c.email}:${c.token}`).toString('base64');
  if (c?.kind === 'oauth') return `Bearer ${await access()}`;
  return null;
}

// --- REST -------------------------------------------------------------------

async function request(path, { method = 'GET', body, retry = true } = {}) {
  const headers = { Accept: 'application/json', 'User-Agent': 'git-octa' };
  const auth = await authHeader();
  if (auth) headers.Authorization = auth;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(path.startsWith('http') ? path : `${API}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (res.status === 401 && retry && saved()?.kind === 'oauth') {
    await access(true);
    return request(path, { method, body, retry: false });
  }
  if (res.ok) {
    const raw = await res.text();
    return { body: raw ? JSON.parse(raw) : null, status: res.status, location: res.headers.get('location') };
  }
  const detail = await res
    .json()
    .then((b) => b?.error?.message)
    .catch(() => '');
  const fail = (msg) => httpError(res.status, msg);
  if (res.status === 401)
    throw fail(
      auth
        ? 'Bitbucket rejected the credentials. Update them in Preferences > Integrations.'
        : 'Connect Bitbucket in Preferences > Integrations to do this.',
    );
  if (res.status === 403)
    throw fail(
      detail ||
        (auth
          ? 'The Bitbucket credentials cannot do this. Check the token’s scopes.'
          : 'Connect Bitbucket in Preferences > Integrations to do this.'),
    );
  if (res.status === 404)
    throw fail(
      method !== 'GET' && detail
        ? detail
        : auth
          ? 'Repository not found on Bitbucket, or the credentials cannot read it.'
          : 'Repository not found. If it is private, connect Bitbucket in Preferences > Integrations.',
    );
  if (res.status === 429) throw fail('Bitbucket API rate limit reached. Try again later.');
  throw fail(detail || `Bitbucket: ${res.status}`);
}

// Bitbucket pages carry the next page's URL in the body.
async function pages(path) {
  const out = [];
  let url = path;
  for (let i = 0; url && i < MAX_PAGES; i++) {
    const { body } = await request(url);
    out.push(...(body?.values ?? []));
    url = body?.next;
  }
  return out;
}

let me; // undefined: not asked yet
async function user() {
  if (me !== undefined) return me;
  if (!saved()) return (me = null);
  me = await request('/user')
    .then(({ body }) => login(body))
    .catch(() => undefined);
  return me ?? null;
}

// --- Shapes the panels use ----------------------------------------------------

// Bitbucket's @-mention name; display names aren't handles.
const login = (u) => u?.nickname ?? u?.username ?? u?.display_name ?? null;
// Only pictures the renderer's content security policy allows.
const AVATAR_HOSTS = /^https:\/\/(?:[\w-]+\.)*(?:atl-paas\.net|gravatar\.com|bitbucket\.org)\//i;
const avatar = (u) => {
  const href = u?.links?.avatar?.href;
  return href && AVATAR_HOSTS.test(href) ? href : null;
};
const person = (u) => (u ? { login: login(u), avatar: avatar(u) } : null);
const comment = (c) => ({
  id: c.id,
  user: person(c.user),
  body: c.content?.raw ?? '',
  html: c.content?.html ?? null,
  created: c.created_on,
});
const webUrl = (slug) => `${WEB}/${slug}`;

function pullRequest(p, slug) {
  // Reviewers still asked: those who haven't approved or asked for changes.
  const decided = new Set(
    (p.participants ?? []).filter((x) => x.approved || x.state).map((x) => x.user?.uuid ?? login(x.user)),
  );
  const from = p.source?.repository?.full_name ?? slug;
  return {
    number: p.id,
    title: p.title,
    url: p.links?.html?.href ?? `${webUrl(slug)}/pull-requests/${p.id}`,
    author: login(p.author),
    avatar: avatar(p.author),
    assignees: [],
    reviewers: (p.reviewers ?? [])
      .filter((r) => !decided.has(r.uuid ?? login(r)))
      .map(login)
      .filter(Boolean),
    labels: [],
    draft: Boolean(p.draft),
    head: {
      ref: p.source?.branch?.name,
      sha: p.source?.commit?.hash ?? null,
      repo: from,
      owner: from.split('/')[0],
      cloneUrl: `${WEB}/${from}.git`,
    },
    base: { ref: p.destination?.branch?.name, repo: p.destination?.repository?.full_name ?? slug },
    created: p.created_on,
    updated: p.updated_on,
  };
}

// The panel's merge methods, by Bitbucket's strategy names.
const STRATEGIES = {
  merge: ['merge_commit'],
  squash: ['squash', 'squash_fast_forward'],
  rebase: ['rebase_fast_forward', 'rebase_merge'],
  ff: ['fast_forward'],
};
const ALL_METHODS = { merge: true, squash: true, rebase: true, ff: true };
// The repository's own commit ids for the abbreviated ones Bitbucket sends.
async function withFullShas(repo, pulls) {
  const full = await fullShas(
    repo,
    pulls.flatMap((p) => [p.head.sha, p.base.sha]),
  );
  for (const p of pulls) {
    p.head.sha = full.get(p.head.sha) ?? p.head.sha;
    if (p.base.sha) p.base.sha = full.get(p.base.sha) ?? p.base.sha;
  }
  return pulls;
}

// --- One pull request, for the right panel ----------------------------------

const prPath = (slug, n) => `/repositories/${slug}/pullrequests/${Number(n)}`;

async function pullRequestDetails(slug, n, repo) {
  const base = prPath(slug, n);
  const [{ body: p }, comments, diffstat, commits, statuses] = await Promise.all([
    request(base),
    pages(`${base}/comments?pagelen=100`),
    pages(`${base}/diffstat?pagelen=100`).catch(() => []),
    pages(`${base}/commits?pagelen=100`).catch(() => []),
    pages(`${base}/statuses?pagelen=100`).catch(() => []),
  ]);
  const pr = pullRequest(p, slug);
  pr.base.sha = p.destination?.commit?.hash ?? null;
  await withFullShas(repo, [pr]);
  // Its newest commit comes first, with the full id.
  if (commits[0]?.hash?.startsWith(pr.head.sha ?? '\0')) pr.head.sha = commits[0].hash;
  const conflict = diffstat.some((d) => /conflict/i.test(d.status ?? ''));
  const strategies = p.destination?.branch?.merge_strategies;
  const sum = (key) => diffstat.reduce((total, d) => total + (d[key] ?? 0), 0);
  return {
    ...pr,
    body: p.description ?? p.summary?.raw ?? '',
    html: p.rendered?.description?.html ?? p.summary?.html ?? null,
    state: { OPEN: 'open', MERGED: 'merged' }[p.state] ?? 'closed',
    mergeable: conflict ? false : null,
    mergeableState: conflict ? 'dirty' : null,
    mergedBy: p.state === 'MERGED' ? login(p.closed_by) : null,
    milestone: null,
    mergeMethods: strategies?.length ? mergeMethods(strategies, STRATEGIES) : ALL_METHODS,
    stats: {
      commits: commits.length,
      additions: sum('lines_added'),
      deletions: sum('lines_removed'),
      files: diffstat.length,
    },
    reviews: (p.participants ?? [])
      .filter((x) => x.approved || x.state === 'approved' || x.state === 'changes_requested')
      .map((x) => ({
        id: x.user?.uuid ?? login(x.user),
        user: person(x.user),
        body: '',
        html: null,
        created: x.participated_on,
        state: x.state === 'changes_requested' ? 'CHANGES_REQUESTED' : 'APPROVED',
      })),
    comments: comments.filter((c) => !c.deleted && c.content?.raw).map(comment),
    files: diffstat.map((d) => ({
      path: d.new?.path ?? d.old?.path,
      orig: d.status === 'renamed' ? (d.old?.path ?? null) : null,
      status: d.status,
      additions: d.lines_added,
      deletions: d.lines_removed,
    })),
    checks: statuses.map((s) => ({
      name: s.name || s.key,
      state: s.state === 'SUCCESSFUL' ? 'success' : s.state === 'INPROGRESS' ? 'pending' : 'failure',
      url: s.url,
    })),
  };
}

// The workspace's members, the people to ask for a review.
const members = (slug) => pages(`/workspaces/${slug.split('/')[0]}/members?pagelen=100`).catch(() => []);

async function repoInfo(slug) {
  const [{ body: r }, permission, people] = await Promise.all([
    request(`/repositories/${slug}`),
    request(
      `/user/workspaces/${slug.split('/')[0]}/permissions/repositories?q=${encodeURIComponent(`repository.full_name="${slug}"`)}`,
    )
      .then(({ body }) => body?.values?.[0]?.permission ?? null)
      .catch(() => null),
    members(slug),
  ]);
  return {
    defaultBranch: r.mainbranch?.name,
    // Unknown (no account scope): let Bitbucket decide when merging.
    canPush: permission ? ['write', 'admin'].includes(permission) : true,
    mergeMethods: ALL_METHODS,
    labels: [],
    assignees: people.map((m) => login(m.user)).filter(Boolean),
  };
}

// Bitbucket can answer a merge with 202 and a task to poll.
async function waitForTask(location) {
  for (let i = 0; location && i < 60; i++) {
    await new Promise((done) => setTimeout(done, 1000));
    const { body } = await request(location);
    if (body?.task_status === 'SUCCESS') return body.merge_result ?? body;
    if (body?.task_status && body.task_status !== 'PENDING')
      throw new Error('Bitbucket could not merge the pull request.');
  }
  throw new Error('Bitbucket is still merging the pull request. Refresh in a moment.');
}

// Each takes the remote's { slug, repo } first.
const actions = {
  pullRequest: ({ slug, repo }, n) => pullRequestDetails(slug, n, repo),
  issue: () => {
    throw new Error('Bitbucket Cloud has no issues.');
  },
  repoInfo: ({ slug }) => repoInfo(slug),
  comment: async ({ slug }, n, body, kind = 'pr') => {
    if (kind === 'issue') throw new Error('Bitbucket Cloud has no issues.');
    return comment(
      (await request(`${prPath(slug, n)}/comments`, { method: 'POST', body: { content: { raw: text(body) } } })).body,
    );
  },
  // A review is its comment (if any), then the approval or the change request.
  review: async ({ slug }, n, event, body) => {
    if (!['COMMENT', 'APPROVE', 'REQUEST_CHANGES'].includes(event)) throw new Error(`Unknown review: ${event}`);
    if (String(body ?? '').trim())
      await request(`${prPath(slug, n)}/comments`, { method: 'POST', body: { content: { raw: text(body) } } });
    if (event === 'APPROVE') await request(`${prPath(slug, n)}/approve`, { method: 'POST' });
    if (event === 'REQUEST_CHANGES') await request(`${prPath(slug, n)}/request-changes`, { method: 'POST' });
  },
  merge: async ({ slug }, n, { method, title, message }) => {
    if (!Object.hasOwn(STRATEGIES, method)) throw new Error(`Unknown merge method: ${method}`);
    const { body: p } = await request(prPath(slug, n));
    const allowed = p.destination?.branch?.merge_strategies ?? [];
    const strategy = STRATEGIES[method].find((s) => allowed.includes(s)) ?? STRATEGIES[method][0];
    const res = await request(`${prPath(slug, n)}/merge`, {
      method: 'POST',
      body: {
        type: 'pullrequest',
        merge_strategy: strategy,
        message: [text(title, 1024), text(message)].filter((s) => s.trim()).join('\n\n'),
        close_source_branch: false,
      },
    });
    return res.status === 202 ? waitForTask(res.location ?? res.body?.links?.self?.href) : res.body;
  },
  setState: async ({ slug }, n, kind, state) => {
    if (!['open', 'closed'].includes(state)) throw new Error(`Unknown state: ${state}`);
    if (kind !== 'pr') throw new Error('Bitbucket Cloud has no issues.');
    if (state === 'open') throw new Error('Bitbucket Cloud cannot reopen a declined pull request.');
    await request(`${prPath(slug, n)}/decline`, { method: 'POST' });
  },
  deleteBranch: async ({ slug }, ref) => {
    await request(`/repositories/${slug}/refs/branches/${String(ref).split('/').map(encodeURIComponent).join('/')}`, {
      method: 'DELETE',
    });
  },
  createPullRequest: async ({ slug }, { headBranch, headRepo, base, title, body, draft, reviewers = [] }) => {
    const wanted = names(reviewers);
    const people = wanted.length ? await members(slug) : [];
    const warnings = [];
    const uuids = wanted
      .map((name) => {
        const uuid = people.find((m) => login(m.user) === name)?.user?.uuid;
        if (!uuid) warnings.push(`Reviewers: ${name} is not a member of the workspace`);
        return uuid;
      })
      .filter(Boolean);
    const { body: p } = await request(`/repositories/${slug}/pullrequests`, {
      method: 'POST',
      body: {
        title: text(title, 1024),
        description: text(body),
        source: { branch: { name: text(headBranch, 512) }, repository: { full_name: text(headRepo || slug, 512) } },
        destination: { branch: { name: text(base, 512) } },
        reviewers: uuids.map((uuid) => ({ uuid })),
        close_source_branch: false,
        ...(draft ? { draft: true } : {}),
      },
    });
    return { number: p.id, url: p.links?.html?.href ?? `${webUrl(slug)}/pull-requests/${p.id}`, warnings };
  },
};

async function lists(slug, repo) {
  const pulls = await pages(
    `/repositories/${slug}/pullrequests?state=OPEN&pagelen=50&fields=${encodeURIComponent('+values.reviewers,+values.participants')}`,
  );
  return {
    pulls: await withFullShas(
      repo,
      pulls.map((p) => pullRequest(p, slug)),
    ),
    issues: [],
  };
}

const links = (slug) => ({
  pull: `${webUrl(slug)}/pull-requests/{n}`,
  files: `${webUrl(slug)}/pull-requests/{n}/diff`,
  compare: `${webUrl(slug)}/pull-requests/new?source={branch}&dest={base}`,
});
// No issues; pull requests have no labels or assignees, and a declined one stays declined.
const FEATURES = { issues: false, labels: false, assignees: false, reopen: false, draft: true, lineStats: true };
const connected = async () => Boolean(saved());

// --- New repositories, the Clone dialog and SSH keys ---------------------------

const NOT_CONNECTED = 'Connect Bitbucket in Preferences > Integrations to do this.';
const gitUrl = (fullName) => `${GIT_ORIGIN.origin}/${fullName}.git`;
// The workspaces the account can see (the cross-workspace /repositories
// list was removed in 2026, so repositories are listed per workspace).
const workspaces = async () =>
  (await pages('/user/workspaces?pagelen=100')).map((w) => w.workspace).filter((w) => w?.slug);

// The Clone dialog: repositories the account is a member of, in every workspace.
async function repos() {
  if (!saved()) throw new Error(NOT_CONNECTED);
  const lists = await Promise.all(
    (await workspaces()).map((w) =>
      pages(`/repositories/${encodeURIComponent(w.slug)}?role=member&pagelen=100&sort=-updated_on`),
    ),
  );
  return lists.flat().map((r) => ({
    slug: r.full_name,
    description: r.description ?? '',
    private: Boolean(r.is_private),
    https: gitUrl(r.full_name),
    ssh: r.links?.clone?.find((l) => l.name === 'ssh')?.href ?? null,
    updated: r.updated_on ?? null,
  }));
}

// The Init form: where a new repository can go.
async function accounts() {
  if (!saved()) return { login: null, owners: [] };
  const [login, list] = await Promise.all([user(), workspaces().catch(() => [])]);
  return { login, owners: login ? list.map((w) => ({ id: w.slug, name: w.name || w.slug })) : [] };
}

// The projects of a workspace; a repository created without one goes to the oldest.
async function projects(workspace) {
  const list = await pages(`/workspaces/${encodeURIComponent(text(workspace, 256))}/projects?pagelen=100`);
  return list.map((p) => ({ id: p.key, name: p.name || p.key })).filter((p) => p.id);
}

// A new, empty repository in `owner` (a workspace), in `project` if given.
async function createRepo({ owner, project, name, description, private: priv } = {}) {
  if (!/^[\w.-]{1,100}$/.test(String(name ?? '')) || /^\.+$/.test(name))
    throw new Error('Repository names may use letters, digits, ".", "-" and "_"');
  if (!saved()) throw new Error(NOT_CONNECTED);
  if (!owner) throw new Error('Choose a workspace');
  // Bitbucket's slugs are lower case.
  const path = `/repositories/${encodeURIComponent(text(owner, 256))}/${encodeURIComponent(name.toLowerCase())}`;
  const { body } = await request(path, {
    method: 'POST',
    body: {
      scm: 'git',
      name,
      is_private: Boolean(priv),
      description: text(description, 350),
      ...(project ? { project: { key: text(project, 256) } } : {}),
    },
  });
  return {
    url: body.links?.html?.href ?? webUrl(body.full_name),
    cloneUrl: gitUrl(body.full_name),
    slug: body.full_name,
  };
}

// Preferences > SSH: the public key on the account (scope write:ssh-key:bitbucket).
async function addSshKey({ key, title }) {
  if (!saved()) throw new Error(NOT_CONNECTED);
  const { body: u } = await request('/user');
  if (!u?.uuid) throw new Error('Bitbucket did not say which account this is.');
  await request(`/users/${encodeURIComponent(u.uuid)}/ssh-keys`, {
    method: 'POST',
    body: { key: text(key, 16384), label: text(title, 256) },
  });
}

// --- Preferences > Integrations ---------------------------------------------

async function status() {
  const c = saved();
  const signIn = Boolean(clientId() && clientSecret());
  if (!c) return { source: null, login: null, signIn };
  const source = c.kind === 'oauth' ? 'oauth' : 'token';
  try {
    const { body } = await request('/user');
    me = login(body);
    return { source, login: me, name: body.display_name ?? null, avatar: avatar(body), email: c.email ?? null, signIn };
  } catch (e) {
    return { source, login: null, email: c.email ?? null, error: e.message, signIn };
  }
}

// { email, token } saves an API token; '' disconnects.
function setToken(value) {
  if (!value) save(null);
  else {
    const email = text(value.email, 320).trim();
    const token = text(value.token, 4096).trim();
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error('Enter the email address of your Atlassian account');
    if (!token) throw new Error('Paste a Bitbucket API token');
    save({ kind: 'token', email, token });
  }
  return status();
}

function resetToken() {
  cred = undefined;
  me = undefined;
}

// "Connect to Bitbucket": the browser asks the user to authorize Git Octa and
// Bitbucket sends the code back to a one-off server on 127.0.0.1.
let pending = null;
async function connectStart() {
  if (!clientId() || !clientSecret()) throw new Error('Browser sign-in is not set up in this build. Use an API token.');
  pending?.cancel();
  pending = null;
  pending = await browserFlow();
  return pending.start;
}

function browserFlow() {
  const http = require('node:http');
  const crypto = require('node:crypto');
  const state = crypto.randomBytes(16).toString('base64url');
  let settle;
  const result = new Promise((resolve, reject) => {
    settle = { resolve, reject };
  });
  result.catch(() => {});
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname !== '/callback') {
      res.writeHead(404);
      return res.end();
    }
    const ok = url.searchParams.get('state') === state;
    const code = url.searchParams.get('code');
    res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
    if (!ok)
      return res.end(
        PAGE('Git Octa', 'This sign-in link is not the one Git Octa started. Connect again from Preferences.'),
      );
    if (!code) {
      res.end(PAGE('Not connected', 'Bitbucket access was not granted. You can close this tab.'));
      return settle.reject(
        new Error(
          url.searchParams.get('error') === 'access_denied'
            ? 'Bitbucket access was denied.'
            : url.searchParams.get('error_description') || 'Bitbucket did not authorize Git Octa.',
        ),
      );
    }
    res.end(PAGE('Git Octa is connected to Bitbucket', 'You can close this tab and go back to Git Octa.'));
    settle.resolve(code);
  });
  let open = true;
  const close = () => {
    if (open) {
      open = false;
      server.close();
      server.closeAllConnections?.();
    }
  };
  const timer = setTimeout(() => settle.reject(new Error('Bitbucket sign-in timed out. Connect again.')), 10 * 60000);
  return new Promise((resolve, reject) => {
    server
      .once('error', (e) => {
        clearTimeout(timer);
        reject(
          e.code === 'EADDRINUSE'
            ? new Error(
                `Port ${CALLBACK_PORT} is in use, and Bitbucket sends the sign-in there. Free it and connect again.`,
              )
            : e,
        );
      })
      .listen(CALLBACK_PORT, '127.0.0.1', () => {
        // Without redirect_uri, Bitbucket uses the consumer's callback URL.
        const uri = `${WEB}/site/oauth2/authorize?${new URLSearchParams({ client_id: clientId(), response_type: 'code', state })}`;
        let cancelled = false;
        resolve({
          start: { mode: 'browser', uri },
          cancel() {
            cancelled = true;
            settle.resolve(null);
            clearTimeout(timer);
            close();
          },
          async wait() {
            try {
              const code = await result;
              if (!code || cancelled) return null;
              return await oauth({ grant_type: 'authorization_code', code });
            } finally {
              clearTimeout(timer);
              close();
            }
          },
        });
      });
  });
}

// Waits for Bitbucket, keeps the login, and resolves the new status (null when cancelled).
async function connectWait() {
  const p = pending;
  if (!p) throw new Error('Start connecting first');
  try {
    const next = await p.wait();
    if (!next) return null;
    save(next);
    return status();
  } finally {
    if (pending === p) pending = null;
  }
}

function connectCancel() {
  pending?.cancel();
}

// git asks GIT_ASKPASS for HTTPS credentials to bitbucket.org: answer with the
// saved token (or the OAuth login, whose username must be x-token-auth).
const GIT_ORIGIN = new URL(process.env.GITOCTA_BITBUCKET_GIT || WEB);
async function credential(prompt) {
  const c = saved();
  if (!c) return null;
  const { protocol, host } = GIT_ORIGIN;
  const asksUser = prompt.startsWith(`Username for '${protocol}//${host}'`);
  const asksPass = new RegExp(`^Password for '${escapeRe(protocol)}//[^@'/]+@${escapeRe(host)}'`).test(prompt);
  if (!asksUser && !asksPass) return null;
  if (c.kind === 'token') return asksUser ? 'x-bitbucket-api-token-auth' : c.token;
  return asksUser ? 'x-token-auth' : access();
}

module.exports = {
  id: 'bitbucket',
  name: 'Bitbucket',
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
  projects,
  createRepo,
  addSshKey,
  status,
  setToken,
  resetToken,
  connectStart,
  connectWait,
  connectCancel,
  credential,
  useStore,
};
