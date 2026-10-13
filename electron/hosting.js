// Pull requests and issues from GitHub for the left panel's Pull Requests and
// GitHub Issues sections: the
// open pull requests and issues of each github.com remote's repository.
// The token comes from Preferences > Integrations, else GITHUB_TOKEN /
// GH_TOKEN, else `gh auth token`. Without one, public repositories still
// work (60 requests an hour) but "my" filters need a login.
// "Connect to GitHub" signs in through the browser with GitHub's device flow
// (no server needed; Git Octa has none).
// GITOCTA_GITHUB_API / GITOCTA_GITHUB_WEB point the client at another server (tests).
const { execFile } = require('node:child_process');
const git = require('./git');

const API = (process.env.GITOCTA_GITHUB_API || 'https://api.github.com').replace(/\/$/, '');
const WEB = (process.env.GITOCTA_GITHUB_WEB || 'https://github.com').replace(/\/$/, '');
// Git Octa's GitHub OAuth app (device flow enabled). The client ID is public.
const CLIENT_ID = process.env.GITOCTA_GITHUB_CLIENT_ID ?? '';
// Pull requests and issues (repo), org repos (read:org), pushing workflow
// files over HTTPS (workflow) and adding SSH keys (write:public_key).
const SCOPES = 'repo read:org workflow write:public_key';
const GITHUB_REMOTE = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;
const MAX_PAGES = 5;

// 'owner/name' for a github.com remote URL, else null.
function slugOf(url) {
  const m = GITHUB_REMOTE.exec(String(url ?? ''));
  return m ? `${m[1]}/${m[2]}` : null;
}

let tokenPromise = null;
// { token, source: 'saved' | 'env' | 'gh' | null }
function token() {
  tokenPromise ??= new Promise((resolve) => {
    let saved = '';
    try { saved = require('./settings').getKey('github'); } catch { /* outside Electron */ }
    if (saved) return resolve({ token: saved, source: 'saved' });
    const env = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
    if (env) return resolve({ token: env.trim(), source: 'env' });
    // Apps started from the Dock don't get the shell's PATH.
    const bins = ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh'];
    const next = (i) => {
      if (i >= bins.length) return resolve({ token: '', source: null });
      execFile(bins[i], ['auth', 'token', '--hostname', 'github.com'], { timeout: 5000 }, (err, out) => {
        if (err || !out.trim()) next(i + 1); else resolve({ token: out.trim(), source: 'gh' });
      });
    };
    next(0);
  });
  return tokenPromise;
}

// After the saved token changes.
function resetToken() {
  tokenPromise = null;
  login = undefined;
}

