// The GitHub providers for ../hosting.js: github.com and one GitHub
// Enterprise Server. The open pull requests and issues of each remote's
// repository, and what the panels do with them.
// github.com's token comes from Preferences > Integrations, else GITHUB_TOKEN /
// GH_TOKEN, else `gh auth token`. Without one, public repositories still
// work (60 requests an hour) but "my" filters need a login.
// "Connect to GitHub" signs in through the browser (see connectStart).
// An Enterprise Server keeps its address and a personal access token, and
// answers REST at <address>/api/v3.
// GITOCTA_GITHUB_API / GITOCTA_GITHUB_WEB point github.com at another server (tests).
const { execFile } = require('node:child_process');
const activity = require('../activity');
const { PAGE, asks, hostAndPath, httpError, serverUrl, text } = require('./shared');

const API = (process.env.GITOCTA_GITHUB_API || 'https://api.github.com').replace(/\/$/, '');
const WEB = (process.env.GITOCTA_GITHUB_WEB || 'https://github.com').replace(/\/$/, '');
// Git Octa's GitHub OAuth app (GITOCTA_GITHUB_CLIENT_ID / GITOCTA_GITHUB_CLIENT_SECRET
// override them). The client ID is public. The secret is only needed for the
// browser redirect flow, and in a desktop app it can't really be kept secret
// (the GitHub CLI ships its own the same way); without it, sign-in uses the
// device flow, which needs "Enable Device Flow" on the app.
const CLIENT_ID = 'Ov23liFVas3HMN2yjhI6';
const CLIENT_SECRET = '';
// Pull requests and issues (repo), org repos (read:org), pushing workflow
// files over HTTPS (workflow) and adding SSH keys (write:public_key).
// offline_access: an 8-hour token with a refresh token (what GitHub now
// gives new OAuth apps anyway), so the sign-in renews itself.
const SCOPES = 'repo read:org workflow write:public_key offline_access';
const GITHUB_REMOTE = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;
const SLUG = /^\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/;
const MAX_PAGES = 5;
const OAUTH_RESTRICTED = /the `([^`]+)` organization has enabled OAuth App access restrictions/i;
const OAUTH_RESTRICTIONS_DOCS = 'https://docs.github.com/articles/restricting-access-to-your-organization-s-data/';

// `enterprise`: the server comes from Preferences; else github.com.
function make({ id, label, enterprise }) {
  // The saved credentials: github.com's token string (pasted, or signed in
  // before refresh tokens) or its sign-in { kind: 'oauth', access, refresh,
  // expires }, or an Enterprise Server's { url, token } (null when not set up).
  let store = {
    get: () => require('../settings').getKey(id),
    set: (v) => require('../settings').setKey(id, v),
  };
  let cred; // undefined: not read yet
  function saved() {
    if (cred === undefined) {
      let raw = '';
      try {
        raw = store.get();
      } catch {
        /* outside Electron */
      }
      if (!enterprise) {
        cred = raw || null;
        if (raw?.startsWith('{')) {
          try {
            const c = JSON.parse(raw);
            if (c?.kind === 'oauth' && c.access && c.refresh) cred = c;
          } catch {
            /* a pasted token */
          }
        }
      } else {
        try {
          const c = JSON.parse(raw || 'null');
          cred = c?.url && c?.token ? c : null;
        } catch {
          cred = null;
        }
      }
    }
    return cred;
  }

  // The server's web address, or null.
  const web = () => (enterprise ? (saved()?.url ?? null) : WEB);
  const api = () => (enterprise ? `${web()}/api/v3` : API);

  // 'owner/name' for a remote on this server, else null.
  function slugOf(url) {
    if (!enterprise) {
      const m = GITHUB_REMOTE.exec(String(url ?? ''));
      return m ? `${m[1]}/${m[2]}` : null;
    }
    const base = web();
    const at = base && hostAndPath(url);
    if (!at) return null;
    const { hostname, port } = new URL(base);
    if (at.host !== hostname.toLowerCase() || (/^https?:$/.test(at.protocol) && at.port !== port)) return null;
    const m = SLUG.exec(at.path);
    return m ? `${m[1]}/${m[2]}` : null;
  }

  // A sign-in keeps the token and the refresh token (from the token endpoint's
  // answer), or only the token when GitHub gave no refresh token.
  const signedIn = (r) =>
    r.refresh_token
      ? {
          kind: 'oauth',
          access: r.access_token,
          refresh: r.refresh_token,
          expires: Date.now() + (r.expires_in ?? 28800) * 1000,
        }
      : r.access_token;
  const save = (next) => store.set(typeof next === 'string' ? next : JSON.stringify(next));
  const EXPIRED = `${label} sign-in expired. Connect again in Preferences > Integrations.`;

  let refreshing = null;
  // The signed-in token, refreshed when it is about to expire (or `force`).
  // Each refresh also replaces the refresh token, so the new pair is saved
  // before anything uses it, and requests in between share one refresh.
  async function access(force = false) {
    const c = saved();
    if (!force && c.expires > Date.now() + 60000) return c.access;
    refreshing ??= oauth('/login/oauth/access_token', {
      grant_type: 'refresh_token',
      refresh_token: c.refresh,
      // Only a browser sign-in's token needs it; the device flow's doesn't.
      ...(clientSecret() ? { client_secret: clientSecret() } : {}),
    })
      .then((r) => {
        if (!r.access_token) throw httpError(401, EXPIRED);
        const next = signedIn(r);
        save(next);
        cred = next;
        return typeof next === 'string' ? next : next.access;
      })
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  }

  let tokenPromise = null;
  // { token, source: 'saved' | 'env' | 'gh' | null }; an Enterprise Server's
  // is only ever 'saved'.
  function token() {
    if (!enterprise && saved()?.kind === 'oauth') return access().then((tok) => ({ token: tok, source: 'saved' }));
    tokenPromise ??= new Promise((resolve) => {
      const tok = enterprise ? saved()?.token : saved();
      if (tok) return resolve({ token: tok, source: 'saved' });
      if (enterprise) return resolve({ token: '', source: null });
      const env = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
      if (env) return resolve({ token: env.trim(), source: 'env' });
      // Apps started from the Dock don't get the shell's PATH.
      const bins = ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh'];
      const next = (i) => {
        if (i >= bins.length) return resolve({ token: '', source: null });
        execFile(bins[i], ['auth', 'token', '--hostname', 'github.com'], { timeout: 5000 }, (err, out) => {
          if (err || !out.trim()) next(i + 1);
          else resolve({ token: out.trim(), source: 'gh' });
        });
      };
      next(0);
    });
    return tokenPromise;
  }

  // After the saved token changes.
  function resetToken() {
    cred = undefined;
    tokenPromise = null;
    login = undefined;
  }
  // Tests keep the credentials in memory.
  function useStore(s) {
    store = s;
    resetToken();
  }
  const NOT_CONNECTED = `Connect ${label} in Preferences > Integrations to do this.`;

  // `accept: 'full'` also returns GitHub's rendered HTML for bodies.
  async function request(path, { method = 'GET', body, accept, retry = true } = {}) {
    if (enterprise && !saved()) throw new Error(`Set up ${label} in Preferences > Integrations.`);
    const headers = {
      Accept: accept === 'full' ? 'application/vnd.github.full+json' : 'application/vnd.github+json',
      'User-Agent': 'git-octa',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    const { token: tok, source } = await token();
    if (tok) headers.Authorization = `Bearer ${tok}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await activity.request(path.startsWith('http') ? path : `${api()}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    // GitHub can turn down a token before it expires: refresh, then try once more.
    if (res.status === 401 && retry && !enterprise && saved()?.kind === 'oauth') {
      await access(true);
      return request(path, { method, body, accept, retry: false });
    }
    if (res.ok) {
      const text = await res.text();
      return {
        body: text ? JSON.parse(text) : null,
        next: /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') ?? '')?.[1],
      };
    }
    const fail = (msg) => httpError(res.status, msg);
    if (method !== 'GET' && (res.status === 403 || res.status === 404) && !tok) throw fail(NOT_CONNECTED);
    if (method !== 'GET' && res.status === 405) {
      const detail = await res
        .json()
        .then((b) => b?.message)
        .catch(() => '');
      throw fail(detail || 'GitHub refused the request.');
    }
    if (res.status === 422) {
      const b = await res.json().catch(() => ({}));
      throw fail(
        [b.message, ...(b.errors ?? []).map((e) => (typeof e === 'string' ? e : (e.message ?? e.code)))]
          .filter(Boolean)
          .join(': ') || 'GitHub rejected the request.',
      );
    }
    if (res.status === 401) throw fail(`${label} rejected the token. Update it in Preferences > Integrations.`);
    if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
      throw fail(
        tok
          ? 'GitHub API rate limit reached. Try again later.'
          : `GitHub API rate limit reached. Connect ${label} in Preferences > Integrations for a higher limit.`,
      );
    }
    if (res.status === 404)
      throw fail(
        tok
          ? `Repository not found on ${label}, or the token cannot read it.`
          : `Repository not found. If it is private, connect ${label} in Preferences > Integrations.`,
      );
    const b = await res.json().catch(() => null);
    const org = res.status === 403 && OAUTH_RESTRICTED.exec(b?.message ?? '')?.[1];
    if (org) throw restricted(fail, org, source, b.documentation_url);
    throw fail(`GitHub: ${res.status}${b?.message ? ` ${b.message}` : ''}`);
  }

  // An organization with OAuth App access restrictions that hasn't approved
  // the app the token came from. Git Octa's own sign-in links to the page
  // where its user asks the organization for access.
  function restricted(fail, org, source, docs) {
    if (source === 'saved' && !enterprise) {
      const e = fail(
        `The ${org} organization has not approved Git Octa. Request access, then an owner of ${org} approves it.`,
      );
      e.link = { label: `Request access to ${org}`, url: `${WEB}/settings/connections/applications/${clientId()}` };
      return e;
    }
    const behind = { gh: 'the GitHub CLI token', env: 'GITHUB_TOKEN / GH_TOKEN' }[source] ?? 'this token';
    const e = fail(`The ${org} organization has not approved the app behind ${behind}.`);
    e.link = { label: 'How organizations approve apps', url: docs || OAUTH_RESTRICTIONS_DOCS };
    return e;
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
    // A sign-in that can't be refreshed shows its error on the lists instead.
    const tok = await token().then(
      (t) => t.token,
      () => '',
    );
    if (!tok) return null;
    login = await request('/user')
      .then(({ body }) => body.login ?? null)
      .catch(() => undefined);
    return login ?? null;
  }

  const logins = (list) => (list ?? []).map((u) => u?.login).filter(Boolean);
  // An Enterprise Server's pictures are on its own host, which the renderer's
  // content security policy doesn't allow.
  const avatar = (u) => (enterprise ? null : (u?.avatar_url ?? null));

  function pullRequest(p) {
    return {
      number: p.number,
      title: p.title,
      url: p.html_url,
      author: p.user?.login ?? null,
      avatar: avatar(p.user),
      assignees: logins(p.assignees),
      reviewers: logins(p.requested_reviewers),
      labels: (p.labels ?? []).map((l) => l.name),
      draft: Boolean(p.draft),
      head: {
        ref: p.head?.ref,
        sha: p.head?.sha,
        repo: p.head?.repo?.full_name ?? null,
        owner: p.head?.repo?.owner?.login ?? p.head?.user?.login ?? null,
        cloneUrl: p.head?.repo?.clone_url ?? null,
      },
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

  const person = (u) => (u ? { login: u.login, avatar: avatar(u) } : null);
  const comment = (c) => ({
    id: c.id,
    user: person(c.user),
    body: c.body ?? '',
    html: c.body_html ?? null,
    created: c.created_at,
  });

  // Check runs and commit statuses as one list: success, failure or pending.
  async function checks(slug, ref) {
    const [runs, status] = await Promise.all([
      request(`/repos/${slug}/commits/${ref}/check-runs?per_page=100`)
        .then(({ body }) => body.check_runs ?? [])
        .catch(() => []),
      request(`/repos/${slug}/commits/${ref}/status`)
        .then(({ body }) => body.statuses ?? [])
        .catch(() => []),
    ]);
    const runState = (r) =>
      r.status !== 'completed'
        ? 'pending'
        : ['success', 'neutral', 'skipped'].includes(r.conclusion)
          ? 'success'
          : 'failure';
    return [
      ...runs.map((r) => ({ name: r.name, state: runState(r), url: r.html_url })),
      ...status.map((st) => ({
        name: st.context,
        state: st.state === 'error' ? 'failure' : st.state,
        url: st.target_url,
      })),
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
      reviews: reviews
        .filter((r) => r.state !== 'PENDING' || r.body)
        .map((r) => ({ ...comment({ ...r, created_at: r.submitted_at }), state: r.state })),
      comments: comments.map(comment),
      files: files.map((f) => ({
        path: f.filename,
        orig: f.previous_filename ?? null,
        status: f.status,
        additions: f.additions,
        deletions: f.deletions,
      })),
      checks: await checks(slug, p.head?.sha),
    };
  }

  async function issueDetails(slug, number) {
    const n = Number(number);
    const [{ body: i }, comments] = await Promise.all([
      request(`/repos/${slug}/issues/${n}`, { accept: 'full' }),
      pages(`/repos/${slug}/issues/${n}/comments?per_page=100`, { accept: 'full' }),
    ]);
    return {
      ...issue(i),
      state: i.state,
      stateReason: i.state_reason ?? null,
      body: i.body ?? '',
      html: i.body_html ?? null,
      comments: comments.map(comment),
    };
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
      mergeMethods: {
        merge: r.allow_merge_commit !== false,
        squash: r.allow_squash_merge !== false,
        rebase: r.allow_rebase_merge !== false,
      },
      labels: labels.map((l) => l.name),
      assignees: logins(assignees),
    };
  }

  // Each takes the remote's { slug } first.
  const actions = {
    pullRequest: ({ slug }, number) => pullRequestDetails(slug, number),
    issue: ({ slug }, number) => issueDetails(slug, number),
    repoInfo: ({ slug }) => repoInfo(slug),
    // Pull requests take their comments as issue comments.
    comment: async ({ slug }, number, body) =>
      comment(
        (
          await request(`/repos/${slug}/issues/${Number(number)}/comments`, {
            method: 'POST',
            body: { body: text(body) },
            accept: 'full',
          })
        ).body,
      ),
    review: async ({ slug }, number, event, body) => {
      if (!['COMMENT', 'APPROVE', 'REQUEST_CHANGES'].includes(event)) throw new Error(`Unknown review: ${event}`);
      await request(`/repos/${slug}/pulls/${Number(number)}/reviews`, {
        method: 'POST',
        body: { event, body: text(body) },
      });
    },
    merge: async ({ slug }, number, { method, title, message, sha }) => {
      if (!['merge', 'squash', 'rebase'].includes(method)) throw new Error(`Unknown merge method: ${method}`);
      const body = { merge_method: method, sha: String(sha) };
      if (method !== 'rebase') Object.assign(body, { commit_title: text(title, 1024), commit_message: text(message) });
      return (await request(`/repos/${slug}/pulls/${Number(number)}/merge`, { method: 'PUT', body })).body;
    },
    setState: async ({ slug }, number, kind, state) => {
      if (!['open', 'closed'].includes(state)) throw new Error(`Unknown state: ${state}`);
      await request(`/repos/${slug}/${kind === 'pr' ? 'pulls' : 'issues'}/${Number(number)}`, {
        method: 'PATCH',
        body: { state },
      });
    },
    deleteBranch: async ({ slug }, ref) => {
      await request(`/repos/${slug}/git/refs/heads/${String(ref).split('/').map(encodeURIComponent).join('/')}`, {
        method: 'DELETE',
      });
    },
    createPullRequest: async (
      { slug },
      { head, base, title, body, draft, reviewers = [], assignees = [], labels = [] },
    ) => {
      const { body: p } = await request(`/repos/${slug}/pulls`, {
        method: 'POST',
        body: {
          head: text(head, 512),
          base: text(base, 512),
          title: text(title, 1024),
          body: text(body),
          draft: Boolean(draft),
        },
      });
      const list = (v) => (Array.isArray(v) ? v.map((x) => text(x, 256)).filter(Boolean) : []);
      const warnings = [];
      if (list(reviewers).length) {
        await request(`/repos/${slug}/pulls/${p.number}/requested_reviewers`, {
          method: 'POST',
          body: { reviewers: list(reviewers) },
        }).catch((e) => warnings.push(`Reviewers: ${e.message}`));
      }
      if (list(assignees).length || list(labels).length) {
        await request(`/repos/${slug}/issues/${p.number}`, {
          method: 'PATCH',
          body: { assignees: list(assignees), labels: list(labels) },
        }).catch((e) => warnings.push(`Assignees and labels: ${e.message}`));
      }
      return { number: p.number, url: p.html_url, warnings };
    },
  };

  // The open pull requests and issues of one repository.
  async function lists(slug) {
    const [pulls, issues] = await Promise.all([
      pages(`/repos/${slug}/pulls?state=open&per_page=100`),
      pages(`/repos/${slug}/issues?state=open&per_page=100`),
    ]);
    return { pulls: pulls.map(pullRequest), issues: issues.filter((i) => !i.pull_request).map(issue) };
  }

  const webUrl = (slug) => (enterprise ? `${web()}/${slug}` : `https://github.com/${slug}`);
  // Web pages the panels link to; {n}, {base}, {head} and {branch} are filled in there.
  const links = (slug) => ({
    pull: `${webUrl(slug)}/pull/{n}`,
    files: `${webUrl(slug)}/pull/{n}/files`,
    compare: `${webUrl(slug)}/compare/{base}...{head}?expand=1`,
    issue: `${webUrl(slug)}/issues/{n}`,
    newIssue: `${webUrl(slug)}/issues/new`,
  });
  // What the panels offer for its repositories.
  const FEATURES = { issues: true, labels: true, assignees: true, reopen: true, draft: true, lineStats: true };
  // Signed in, even when the sign-in has expired (its requests say so).
  const connected = async () => (!enterprise && saved()?.kind === 'oauth') || Boolean((await token()).token);

  // Preferences > Integrations: github.com takes a pasted token, an Enterprise
  // Server { url, token }. '' disconnects.
  function setToken(value) {
    if (!enterprise || !value) store.set(enterprise ? '' : String(value ?? ''));
    else {
      const url = serverUrl(value.url, 'https://github.example.com');
      const tok = text(value.token, 4096).trim();
      if (!tok) throw new Error('Paste a GitHub personal access token');
      // The server lives at its host's root; /api/v3 is added for REST.
      store.set(JSON.stringify({ url: url.origin, token: tok }));
    }
    resetToken();
    return status();
  }

  // The Init form's .gitignore and license templates, from GitHub's public
  // API (the same ones github.com offers for a new repository).
  async function initTemplates() {
    const [gitignore, licenses] = await Promise.all([
      request('/gitignore/templates'),
      request('/licenses?per_page=100'),
    ]);
    return {
      gitignore: (gitignore.body ?? []).filter((n) => typeof n === 'string'),
      licenses: (licenses.body ?? []).map((l) => ({ key: l.key, name: l.name })).filter((l) => l.key),
    };
  }

  const TEMPLATE_NAME = /^[\w.+-]{1,100}$/;
  // The texts of the chosen templates (either may be empty).
  async function templateTexts({ gitignore, license } = {}) {
    if (gitignore && !TEMPLATE_NAME.test(gitignore)) throw new Error('Invalid .gitignore template');
    if (license && !TEMPLATE_NAME.test(license)) throw new Error('Invalid license');
    const [g, l] = await Promise.all([
      gitignore ? request(`/gitignore/templates/${encodeURIComponent(gitignore)}`) : null,
      license ? request(`/licenses/${encodeURIComponent(license)}`) : null,
    ]);
    return { gitignore: g?.body?.source ?? '', license: l?.body?.body ?? '' };
  }

  // Where a new GitHub repository can go: the signed-in user and their organizations.
  async function accounts() {
    const { token: tok } = await token();
    if (!tok) return { login: null, owners: [] };
    const [me, orgs] = await Promise.all([user(), pages('/user/orgs?per_page=100').catch(() => [])]);
    if (!me) return { login: null, owners: [] };
    return {
      login: me,
      owners: [me, ...orgs.map((o) => o.login).filter(Boolean)].map((id) => ({ id, name: id })),
    };
  }

  // The Clone dialog: repositories the connected account can read (its own,
  // collaborations and its organizations'), most recently updated first.
  async function repos() {
    if (!(await token()).token) throw new Error(NOT_CONNECTED);
    const list = await pages('/user/repos?per_page=100&sort=updated');
    return list.map((r) => ({
      slug: r.full_name,
      description: r.description ?? '',
      private: Boolean(r.private),
      https: r.clone_url,
      ssh: r.ssh_url ?? null,
      updated: r.updated_at ?? null,
    }));
  }

  // Preferences > SSH: the public key on the connected account. Needs the
  // write:public_key scope, which Connect to GitHub asks for.
  async function addSshKey({ key, title }) {
    if (!(await token()).token) throw new Error(NOT_CONNECTED);
    try {
      await request('/user/keys', { method: 'POST', body: { title: text(title, 256), key: text(key, 16384) } });
    } catch (e) {
      if (e.status === 403 || e.status === 404)
        throw new Error(`The ${label} token cannot add SSH keys. It needs the write:public_key scope.`, { cause: e });
      throw e;
    }
  }

  // A new, empty repository on GitHub for `owner` (the user or an organization).
  async function createRepo({ owner, name, description, private: priv } = {}) {
    if (!/^[\w.-]{1,100}$/.test(String(name ?? '')) || /^\.+$/.test(name))
      throw new Error('Repository names may use letters, digits, ".", "-" and "_"');
    const me = await user();
    if (!me) throw new Error(NOT_CONNECTED);
    const path = !owner || owner === me ? '/user/repos' : `/orgs/${encodeURIComponent(owner)}/repos`;
    const { body } = await request(path, {
      method: 'POST',
      body: { name, description: String(description ?? '').slice(0, 350), private: Boolean(priv) },
    });
    return { url: body.html_url, cloneUrl: body.clone_url, slug: body.full_name };
  }

  // Connect to GitHub. With a client secret, the
  // browser asks the user to authorize and GitHub sends it back to Git Octa
  // (a one-off server on 127.0.0.1, with PKCE). GitHub still wants the secret
  // for that exchange, so without one it falls back to the device flow: enter a
  // code on GitHub while Git Octa waits.
  let pending = null; // { kind: 'browser' | 'device', cancel(), wait() }
  const clientId = () => process.env.GITOCTA_GITHUB_CLIENT_ID ?? CLIENT_ID;
  const clientSecret = () => process.env.GITOCTA_GITHUB_CLIENT_SECRET ?? CLIENT_SECRET;

  async function oauth(path, body) {
    const res = await activity.request(`${WEB}${path}`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'git-octa' },
      body: JSON.stringify({ client_id: clientId(), ...body }),
      signal: AbortSignal.timeout(15000),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok && !out.error) throw new Error(`GitHub: ${res.status}`);
    return out;
  }

  function browserFlow() {
    const http = require('node:http');
    const crypto = require('node:crypto');
    const b64 = (buf) => buf.toString('base64url');
    const state = b64(crypto.randomBytes(16));
    const verifier = b64(crypto.randomBytes(32));
    const challenge = b64(crypto.createHash('sha256').update(verifier).digest());
    let settle;
    const result = new Promise((resolve, reject) => {
      settle = { resolve, reject };
    });
    result.catch(() => {});
    const server = http.createServer((req, res) => {
      // A one-off server, like loopbackSignIn's: keep no socket alive past it.
      res.setHeader('Connection', 'close');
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
        res.end(PAGE('Not connected', 'GitHub access was not granted. You can close this tab.'));
        return settle.reject(
          new Error(
            url.searchParams.get('error') === 'access_denied'
              ? 'GitHub access was denied.'
              : url.searchParams.get('error_description') || 'GitHub did not authorize Git Octa.',
          ),
        );
      }
      res.end(PAGE('Git Octa is connected to GitHub', 'You can close this tab and go back to Git Octa.'));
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
    const timer = setTimeout(
      () => settle.reject(new Error('GitHub sign-in timed out. Connect again.')),
      10 * 60 * 1000,
    );
    return new Promise((resolve, reject) => {
      server.once('error', reject).listen(0, '127.0.0.1', () => {
        const redirect = `http://127.0.0.1:${server.address().port}/callback`;
        const uri = `${WEB}/login/oauth/authorize?${new URLSearchParams({ client_id: clientId(), redirect_uri: redirect, scope: SCOPES, state, code_challenge: challenge, code_challenge_method: 'S256', allow_signup: 'true' })}`;
        let cancelled = false;
        resolve({
          kind: 'browser',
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
              const r = await oauth('/login/oauth/access_token', {
                client_secret: clientSecret(),
                code,
                redirect_uri: redirect,
                code_verifier: verifier,
              });
              if (!r.access_token) throw new Error(r.error_description || r.error || 'GitHub did not return a token.');
              return signedIn(r);
            } finally {
              clearTimeout(timer);
              close();
            }
          },
        });
      });
    });
  }

  async function deviceFlow() {
    const r = await oauth('/login/device/code', { scope: SCOPES });
    if (r.error) throw new Error(r.error_description || r.error);
    const d = { interval: r.interval ?? 5, expires: Date.now() + (r.expires_in ?? 900) * 1000, cancelled: false };
    const sleep = (sec) => new Promise((done) => setTimeout(done, sec * 1000));
    return {
      kind: 'device',
      start: { mode: 'device', userCode: r.user_code, uri: r.verification_uri, expiresIn: r.expires_in },
      cancel() {
        d.cancelled = true;
      },
      async wait() {
        while (!d.cancelled) {
          if (Date.now() > d.expires) throw new Error('The code expired. Connect again.');
          await sleep(d.interval);
          if (d.cancelled) break;
          const t = await oauth('/login/oauth/access_token', {
            device_code: r.device_code,
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          });
          if (t.access_token) return signedIn(t);
          if (t.error === 'slow_down') d.interval = t.interval ?? d.interval + 5;
          else if (t.error === 'access_denied') throw new Error('GitHub access was denied.');
          else if (t.error === 'expired_token') throw new Error('The code expired. Connect again.');
          else if (t.error !== 'authorization_pending') throw new Error(t.error_description || t.error);
        }
        return null;
      },
    };
  }

  // Step 1: { mode: 'browser', uri } to open, or { mode: 'device', userCode, uri }.
  async function connectStart() {
    if (!clientId()) throw new Error('Browser sign-in is not set up in this build. Use a personal access token.');
    pending?.cancel();
    pending = clientSecret() ? await browserFlow() : await deviceFlow();
    return pending.start;
  }

  // Step 2: wait for GitHub, then keep the sign-in. Resolves null when
  // cancelled. `keep` stores it (the secrets store by default).
  async function connectWait(keep = save) {
    const p = pending;
    if (!p) throw new Error('Start connecting first');
    try {
      const tok = await p.wait();
      if (!tok) return null;
      keep(tok);
      resetToken();
      return status();
    } finally {
      if (pending === p) pending = null;
    }
  }

  function connectCancel() {
    pending?.cancel();
  }

  // The server's git origin. GITOCTA_GITHUB_GIT is github.com's in tests.
  const gitWeb = () => (enterprise ? web() : process.env.GITOCTA_GITHUB_GIT || WEB);
  // While a token is saved here, git skips its own credential helpers for the
  // server (git/run.js), so the connected account is the one git uses.
  const gitOrigin = () => (saved() ? gitWeb() : null);

  // git asks GIT_ASKPASS for HTTPS credentials to the server: answer with the
  // token connected here. Tokens from
  // the environment or the GitHub CLI are left to git's own credential setup.
  async function credential(prompt) {
    const origin = gitWeb();
    // GitHub takes the token as the password whatever the username.
    const which = origin && asks(prompt, origin);
    if (!which) return null;
    const { token: tok, source } = await token();
    if (source !== 'saved' || !tok) return null;
    return which === 'user' ? 'x-access-token' : tok;
  }

  // Preferences > Integrations: where the token comes from and whose it is.
  async function status() {
    const signIn = !enterprise && !!clientId();
    const url = enterprise ? web() : undefined;
    const failed = (e, source) => {
      // A token GitHub turned down: signing in again is the way back.
      const reconnect = e.status === 401 && source === 'saved';
      return { source, url, login: null, error: e.message, signIn, ...(reconnect ? { reconnect } : {}) };
    };
    let tok, source;
    try {
      ({ token: tok, source } = await token());
    } catch (e) {
      return failed(e, 'saved'); // the sign-in could not be refreshed
    }
    if (!tok) return { source: null, login: null, signIn };
    try {
      const { body } = await request('/user');
      login = body.login ?? null;
      return { source, url, login, name: body.name ?? null, avatar: avatar(body), signIn };
    } catch (e) {
      return failed(e, source);
    }
  }

  return {
    id,
    name: 'GitHub',
    label,
    slugOf,
    webUrl,
    links,
    features: () => FEATURES,
    lists,
    user,
    connected,
    actions,
    accounts,
    createRepo,
    repos,
    addSshKey,
    status,
    setToken,
    resetToken,
    token,
    credential,
    gitOrigin,
    useStore,
    // github.com only: its public templates for the Init form, and browser sign-in.
    ...(enterprise ? {} : { initTemplates, templateTexts, connectStart, connectWait, connectCancel }),
  };
}

// Pull request templates in the repository, as GitHub reads them.
function templates(repo) {
  const fs = require('node:fs');
  const path = require('node:path');
  const out = [];
  const add = (file) => {
    try {
      // A repository path, with / on Windows too.
      const name = path.relative(repo, file).split(path.sep).join('/');
      out.push({ name, body: fs.readFileSync(file, 'utf8') });
    } catch {
      /* not there */
    }
  };
  for (const dir of ['.github', 'docs', '']) {
    for (const name of ['pull_request_template.md', 'PULL_REQUEST_TEMPLATE.md']) add(path.join(repo, dir, name));
    const many = path.join(repo, dir, 'PULL_REQUEST_TEMPLATE');
    try {
      for (const f of fs.readdirSync(many)) if (f.endsWith('.md')) add(path.join(many, f));
    } catch {
      /* none */
    }
  }
  return out.filter((t, i) => out.findIndex((x) => x.name.toLowerCase() === t.name.toLowerCase()) === i);
}

const github = make({ id: 'github', label: 'GitHub' });
module.exports = {
  ...github,
  templates,
  API,
  githubEnterprise: make({ id: 'github-es', label: 'GitHub Enterprise Server', enterprise: true }),
};
