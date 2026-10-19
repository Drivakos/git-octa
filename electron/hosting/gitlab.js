// The GitLab providers for ../hosting.js: gitlab.com and one GitLab
// Self-Managed server. Merge requests fill the Pull Requests section and the
// project's issues the Issues section; both use GitLab's REST API (v4).
// gitlab.com keeps either a personal access token or an OAuth login from
// "Connect to GitLab" (browser sign-in with PKCE; access tokens last two hours
// and are refreshed here). A Self-Managed server keeps its address and a
// personal access token. git over HTTPS takes the username "oauth2" and the
// token as the password, for both kinds.
// GITOCTA_GITLAB_WEB / _API / _GIT point gitlab.com at another server (tests).
const activity = require('../activity');
const { asks, hostAndPath, httpError, loopbackSignIn, pkce, text } = require('./shared');

const MAX_PAGES = 5;
// Personal access tokens and OAuth logins both need the api scope: it is the
// only one that writes merge requests, issues and SSH keys.
const SCOPES = 'api';
// Statuses GitLab is still working out; the panel shows no verdict yet.
const CHECKING = new Set(['checking', 'unchecked', 'preparing', 'approvals_syncing']);
// Why a merge request can't be merged yet, by detailed_merge_status. Drafts
// and closed ones show as such already.
const BLOCKERS = {
  not_approved: 'It needs approval.',
  ci_must_pass: 'The pipeline must succeed first.',
  ci_still_running: 'The pipeline is still running.',
  discussions_not_resolved: 'All threads must be resolved.',
  need_rebase: 'The source branch must be rebased onto the target branch.',
  blocked_status: 'Another merge request blocks it.',
  external_status_checks: 'External status checks must pass.',
  jira_association_missing: 'The title or description must name a Jira issue.',
  requested_changes: 'A reviewer asked for changes.',
  security_policy_violations: 'A security policy blocks it.',
};
const PIPELINE = {
  success: 'success',
  skipped: 'success',
  manual: 'pending',
  failed: 'failure',
  canceled: 'failure',
};