// `accept: 'full'` also returns GitHub's rendered HTML for bodies.
async function request(path, { method = 'GET', body, accept } = {}) {
  const headers = { Accept: accept === 'full' ? 'application/vnd.github.full+json' : 'application/vnd.github+json', 'User-Agent': 'git-octa', 'X-GitHub-Api-Version': '2022-11-28' };
  const { token: tok } = await token();
  if (tok) headers.Authorization = `Bearer ${tok}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(path.startsWith('http') ? path : `${API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  if (res.ok) {
    const text = await res.text();
    return { body: text ? JSON.parse(text) : null, next: /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') ?? '')?.[1] };
  }
  if (method !== 'GET' && (res.status === 403 || res.status === 404) && !tok) throw new Error('Connect GitHub in Preferences > Integrations to do this.');
  if (method !== 'GET' && res.status === 405) {
    const detail = await res.json().then((b) => b?.message).catch(() => '');
    throw new Error(detail || 'GitHub refused the request.');
  }
  if (res.status === 422) {
    const b = await res.json().catch(() => ({}));
    throw new Error([b.message, ...(b.errors ?? []).map((e) => (typeof e === 'string' ? e : e.message ?? e.code))].filter(Boolean).join(': ') || 'GitHub rejected the request.');
  }
  if (res.status === 401) throw new Error('GitHub rejected the token. Update it in Preferences > Integrations.');
  if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
    throw new Error(tok ? 'GitHub API rate limit reached. Try again later.' : 'GitHub API rate limit reached. Connect GitHub in Preferences > Integrations for a higher limit.');
  }
  if (res.status === 404) throw new Error(tok ? 'Repository not found on GitHub, or the token cannot read it.' : 'Repository not found. If it is private, connect GitHub in Preferences > Integrations.');
  const detail = await res.json().then((b) => b?.message).catch(() => '');
  throw new Error(`GitHub: ${res.status}${detail ? ` ${detail}` : ''}`);
}

async function pages(path, opts) {
  const out = [];
  let url = path;
  for (let i = 0; url && i < MAX_PAGES; i++) {
    const { body, next } = await request(url, opts);
    out.push(...body);
    url = next;
  }
  return out;
}

let login; // undefined: not asked yet
async function user() {
  if (login !== undefined) return login;
  const { token: tok } = await token();
  if (!tok) return (login = null);
  login = await request('/user').then(({ body }) => body.login ?? null).catch(() => undefined);
  return login ?? null;
}

const logins = (list) => (list ?? []).map((u) => u?.login).filter(Boolean);

function pullRequest(p) {
  return {
    number: p.number,
    title: p.title,
    url: p.html_url,
    author: p.user?.login ?? null,
    avatar: p.user?.avatar_url ?? null,
    assignees: logins(p.assignees),
    reviewers: logins(p.requested_reviewers),
    labels: (p.labels ?? []).map((l) => l.name),
    draft: Boolean(p.draft),
    head: { ref: p.head?.ref, sha: p.head?.sha, repo: p.head?.repo?.full_name ?? null, owner: p.head?.repo?.owner?.login ?? p.head?.user?.login ?? null, cloneUrl: p.head?.repo?.clone_url ?? null },
    base: { ref: p.base?.ref, repo: p.base?.repo?.full_name ?? null },
    created: p.created_at,
    updated: p.updated_at,
  };
}

function issue(i) {
  return {
    number: i.number,
    title: i.title,
    url: i.html_url,
    author: i.user?.login ?? null,
    assignees: logins(i.assignees),
    labels: (i.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name)),
    milestone: i.milestone?.title ?? null,
    comments: i.comments ?? 0,
    created: i.created_at,
    updated: i.updated_at,
  };
}

// --- One pull request or issue, for the right panel ----------------------

const person = (u) => (u ? { login: u.login, avatar: u.avatar_url } : null);
const comment = (c) => ({ id: c.id, user: person(c.user), body: c.body ?? '', html: c.body_html ?? null, created: c.created_at });

// Check runs and commit statuses as one list: success, failure or pending.
async function checks(slug, ref) {
  const [runs, status] = await Promise.all([
    request(`/repos/${slug}/commits/${ref}/check-runs?per_page=100`).then(({ body }) => body.check_runs ?? []).catch(() => []),
    request(`/repos/${slug}/commits/${ref}/status`).then(({ body }) => body.statuses ?? []).catch(() => []),
  ]);
  const runState = (r) => (r.status !== 'completed' ? 'pending' : ['success', 'neutral', 'skipped'].includes(r.conclusion) ? 'success' : 'failure');
  return [
    ...runs.map((r) => ({ name: r.name, state: runState(r), url: r.html_url })),
    ...status.map((st) => ({ name: st.context, state: st.state === 'error' ? 'failure' : st.state, url: st.target_url })),
  ];
}

