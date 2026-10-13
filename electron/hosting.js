// Pull requests and issues from GitHub for the left panel's Pull Requests and
// GitHub Issues sections: the
// open pull requests and issues of each github.com remote's repository.
// The token comes from Preferences > Integrations, else GITHUB_TOKEN /
// GH_TOKEN, else `gh auth token`. Without one, public repositories still
// work (60 requests an hour) but "my" filters need a login.
// GITOCTA_GITHUB_API points the client at another server (tests).
const { execFile } = require('node:child_process');
const git = require('./git');

const API = (process.env.GITOCTA_GITHUB_API || 'https://api.github.com').replace(/\/$/, '');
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

async function request(path) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'git-octa', 'X-GitHub-Api-Version': '2022-11-28' };
  const { token: tok } = await token();
  if (tok) headers.Authorization = `Bearer ${tok}`;
  const res = await fetch(path.startsWith('http') ? path : `${API}${path}`, { headers, signal: AbortSignal.timeout(15000) });
  if (res.ok) return { body: await res.json(), next: /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') ?? '')?.[1] };
  if (res.status === 401) throw new Error('GitHub rejected the token. Update it in Preferences > Integrations.');
  if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
    throw new Error(tok ? 'GitHub API rate limit reached. Try again later.' : 'GitHub API rate limit reached. Connect GitHub in Preferences > Integrations for a higher limit.');
  }
  if (res.status === 404) throw new Error(tok ? 'Repository not found on GitHub, or the token cannot read it.' : 'Repository not found. If it is private, connect GitHub in Preferences > Integrations.');
  const detail = await res.json().then((b) => b?.message).catch(() => '');
  throw new Error(`GitHub: ${res.status}${detail ? ` ${detail}` : ''}`);
}

async function pages(path) {
  const out = [];
  let url = path;
  for (let i = 0; url && i < MAX_PAGES; i++) {
    const { body, next } = await request(url);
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

// Preferences > Integrations: where the token comes from and whose it is.
async function status() {
  const { token: tok, source } = await token();
  if (!tok) return { source: null, login: null };
  try {
    const { body } = await request('/user');
    login = body.login ?? null;
    return { source, login };
  } catch (e) {
    return { source, login: null, error: e.message };
  }
}

module.exports = { list, status, resetToken, slugOf, token, API };