// `selfManaged`: the server comes from Preferences; else gitlab.com.
function make({ id, label, selfManaged }) {
  // --- Server and credentials -----------------------------------------------

  // gitlab.com: { kind: 'token', token } or { kind: 'oauth', access, refresh, expires }.
  // Self-Managed: { kind: 'token', url, token }. Or null.
  let cred;
  let me; // undefined: not asked yet
  let store = {
    get: () => require('../settings').getKey(id),
    set: (v) => require('../settings').setKey(id, v),
  };
  function saved() {
    if (cred === undefined) {
      try {
        const c = JSON.parse(store.get() || 'null');
        cred = c?.token || c?.access ? c : null;
        if (selfManaged && !cred?.url) cred = null;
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
  function resetToken() {
    cred = undefined;
    me = undefined;
  }

  const CLOUD_WEB = (process.env.GITOCTA_GITLAB_WEB || 'https://gitlab.com').replace(/\/$/, '');
  // The server's web address (with any relative URL root), or null.
  const web = () => (selfManaged ? (saved()?.url ?? null) : CLOUD_WEB);
  const api = () =>
    selfManaged ? `${web()}/api/v4` : (process.env.GITOCTA_GITLAB_API || `${CLOUD_WEB}/api/v4`).replace(/\/$/, '');
  const gitOrigin = () => (selfManaged ? web() : process.env.GITOCTA_GITLAB_GIT || CLOUD_WEB);

  // --- Remotes ----------------------------------------------------------------

  // 'group/subgroup/project' for a remote on this server, else null.
  function slugOf(url) {
    const base = web();
    if (!base) return null;
    const at = hostAndPath(url);
    if (!at) return null;
    const { hostname, pathname, port } = new URL(base);
    const https = /^https?:$/.test(at.protocol);
    const ours = at.host === hostname.toLowerCase() && (!https || at.port === port);
    if (!ours && !(!selfManaged && at.host === 'gitlab.com')) return null;
    let path = at.path;
    // HTTPS paths start with the server's relative URL root; SSH paths don't.
    const root = pathname.replace(/\/+$/, '');
    if (https && ours && root) {
      if (!path.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return null;
      path = path.slice(root.length);
    }
    const slug = path
      .replace(/^\/+/, '')
      .replace(/\/+$/, '')
      .replace(/\.git$/, '');
    return /^[\w.-]+(?:\/[\w.-]+)+$/.test(slug) && !slug.split('/').includes('-') ? slug : null;
  }
  const webUrl = (slug) => `${web()}/${slug}`;
  const project = (slug) => `/projects/${encodeURIComponent(slug)}`;

  // --- OAuth (gitlab.com) -------------------------------------------------------

  // Git Octa ships no GitLab OAuth application yet: set GITOCTA_GITLAB_CLIENT_ID
  // to one registered (non-confidential) with the redirect URI
  // http://127.0.0.1:<CALLBACK_PORT>/callback and the api scope.
  const CLIENT_ID = '';
  const CALLBACK_PORT = Number(process.env.GITOCTA_GITLAB_CALLBACK_PORT) || 47291;
  const clientId = () => (selfManaged ? '' : (process.env.GITOCTA_GITLAB_CLIENT_ID ?? CLIENT_ID));

  async function oauth(body) {
    const res = await activity.request(`${CLOUD_WEB}/oauth/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': 'git-octa',
      },
      body: new URLSearchParams({ client_id: clientId(), ...body }).toString(),
      signal: AbortSignal.timeout(15000),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.access_token)
      throw new Error(out.error_description || out.error || `GitLab sign-in failed (${res.status})`);
    return {
      kind: 'oauth',
      access: out.access_token,
      refresh: out.refresh_token ?? body.refresh_token ?? '',
      expires: Date.now() + (out.expires_in ?? 7200) * 1000,
    };
  }

  let refreshing = null;
  // A current access token: the personal one, or the OAuth one refreshed
  // when it is about to expire (or `force`).
  async function accessToken(force = false) {
    const c = saved();
    if (!c) return null;
    if (c.kind !== 'oauth') return c.token;
    if (!force && c.expires > Date.now() + 60000) return c.access;
    refreshing ??= oauth({ grant_type: 'refresh_token', refresh_token: c.refresh })
      .then((next) => {
        save(next);
        return next.access;
      })
      .catch(() => {
        throw new Error('The GitLab login expired. Connect again in Preferences > Integrations.');
      })
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  }

  let pending = null;
  async function connectStart() {
    if (!clientId()) throw new Error('Browser sign-in is not set up in this build. Use a personal access token.');
    pending?.cancel();
    pending = null;
    const { verifier, challenge } = pkce();
    pending = await loopbackSignIn({
      port: CALLBACK_PORT,
      service: 'GitLab',
      uri: (redirect, state) =>
        `${CLOUD_WEB}/oauth/authorize?${new URLSearchParams({ client_id: clientId(), redirect_uri: redirect, response_type: 'code', scope: SCOPES, state, code_challenge: challenge, code_challenge_method: 'S256' })}`,
      exchange: (code, redirect) =>
        oauth({ grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier }),
    });
    return pending.start;
  }
  // Waits for GitLab, keeps the login, and resolves the new status (null when cancelled).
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
  const connectCancel = () => pending?.cancel();

  // --- REST -------------------------------------------------------------------

  // GitLab's error bodies: { message } (a string, a list, or field: [errors]) or { error }.
  const detailOf = (b) => {
    const m = b?.message ?? b?.error_description ?? b?.error;
    if (!m) return '';
    if (typeof m === 'string') return m;
    if (Array.isArray(m)) return m.join(' ');
    return Object.entries(m)
      .map(([k, v]) => `${k} ${[].concat(v).join(', ')}`)
      .join('; ');
  };

  async function request(path, { method = 'GET', body, retry = true } = {}) {
    if (selfManaged && !saved()) throw new Error(`Set up ${label} in Preferences > Integrations.`);
    const headers = { Accept: 'application/json', 'User-Agent': 'git-octa' };
    const tok = await accessToken();
    if (tok) headers.Authorization = `Bearer ${tok}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await activity.request(path.startsWith('http') ? path : `${api()}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    if (res.status === 401 && retry && saved()?.kind === 'oauth') {
      await accessToken(true);
      return request(path, { method, body, retry: false });
    }
    if (res.ok) {
      const raw = await res.text();
      return {
        body: raw ? JSON.parse(raw) : null,
        next: /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') ?? '')?.[1],
      };
    }
    const detail = await res
      .json()
      .then(detailOf)
      .catch(() => '');
    const fail = (msg) => httpError(res.status, msg);
    if (res.status === 401)
      throw fail(
        tok
          ? 'GitLab rejected the token. Update it in Preferences > Integrations.'
          : 'Connect GitLab in Preferences > Integrations to do this.',
      );
    if (res.status === 403)
      throw fail(
        tok
          ? `GitLab did not allow this${detail && detail !== '403 Forbidden' ? `: ${detail}` : '. Check the token’s api scope.'}`
          : 'Connect GitLab in Preferences > Integrations to do this.',
      );
    if (res.status === 404 && method === 'GET')
      throw fail(
        tok
          ? 'Project not found on GitLab, or the token cannot read it.'
          : 'Project not found. If it is private, connect GitLab in Preferences > Integrations.',
      );
    if (res.status === 429) throw fail('GitLab API rate limit reached. Try again later.');
    throw fail(detail || `GitLab: ${res.status}`);
  }

  // Offset pagination: the next page's URL is in the Link header.
  async function pages(path) {
    const out = [];
    let url = path;
    for (let i = 0; url && i < MAX_PAGES; i++) {
      const { body, next } = await request(url);
      out.push(...(Array.isArray(body) ? body : []));
      url = next;
    }
    return out;
  }

  async function user() {
    if (me !== undefined) return me;
    if (!saved()) return (me = null);
    me = await request('/user')
      .then(({ body }) => body?.username ?? null)
      .catch(() => undefined);
    return me ?? null;
  }

  // --- Shapes the panels use ----------------------------------------------------

  const login = (u) => u?.username ?? null;
  const logins = (list) => (list ?? []).map(login).filter(Boolean);
  // Only pictures the renderer's content security policy allows.
  const AVATAR_HOSTS = /^https:\/\/(?:[\w-]+\.)*(?:gitlab\.com|gravatar\.com)\//i;
  const avatar = (u) => (u?.avatar_url && AVATAR_HOSTS.test(u.avatar_url) ? u.avatar_url : null);
  const person = (u) => (u ? { login: login(u), avatar: avatar(u) } : null);
  const note = (n) => ({ id: n.id, user: person(n.author), body: n.body ?? '', html: null, created: n.created_at });

  // `sources`: forked source projects by id, { slug, cloneUrl }.
  function pullRequest(m, slug, sources = new Map()) {
    const src = m.source_project_id !== m.target_project_id ? sources.get(m.source_project_id) : null;
    const from = src?.slug ?? slug;
    return {
      number: m.iid,
      title: m.title,
      url: m.web_url ?? `${webUrl(slug)}/-/merge_requests/${m.iid}`,
      author: login(m.author),
      avatar: avatar(m.author),
      assignees: logins(m.assignees),
      reviewers: logins(m.reviewers),
      labels: (m.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name)).filter(Boolean),
      draft: Boolean(m.draft ?? m.work_in_progress),
      head: {
        ref: m.source_branch,
        sha: m.diff_refs?.head_sha ?? m.sha ?? null,
        repo: from,
        owner: from.split('/')[0],
        cloneUrl: src?.cloneUrl ?? null,
      },
      base: { ref: m.target_branch, sha: m.diff_refs?.base_sha ?? null, repo: slug },
      created: m.created_at,
      updated: m.updated_at,
    };
  }

  function issue(i) {
    return {
      number: i.iid,
      title: i.title,
      url: i.web_url,
      author: login(i.author),
      assignees: logins(i.assignees ?? (i.assignee ? [i.assignee] : [])),
      labels: (i.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name)).filter(Boolean),
      milestone: i.milestone?.title ?? null,
      comments: i.user_notes_count ?? 0,
      created: i.created_at,
      updated: i.updated_at,
    };
  }

  // The merge methods the project allows, as the panel names them.
  function methodsOf(p) {
    const ff = p?.merge_method === 'ff';
    const squash = p?.squash_option !== 'never';
    if (p?.squash_option === 'always') return { squash: true };
    return { merge: !ff, squash, ff };
  }

  // Source projects of merge requests from forks.
  async function forkSources(list) {
    const ids = [
      ...new Set(list.filter((m) => m.source_project_id !== m.target_project_id).map((m) => m.source_project_id)),
    ].slice(0, 20);
    const found = await Promise.all(
      ids.map((pid) =>
        request(`/projects/${Number(pid)}`)
          .then(({ body }) => [pid, { slug: body.path_with_namespace, cloneUrl: body.http_url_to_repo ?? null }])
          .catch(() => null),
      ),
    );
    return new Map(found.filter(Boolean));
  }

  // --- One merge request or issue, for the right panel -------------------------

  const mrPath = (slug, n) => `${project(slug)}/merge_requests/${Number(n)}`;
  const issuePath = (slug, n) => `${project(slug)}/issues/${Number(n)}`;

  // Changed lines from a diff's text (GitLab sends hunks without file headers).
  const lineCounts = (diff) => {
    let additions = 0;
    let deletions = 0;
    for (const line of String(diff ?? '').split('\n')) {
      if (line.startsWith('+')) additions++;
      else if (line.startsWith('-')) deletions++;
    }
    return { additions, deletions };
  };

  async function files(slug, n) {
    // /diffs is GitLab 15.7+; older servers have /changes.
    const diffs = await pages(`${mrPath(slug, n)}/diffs?per_page=100`).catch(() =>
      request(`${mrPath(slug, n)}/changes`)
        .then(({ body }) => body?.changes ?? [])
        .catch(() => []),
    );
    return diffs.map((d) => ({
      path: d.new_path ?? d.old_path,
      orig: d.renamed_file ? (d.old_path ?? null) : null,
      status: d.new_file ? 'added' : d.deleted_file ? 'removed' : d.renamed_file ? 'renamed' : 'modified',
      ...lineCounts(d.diff),
    }));
  }

  // The head pipeline's jobs, or the pipeline itself.
  async function checks(pipeline) {
    if (!pipeline?.id) return [];
    const state = (s) => PIPELINE[s] ?? 'pending';
    const jobs = await pages(
      `/projects/${Number(pipeline.project_id)}/pipelines/${Number(pipeline.id)}/jobs?per_page=100`,
    ).catch(() => null);
    if (!jobs?.length) return [{ name: 'Pipeline', state: state(pipeline.status), url: pipeline.web_url }];
    return jobs.map((j) => ({
      name: j.stage ? `${j.stage}: ${j.name}` : j.name,
      state: state(j.status),
      url: j.web_url,
    }));
  }

  async function pullRequestDetails(slug, n) {
    const base = mrPath(slug, n);
    const [{ body: m }, notes, approvals, changed, commits, proj] = await Promise.all([
      request(base),
      pages(`${base}/notes?sort=asc&order_by=created_at&per_page=100`).catch(() => []),
      request(`${base}/approvals`)
        .then(({ body }) => body)
        .catch(() => null),
      files(slug, n),
      pages(`${base}/commits?per_page=100`).catch(() => []),
      request(project(slug))
        .then(({ body }) => body)
        .catch(() => null),
    ]);
    const sources = m.source_project_id !== m.target_project_id ? await forkSources([m]) : undefined;
    const pr = pullRequest(m, slug, sources);
    const approvers = (approvals?.approved_by ?? []).map((a) => a.user).filter(Boolean);
    const approved = new Set(logins(approvers));
    const status =
      m.detailed_merge_status ?? { can_be_merged: 'mergeable', cannot_be_merged: 'conflict' }[m.merge_status];
    const conflict = Boolean(m.has_conflicts) || status === 'conflict' || status === 'broken_status';
    const open = m.state === 'opened';
    return {
      ...pr,
      // Reviewers still asked: those who haven't approved.
      reviewers: pr.reviewers.filter((r) => !approved.has(r)),
      body: m.description ?? '',
      html: null,
      state: { opened: 'open', merged: 'merged' }[m.state] ?? 'closed',
      mergeable: !open ? null : status === 'mergeable' ? true : CHECKING.has(status) || !status ? null : false,
      mergeableState: conflict ? 'dirty' : null,
      blockers: open && !conflict && BLOCKERS[status] ? [BLOCKERS[status]] : [],
      mergedBy: login(m.merge_user ?? m.merged_by),
      milestone: m.milestone?.title ?? null,
      mergeMethods: proj ? methodsOf(proj) : { merge: true, squash: true },
      stats: {
        commits: commits.length,
        additions: changed.reduce((t, f) => t + f.additions, 0),
        deletions: changed.reduce((t, f) => t + f.deletions, 0),
        files: changed.length,
      },
      reviews: approvers.map((u) => ({
        id: u.id ?? login(u),
        user: person(u),
        body: '',
        html: null,
        created: null,
        state: 'APPROVED',
      })),
      comments: notes.filter((x) => !x.system).map(note),
      files: changed,
      checks: await checks(m.head_pipeline),
    };
  }

  async function issueDetails(slug, n) {
    const [{ body: i }, notes] = await Promise.all([
      request(issuePath(slug, n)),
      pages(`${issuePath(slug, n)}/notes?sort=asc&order_by=created_at&per_page=100`).catch(() => []),
    ]);
    return {
      ...issue(i),
      state: i.state === 'opened' ? 'open' : 'closed',
      stateReason: null,
      body: i.description ?? '',
      html: null,
      comments: notes.filter((x) => !x.system).map(note),
    };
  }

  // The project's members (inherited ones too), for reviewers and assignees.
  const members = (slug) => pages(`${project(slug)}/members/all?per_page=100`).catch(() => []);

  async function repoInfo(slug) {
    const [{ body: p }, labels, people] = await Promise.all([
      request(project(slug)),
      pages(`${project(slug)}/labels?per_page=100`).catch(() => []),
      members(slug),
    ]);
    const level = Math.max(
      p.permissions?.project_access?.access_level ?? 0,
      p.permissions?.group_access?.access_level ?? 0,
    );
    return {
      defaultBranch: p.default_branch,
      // Developer (30) and up may push; unknown: let GitLab decide.
      canPush: level ? level >= 30 : true,
      mergeMethods: methodsOf(p),
      labels: labels.map((l) => l.name).filter(Boolean),
      assignees: people
        .filter((u) => !u.state || u.state === 'active')
        .map(login)
        .filter(Boolean),
    };
  }

  // Each takes the remote's { slug } first.
  const actions = {
    pullRequest: ({ slug }, n) => pullRequestDetails(slug, n),
    issue: ({ slug }, n) => issueDetails(slug, n),
    repoInfo: ({ slug }) => repoInfo(slug),
    comment: async ({ slug }, n, body, kind = 'pr') =>
      note(
        (
          await request(`${kind === 'issue' ? issuePath(slug, n) : mrPath(slug, n)}/notes`, {
            method: 'POST',
            body: { body: text(body) },
          })
        ).body,
      ),
    // A review is its comment (if any), then the approval. GitLab's REST API
    // can't request changes (FEATURES.requestChanges hides it).
    review: async ({ slug }, n, event, body) => {
      if (!['COMMENT', 'APPROVE'].includes(event)) throw new Error(`GitLab can't take this review: ${event}`);
      if (String(body ?? '').trim())
        await request(`${mrPath(slug, n)}/notes`, { method: 'POST', body: { body: text(body) } });
      if (event === 'APPROVE') await request(`${mrPath(slug, n)}/approve`, { method: 'POST', body: {} });
    },
    // Fast-forward projects fast-forward on a plain merge.
    merge: async ({ slug }, n, { method, title, message, sha }) => {
      if (!['merge', 'squash', 'ff'].includes(method)) throw new Error(`Unknown merge method: ${method}`);
      const msg = [text(title, 1024), text(message)].filter((s) => s.trim()).join('\n\n');
      return (
        await request(`${mrPath(slug, n)}/merge`, {
          method: 'PUT',
          body: {
            squash: method === 'squash',
            ...(sha ? { sha: text(sha, 64) } : {}),
            ...(msg && method === 'squash' ? { squash_commit_message: msg } : {}),
            ...(msg && method === 'merge' ? { merge_commit_message: msg } : {}),
          },
        })
      ).body;
    },
    setState: async ({ slug }, n, kind, state) => {
      if (!['open', 'closed'].includes(state)) throw new Error(`Unknown state: ${state}`);
      await request(kind === 'issue' ? issuePath(slug, n) : mrPath(slug, n), {
        method: 'PUT',
        body: { state_event: state === 'closed' ? 'close' : 'reopen' },
      });
    },
    deleteBranch: async ({ slug }, ref) => {
      await request(`${project(slug)}/repository/branches/${encodeURIComponent(text(ref, 512))}`, { method: 'DELETE' });
    },
    // From a fork, the merge request is made on the source project and aims
    // at this one.
    createPullRequest: async (
      { slug },
      { headBranch, headRepo, base, title, body, draft, reviewers = [], assignees = [], labels = [] },
    ) => {
      const fork = headRepo && headRepo.toLowerCase() !== slug.toLowerCase();
      const wanted = [...new Set([...[].concat(reviewers), ...[].concat(assignees)])].filter(Boolean);
      const [people, target] = await Promise.all([
        wanted.length ? members(slug) : [],
        fork ? request(project(slug)).then(({ body: p }) => p.id) : null,
      ]);
      const warnings = [];
      const ids = (list, what) =>
        [].concat(list).flatMap((name) => {
          const u = people.find((x) => login(x) === name);
          if (!u) warnings.push(`${what}: ${name} is not a member of the project`);
          return u ? [u.id] : [];
        });
      const t = text(title, 1024).trim();
      const { body: m } = await request(`${project(fork ? text(headRepo, 512) : slug)}/merge_requests`, {
        method: 'POST',
        body: {
          source_branch: text(headBranch, 512),
          target_branch: text(base, 512),
          title: draft && !/^(draft:|\[draft\]|\(draft\))/i.test(t) ? `Draft: ${t}` : t,
          description: text(body),
          ...(fork ? { target_project_id: target } : {}),
          reviewer_ids: ids(reviewers, 'Reviewers'),
          assignee_ids: ids(assignees, 'Assignees'),
          ...([].concat(labels).length
            ? {
                labels: []
                  .concat(labels)
                  .map((l) => text(l, 256))
                  .join(','),
              }
            : {}),
        },
      });
      return { number: m.iid, url: m.web_url, warnings };
    },
  };

  // The open merge requests and issues of one project. A project with issues
  // turned off answers 403/404 for them: no Issues section there.
  async function lists(slug) {
    const [mrs, issues] = await Promise.all([
      pages(`${project(slug)}/merge_requests?state=opened&per_page=100`),
      pages(`${project(slug)}/issues?state=opened&per_page=100`).catch((e) =>
        e.status === 403 || e.status === 404 ? null : Promise.reject(e),
      ),
    ]);
    const sources = await forkSources(mrs);
    return {
      pulls: mrs.map((m) => pullRequest(m, slug, sources)),
      issues: (issues ?? []).map(issue),
      ...(issues ? {} : { features: { ...FEATURES, issues: false } }),
    };
  }

  const links = (slug) => ({
    pull: `${webUrl(slug)}/-/merge_requests/{n}`,
    files: `${webUrl(slug)}/-/merge_requests/{n}/diffs`,
    compare: `${webUrl(slug)}/-/merge_requests/new?merge_request%5Bsource_branch%5D={branch}&merge_request%5Btarget_branch%5D={base}`,
    issue: `${webUrl(slug)}/-/issues/{n}`,
    newIssue: `${webUrl(slug)}/-/issues/new`,
  });
  const FEATURES = {
    issues: true,
    labels: true,
    assignees: true,
    reopen: true,
    draft: true,
    lineStats: true,
    requestChanges: false,
  };
  const connected = async () => Boolean(saved());

  // --- New projects, the Clone dialog and SSH keys -----------------------------

  const NOT_CONNECTED = `Connect ${label} in Preferences > Integrations to do this.`;

  // The Clone dialog: projects the account is a member of, most recently active first.
  async function repos() {
    if (!saved()) throw new Error(NOT_CONNECTED);
    const list = await pages('/projects?membership=true&archived=false&order_by=last_activity_at&per_page=100');
    return list.map((p) => ({
      slug: p.path_with_namespace,
      description: p.description ?? '',
      private: p.visibility !== 'public',
      https: p.http_url_to_repo,
      ssh: p.ssh_url_to_repo ?? null,
      updated: p.last_activity_at ?? null,
    }));
  }

  // The Init form: the personal namespace and the groups the account may create projects in.
  async function accounts() {
    if (!saved()) return { login: null, owners: [] };
    const [name, groups] = await Promise.all([
      user(),
      pages('/groups?min_access_level=30&all_available=false&per_page=100').catch(() => []),
    ]);
    if (!name) return { login: null, owners: [] };
    return {
      login: name,
      owners: [
        { id: name, name: `${name} (personal)` },
        ...groups.map((g) => ({ id: `group:${g.id}`, name: g.full_path ?? g.path })),
      ],
    };
  }

  // A new, empty project for `owner` (the personal namespace or `group:<id>`).
  async function createRepo({ owner, name, description, private: priv } = {}) {
    if (!/^[\w.-]{1,100}$/.test(String(name ?? '')) || /^[.-]/.test(name))
      throw new Error('Project names may use letters, digits, ".", "-" and "_", and start with a letter or digit');
    if (!saved()) throw new Error(NOT_CONNECTED);
    const group = /^group:(\d+)$/.exec(String(owner ?? ''))?.[1];
    const { body } = await request('/projects', {
      method: 'POST',
      body: {
        name,
        path: name,
        description: text(description, 2000),
        visibility: priv ? 'private' : 'public',
        ...(group ? { namespace_id: Number(group) } : {}),
      },
    });
    return { url: body.web_url, cloneUrl: body.http_url_to_repo, slug: body.path_with_namespace };
  }

  // Preferences > SSH: the public key on the account.
  async function addSshKey({ key, title }) {
    if (!saved()) throw new Error(NOT_CONNECTED);
    try {
      await request('/user/keys', { method: 'POST', body: { title: text(title, 256), key: text(key, 16384) } });
    } catch (e) {
      if (e.status === 403)
        throw new Error('The GitLab token cannot add SSH keys. It needs the api scope.', { cause: e });
      throw e;
    }
  }

  // --- Preferences > Integrations ---------------------------------------------

  async function status() {
    const c = saved();
    const signIn = Boolean(clientId());
    if (!c) return { source: null, login: null, signIn };
    const source = c.kind === 'oauth' ? 'oauth' : 'token';
    try {
      const { body } = await request('/user');
      me = body?.username ?? null;
      return { source, url: web(), login: me, name: body?.name ?? null, avatar: avatar(body), signIn };
    } catch (e) {
      return { source, url: web(), login: null, error: e.message, signIn };
    }
  }

  // gitlab.com: a token string. Self-Managed: { url, token }. '' disconnects.
  function setToken(value) {
    if (!value) save(null);
    else if (selfManaged) {
      let url;
      try {
        url = new URL(text(value.url, 2048).trim());
      } catch {
        throw new Error('Enter the server’s address, e.g. https://gitlab.example.com');
      }
      if (!/^https?:$/.test(url.protocol)) throw new Error('The server’s address must start with https://');
      const token = text(value.token, 4096).trim();
      if (!token) throw new Error('Paste a GitLab personal access token');
      save({ kind: 'token', url: `${url.origin}${url.pathname.replace(/\/+$/, '')}`, token });
    } else {
      const token = text(typeof value === 'string' ? value : value.token, 4096).trim();
      if (!token) throw new Error('Paste a GitLab personal access token');
      save({ kind: 'token', token });
    }
    return status();
  }

  // git asks GIT_ASKPASS for HTTPS credentials to the server: "oauth2" and the token.
  async function credential(prompt) {
    if (!saved()) return null;
    const which = asks(prompt, gitOrigin());
    if (!which) return null;
    return which === 'user' ? 'oauth2' : accessToken();
  }

  return {
    id,
    name: 'GitLab',
    label,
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
    ...(selfManaged ? {} : { connectStart, connectWait, connectCancel }),
    credential,
    useStore,
  };
}

module.exports = {
  gitlab: make({ id: 'gitlab', label: 'GitLab' }),
  gitlabSelfManaged: make({ id: 'gitlab-sm', label: 'GitLab Self-Managed', selfManaged: true }),
};