async function pullRequestDetails(slug, number) {
  const n = Number(number);
  const [{ body: p }, reviews, comments, files] = await Promise.all([
    request(`/repos/${slug}/pulls/${n}`, { accept: 'full' }),
    pages(`/repos/${slug}/pulls/${n}/reviews?per_page=100`, { accept: 'full' }),
    pages(`/repos/${slug}/issues/${n}/comments?per_page=100`, { accept: 'full' }),
    pages(`/repos/${slug}/pulls/${n}/files?per_page=100`),
  ]);
  return {
    ...pullRequest(p),
    body: p.body ?? '',
    html: p.body_html ?? null,
    state: p.merged ? 'merged' : p.state,
    mergeable: p.mergeable,
    mergeableState: p.mergeable_state,
    mergedBy: p.merged_by?.login ?? null,
    milestone: p.milestone?.title ?? null,
    stats: { commits: p.commits, additions: p.additions, deletions: p.deletions, files: p.changed_files },
    base: { ref: p.base?.ref, sha: p.base?.sha, repo: p.base?.repo?.full_name ?? null },
    reviews: reviews.filter((r) => r.state !== 'PENDING' || r.body).map((r) => ({ ...comment({ ...r, created_at: r.submitted_at }), state: r.state })),
    comments: comments.map(comment),
    files: files.map((f) => ({ path: f.filename, orig: f.previous_filename ?? null, status: f.status, additions: f.additions, deletions: f.deletions })),
    checks: await checks(slug, p.head?.sha),
  };
}

async function issueDetails(slug, number) {
  const n = Number(number);
  const [{ body: i }, comments] = await Promise.all([
    request(`/repos/${slug}/issues/${n}`, { accept: 'full' }),
    pages(`/repos/${slug}/issues/${n}/comments?per_page=100`, { accept: 'full' }),
  ]);
  return { ...issue(i), state: i.state, stateReason: i.state_reason ?? null, body: i.body ?? '', html: i.body_html ?? null, comments: comments.map(comment) };
}

// What the current user may do there, and the names to pick from when
// creating a pull request.
async function repoInfo(slug) {
  const [{ body: r }, labels, assignees] = await Promise.all([
    request(`/repos/${slug}`),
    pages(`/repos/${slug}/labels?per_page=100`).catch(() => []),
    pages(`/repos/${slug}/assignees?per_page=100`).catch(() => []),
  ]);
  return {
    defaultBranch: r.default_branch,
    canPush: Boolean(r.permissions?.push),
    mergeMethods: { merge: r.allow_merge_commit !== false, squash: r.allow_squash_merge !== false, rebase: r.allow_rebase_merge !== false },
    labels: labels.map((l) => l.name),
    assignees: logins(assignees),
  };
}

const text = (v, max = 65536) => String(v ?? '').slice(0, max);
const actions = {
  pullRequest: (slug, number) => pullRequestDetails(slug, number),
  issue: (slug, number) => issueDetails(slug, number),
  repoInfo: (slug) => repoInfo(slug),
  comment: async (slug, number, body) => comment((await request(`/repos/${slug}/issues/${Number(number)}/comments`, { method: 'POST', body: { body: text(body) }, accept: 'full' })).body),
  review: async (slug, number, event, body) => {
    if (!['COMMENT', 'APPROVE', 'REQUEST_CHANGES'].includes(event)) throw new Error(`Unknown review: ${event}`);
    await request(`/repos/${slug}/pulls/${Number(number)}/reviews`, { method: 'POST', body: { event, body: text(body) } });
  },
  merge: async (slug, number, { method, title, message, sha }) => {
    if (!['merge', 'squash', 'rebase'].includes(method)) throw new Error(`Unknown merge method: ${method}`);
    const body = { merge_method: method, sha: String(sha) };
    if (method !== 'rebase') Object.assign(body, { commit_title: text(title, 1024), commit_message: text(message) });
    return (await request(`/repos/${slug}/pulls/${Number(number)}/merge`, { method: 'PUT', body })).body;
  },
  setState: async (slug, number, kind, state) => {
    if (!['open', 'closed'].includes(state)) throw new Error(`Unknown state: ${state}`);
    await request(`/repos/${slug}/${kind === 'pr' ? 'pulls' : 'issues'}/${Number(number)}`, { method: 'PATCH', body: { state } });
  },
  deleteBranch: async (slug, ref) => {
    await request(`/repos/${slug}/git/refs/heads/${String(ref).split('/').map(encodeURIComponent).join('/')}`, { method: 'DELETE' });
  },
  createPullRequest: async (slug, { head, base, title, body, draft, reviewers = [], assignees = [], labels = [] }) => {
    const { body: p } = await request(`/repos/${slug}/pulls`, { method: 'POST', body: { head: text(head, 512), base: text(base, 512), title: text(title, 1024), body: text(body), draft: Boolean(draft) } });
    const list = (v) => (Array.isArray(v) ? v.map((x) => text(x, 256)).filter(Boolean) : []);
    const warnings = [];
    if (list(reviewers).length) {
      await request(`/repos/${slug}/pulls/${p.number}/requested_reviewers`, { method: 'POST', body: { reviewers: list(reviewers) } }).catch((e) => warnings.push(`Reviewers: ${e.message}`));
    }
    if (list(assignees).length || list(labels).length) {
      await request(`/repos/${slug}/issues/${p.number}`, { method: 'PATCH', body: { assignees: list(assignees), labels: list(labels) } }).catch((e) => warnings.push(`Assignees and labels: ${e.message}`));
    }
    return { number: p.number, url: p.html_url, warnings };
  },
};

// The repository's GitHub remotes, origin first, one per repository.
async function githubRemotes(repo) {
  const remotes = await git.ops.remotes(repo).catch(() => []);
  const ordered = [...remotes.filter((r) => r.name === 'origin'), ...remotes.filter((r) => r.name !== 'origin')];
  const seen = new Set();
  const out = [];
  for (const r of ordered) {
    const slug = slugOf(r.url);
    if (!slug || seen.has(slug.toLowerCase())) continue;
    seen.add(slug.toLowerCase());
    out.push({ remote: r.name, slug });
  }
  return out;
}

// Everything the two sections show. Each repository carries its own error,
// so one private fork doesn't hide the others.
async function list(repo) {
  const remotes = await githubRemotes(repo);
  if (!remotes.length) return { remotes: [], user: null, connected: false };
  const [{ token: tok }, me] = await Promise.all([token(), user()]);
  const repos = await Promise.all(remotes.map(async ({ remote, slug }) => {
    try {
      const [pulls, issues] = await Promise.all([
        pages(`/repos/${slug}/pulls?state=open&per_page=100`),
        pages(`/repos/${slug}/issues?state=open&per_page=100`),
      ]);
      return { remote, slug, url: `https://github.com/${slug}`, pulls: pulls.map(pullRequest), issues: issues.filter((i) => !i.pull_request).map(issue) };
    } catch (e) {
      return { remote, slug, url: `https://github.com/${slug}`, pulls: [], issues: [], error: e.message };
    }
  }));
  return { remotes: repos, user: me, connected: Boolean(tok) };
}

// A panel action on one of the repository's GitHub repositories.
async function call(repo, action, slug, ...args) {
  if (!Object.hasOwn(actions, action)) throw new Error(`Unknown GitHub action: ${action}`);
  const known = (await githubRemotes(repo)).some((r) => r.slug.toLowerCase() === String(slug).toLowerCase());
  if (!known) throw new Error('That repository is not one of this repository\'s GitHub remotes');
  return actions[action](slug, ...args);
}

// Pull request templates in the repository, as GitHub reads them.
function templates(repo) {
  const fs = require('node:fs');
  const path = require('node:path');
  const out = [];
  const add = (file) => {
    try { out.push({ name: path.relative(repo, file), body: fs.readFileSync(file, 'utf8') }); } catch { /* not there */ }
  };
  for (const dir of ['.github', 'docs', '']) {
    for (const name of ['pull_request_template.md', 'PULL_REQUEST_TEMPLATE.md']) add(path.join(repo, dir, name));
    const many = path.join(repo, dir, 'PULL_REQUEST_TEMPLATE');
    try { for (const f of fs.readdirSync(many)) if (f.endsWith('.md')) add(path.join(many, f)); } catch { /* none */ }
  }
  return out.filter((t, i) => out.findIndex((x) => x.name.toLowerCase() === t.name.toLowerCase()) === i);
}

// Connect to GitHub, step 1: a code for the user to enter on GitHub.
let device = null; // { code, interval, expires, cancelled }
async function oauth(path, body) {
  const res = await fetch(`${WEB}${path}`, {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'git-octa' },
    body: JSON.stringify({ client_id: CLIENT_ID, ...body }), signal: AbortSignal.timeout(15000),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok && !out.error) throw new Error(`GitHub: ${res.status}`);
  return out;
}

async function connectStart() {
  if (!CLIENT_ID) throw new Error('Browser sign-in is not set up in this build. Use a personal access token.');
  if (device) device.cancelled = true;
  const r = await oauth('/login/device/code', { scope: SCOPES });
  if (r.error) throw new Error(r.error_description || r.error);
  device = { code: r.device_code, interval: r.interval ?? 5, expires: Date.now() + (r.expires_in ?? 900) * 1000, cancelled: false };
  return { userCode: r.user_code, uri: r.verification_uri, expiresIn: r.expires_in };
}

// Step 2: wait until the user approves on GitHub, then keep the token like a
// pasted one. Resolves null when cancelled.
async function connectWait() {
  const d = device;
  if (!d) throw new Error('Start connecting first');
  const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
  while (!d.cancelled) {
    if (Date.now() > d.expires) throw new Error('The code expired. Connect again.');
    await sleep(d.interval);
    if (d.cancelled) break;
    const r = await oauth('/login/oauth/access_token', { device_code: d.code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
    if (r.access_token) {
      if (device === d) device = null;
      require('./settings').setKey('github', r.access_token);
      resetToken();
      return status();
    }
    if (r.error === 'slow_down') d.interval = r.interval ?? d.interval + 5;
    else if (r.error === 'access_denied') throw new Error('GitHub access was denied.');
    else if (r.error === 'expired_token') throw new Error('The code expired. Connect again.');
    else if (r.error !== 'authorization_pending') throw new Error(r.error_description || r.error);
  }
  return null;
}

function connectCancel() {
  if (device) device.cancelled = true;
  device = null;
}

// git asks GIT_ASKPASS for HTTPS credentials to github.com: answer with the
// token connected here. Tokens from
// the environment or the GitHub CLI are left to git's own credential setup.
// GITOCTA_GITHUB_GIT is the git host's origin in tests.
const GIT_ORIGIN = new URL(process.env.GITOCTA_GITHUB_GIT || WEB);
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
async function credential(prompt) {
  const { protocol, host } = GIT_ORIGIN;
  const user = prompt.startsWith(`Username for '${protocol}//${host}'`);
  // GitHub takes the token as the password whatever the username.
  const pass = new RegExp(`^Password for '${escape(protocol)}//[^@'/]+@${escape(host)}'`).test(prompt);
  if (!user && !pass) return null;
  const { token: tok, source } = await token();
  if (source !== 'saved' || !tok) return null;
  return user ? 'x-access-token' : tok;
}

// Preferences > Integrations: where the token comes from and whose it is.
async function status() {
  const { token: tok, source } = await token();
  const signIn = !!CLIENT_ID;
  if (!tok) return { source: null, login: null, signIn };
  try {
    const { body } = await request('/user');
    login = body.login ?? null;
    return { source, login, name: body.name ?? null, avatar: body.avatar_url ?? null, signIn };
  } catch (e) {
    return { source, login: null, error: e.message, signIn };
  }
}

module.exports = { list, call, templates, status, resetToken, slugOf, token, connectStart, connectWait, connectCancel, credential, API };
