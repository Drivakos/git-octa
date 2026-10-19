// The Azure DevOps provider for ../hosting.js: the active pull requests of
// each Azure Repos remote, and what the panels do with them. Work items live
// in Azure Boards, so, as on Bitbucket, there is no Issues section.
// Preferences > Integrations keeps an organization and a personal access
// token. The REST API takes the token as the password of Basic auth (with an
// empty username); git over HTTPS takes any username and the token. The
// organization is where the Clone and Init forms look; remotes in other
// organizations work too when the token covers them.
// GITOCTA_AZURE_API / _GIT point the client at another server (tests).
const activity = require('../activity');
const { asks, hostAndPath, httpError, names, text } = require('./shared');

const API = (process.env.GITOCTA_AZURE_API || 'https://dev.azure.com').replace(/\/$/, '');
const GIT_ORIGIN = process.env.GITOCTA_AZURE_GIT || API;
const VERSION = 'api-version=7.1';
const MAX_PAGES = 5;
const ZERO = '0'.repeat(40);

// --- Credentials ---------------------------------------------------------------

// { org, token }, or null.
let cred;
let store = {
  get: () => require('../settings').getKey('azure'),
  set: (v) => require('../settings').setKey('azure', v),
};
function saved() {
  if (cred === undefined) {
    try {
      const c = JSON.parse(store.get() || 'null');
      cred = c?.org && c.token ? c : null;
    } catch {
      cred = null;
    }
  }
  return cred;
}
function save(next) {
  store.set(next ? JSON.stringify(next) : '');
  cred = next;
  people.clear();
}
// Tests keep the credentials in memory.
const useStore = (s) => {
  store = s;
  cred = undefined;
  people.clear();
};
function resetToken() {
  cred = undefined;
  people.clear();
}

// --- Remotes ------------------------------------------------------------------

const API_HOST = new URL(API);
// 'org/project/repo' for an Azure Repos remote URL, else null:
// https://[user@]dev.azure.com/org/project/_git/repo, https://org.visualstudio.com/[DefaultCollection/]project/_git/repo,
// git@ssh.dev.azure.com:v3/org/project/repo or org@vs-ssh.visualstudio.com:v3/org/project/repo.
// A repository named after its project may leave the project out (…/org/_git/repo).
function slugOf(url) {
  const at = hostAndPath(url);
  if (!at) return null;
  let path = at.path;
  // dev.azure.com, or the server tests point GITOCTA_AZURE_API at (with its path).
  const apiRoot = API_HOST.pathname.replace(/\/+$/, '');
  if (at.host === API_HOST.hostname.toLowerCase() && at.port === API_HOST.port && apiRoot) {
    if (!path.startsWith(`${apiRoot}/`)) return null;
    path = path.slice(apiRoot.length);
  }
  const parts = path
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
  const slug = (org, project, repo) =>
    org && project && repo && ![org, project, repo].some((p) => p.includes('/')) ? `${org}/${project}/${repo}` : null;
  if (/^(?:ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)$/.test(at.host)) {
    if (parts.length !== 4 || parts[0] !== 'v3') return null;
    return slug(parts[1], parts[2], parts[3]);
  }
  if (!/^https?:$/.test(at.protocol)) return null;
  const git = parts.indexOf('_git');
  if (git < 0 || git !== parts.length - 2) return null;
  const repo = parts[git + 1];
  const vs = /^([\w-]+)\.visualstudio\.com$/.exec(at.host);
  if (vs) {
    const rest = parts.slice(0, git).filter((p, i) => !(i === 0 && /^defaultcollection$/i.test(p)));
    return rest.length <= 1 ? slug(vs[1], rest[0] ?? repo, repo) : null;
  }
  const ours = at.host === API_HOST.hostname.toLowerCase() && at.port === API_HOST.port;
  if (!ours && at.host !== 'dev.azure.com') return null;
  const before = parts.slice(0, git);
  if (before.length === 1) return slug(before[0], repo, repo);
  return before.length === 2 ? slug(before[0], before[1], repo) : null;
}

const split = (slug) => {
  const [org, project, repo] = String(slug).split('/');
  return { org, project, repo };
};
const enc = encodeURIComponent;
const orgUrl = (org) => `${API}/${enc(org)}`;
const repoApi = (slug) => {
  const { org, project, repo } = split(slug);
  return `${orgUrl(org)}/${enc(project)}/_apis/git/repositories/${enc(repo)}`;
};
const webUrl = (slug) => {
  const { org, project, repo } = split(slug);
  return `${orgUrl(org)}/${enc(project)}/_git/${enc(repo)}`;
};
const branch = (ref) => String(ref ?? '').replace(/^refs\/heads\//, '');
const q = (path) => `${path}${path.includes('?') ? '&' : '?'}${VERSION}`;

// --- REST -------------------------------------------------------------------

// `version: false` leaves api-version out (connectionData takes none).
async function request(url, { method = 'GET', body, version = true } = {}) {
  const c = saved();
  if (!c) throw new Error('Set up Azure DevOps in Preferences > Integrations.');
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'git-octa',
    Authorization: 'Basic ' + Buffer.from(`:${c.token}`).toString('base64'),
  };
  if (body !== undefined)
    headers['Content-Type'] = method === 'PATCH' ? 'application/json' : 'application/json; charset=utf-8';
  const res = await activity.request(version ? q(url) : url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
    redirect: 'manual',
  });
  const fail = (msg) => httpError(res.status, msg);
  // A token Azure DevOps doesn't accept gets its sign-in page (203 or a redirect), not a 401.
  const html = /text\/html/i.test(res.headers.get('content-type') ?? '');
  if (res.status === 401 || res.status === 203 || (res.status >= 300 && res.status < 400) || (res.ok && html))
    throw fail('Azure DevOps rejected the token. Update it in Preferences > Integrations.');
  if (res.ok) {
    const raw = await res.text();
    return raw ? JSON.parse(raw) : null;
  }
  const detail = await res
    .json()
    .then((b) => b?.message ?? '')
    .catch(() => '');
  if (res.status === 403) throw fail(detail || 'The Azure DevOps token cannot do this. Check its scopes.');
  if (res.status === 404 && method === 'GET' && !detail)
    throw fail('Repository not found on Azure DevOps, or the token cannot read it.');
  if (res.status === 429) throw fail('Azure DevOps rate limit reached. Try again later.');
  throw fail(detail || `Azure DevOps: ${res.status}`);
}

// Lists come in { value }, `$top` at a time from `$skip`.
async function pages(url, top = 100) {
  const out = [];
  for (let i = 0; i < MAX_PAGES; i++) {
    const body = await request(`${url}${url.includes('?') ? '&' : '?'}$top=${top}&$skip=${i * top}`);
    const value = body?.value ?? [];
    out.push(...value);
    if (value.length < top) break;
  }
  return out;
}

// Who the token signs in as in an organization: { id, login, name }.
const people = new Map();
function whoami(org = saved()?.org) {
  if (!people.has(org))
    people.set(
      org,
      request(`${orgUrl(org)}/_apis/connectionData`, { version: false })
        .then((d) => {
          const u = d?.authenticatedUser ?? {};
          return {
            id: u.id ?? null,
            login: u.properties?.Account?.$value ?? u.uniqueName ?? null,
            name: u.providerDisplayName ?? null,
          };
        })
        .catch((e) => {
          people.delete(org);
          throw e;
        }),
    );
  return people.get(org);
}

const user = async () => (saved() ? ((await whoami().catch(() => null))?.login ?? null) : null);

// --- Shapes the panels use ----------------------------------------------------

// The @-mention name: the account's unique name (usually its email).
const login = (u) => u?.uniqueName ?? u?.displayName ?? null;
// Azure DevOps pictures need the token, which an <img> can't send.
const person = (u) => (u ? { login: login(u), avatar: null } : null);

function pullRequest(p, slug) {
  const { org } = split(slug);
  const fork = p.forkSource?.repository;
  const from = fork?.name && fork.project?.name ? `${org}/${fork.project.name}/${fork.name}` : slug;
  return {
    number: p.pullRequestId,
    title: p.title,
    url: `${webUrl(slug)}/pullrequest/${p.pullRequestId}`,
    author: login(p.createdBy),
    avatar: null,
    assignees: [],
    // Reviewers still asked: those who haven't voted (teams left out).
    reviewers: (p.reviewers ?? [])
      .filter((r) => !r.vote && !r.isContainer)
      .map(login)
      .filter(Boolean),
    labels: (p.labels ?? []).filter((l) => l.active !== false).map((l) => l.name),
    draft: Boolean(p.isDraft),
    head: {
      ref: branch(p.sourceRefName),
      sha: p.lastMergeSourceCommit?.commitId ?? null,
      repo: from,
      // A remote name: the fork's project, without what git refuses.
      owner: split(from).project.replace(/[^\w.-]+/g, '-'),
      cloneUrl: fork?.remoteUrl ?? null,
    },
    base: { ref: branch(p.targetRefName), sha: p.lastMergeTargetCommit?.commitId ?? null, repo: slug },
    created: p.creationDate,
    updated: p.creationDate,
  };
}

const CHECK = { succeeded: 'success', notApplicable: 'success', failed: 'failure', error: 'failure' };
const MERGE_BLOCKERS = {
  rejectedByPolicy: 'A branch policy blocks it.',
  failure: 'Azure DevOps could not merge it.',
};

// --- One pull request, for the right panel -----------------------------------

const prApi = (slug, n) => `${repoApi(slug)}/pullrequests/${Number(n)}`;

async function changes(base) {
  const iterations = (await request(`${base}/iterations`))?.value ?? [];
  const last = Math.max(0, ...iterations.map((i) => i.id ?? 0));
  if (!last) return [];
  const body = await request(`${base}/iterations/${last}/changes?$top=2000&$compareTo=0`);
  return (body?.changeEntries ?? [])
    .filter((c) => c.item?.path && !c.item.isFolder && c.item.gitObjectType !== 'tree')
    .map((c) => {
      const type = String(c.changeType ?? '');
      return {
        path: c.item.path.replace(/^\//, ''),
        orig: /rename/.test(type) ? (c.originalPath ?? c.sourceServerItem ?? '').replace(/^\//, '') || null : null,
        status: /add/.test(type)
          ? 'added'
          : /delete/.test(type)
            ? 'removed'
            : /rename/.test(type)
              ? 'renamed'
              : 'modified',
        additions: null,
        deletions: null,
      };
    });
}

async function pullRequestDetails(slug, n) {
  const base = prApi(slug, n);
  const [p, threads, files, commits, statuses] = await Promise.all([
    request(base),
    request(`${base}/threads`)
      .then((b) => b?.value ?? [])
      .catch(() => []),
    changes(base).catch(() => []),
    request(`${base}/commits?$top=500`)
      .then((b) => b?.value ?? [])
      .catch(() => []),
    request(`${base}/statuses`)
      .then((b) => b?.value ?? [])
      .catch(() => []),
  ]);
  const comments = threads
    .filter((t) => !t.isDeleted)
    .flatMap((t) =>
      (t.comments ?? [])
        .filter((c) => !c.isDeleted && (c.commentType === 'text' || c.commentType === 1) && c.content)
        .map((c) => ({
          id: `${t.id}-${c.id}`,
          user: person(c.author),
          body: c.content,
          html: null,
          created: c.publishedDate,
        })),
    )
    .sort((a, b) => String(a.created).localeCompare(String(b.created)));
  // The newest status per context.
  const latest = new Map();
  for (const s of statuses) latest.set(`${s.context?.genre ?? ''}/${s.context?.name ?? ''}`, s);
  const open = p.status === 'active';
  const conflict = p.mergeStatus === 'conflicts';
  return {
    ...pullRequest(p, slug),
    body: p.description ?? '',
    html: null,
    state: { active: 'open', completed: 'merged' }[p.status] ?? 'closed',
    mergeable: !open
      ? null
      : p.mergeStatus === 'succeeded'
        ? true
        : MERGE_BLOCKERS[p.mergeStatus] || conflict
          ? false
          : null,
    mergeableState: conflict ? 'dirty' : null,
    blockers: open && MERGE_BLOCKERS[p.mergeStatus] ? [p.mergeFailureMessage || MERGE_BLOCKERS[p.mergeStatus]] : [],
    mergedBy: p.status === 'completed' ? login(p.closedBy) : null,
    milestone: null,
    mergeMethods: METHODS,
    stats: { commits: commits.length, additions: null, deletions: null, files: files.length },
    reviews: (p.reviewers ?? [])
      .filter((r) => r.vote && !r.isContainer)
      .map((r) => ({
        id: r.id ?? login(r),
        user: person(r),
        body: '',
        html: null,
        created: null,
        state: r.vote > 0 ? 'APPROVED' : 'CHANGES_REQUESTED',
      })),
    comments,
    files,
    checks: [...latest.values()].map((s) => ({
      name: [s.context?.genre, s.context?.name].filter(Boolean).join('/') || 'Status',
      state: CHECK[s.state] ?? 'pending',
      url: s.targetUrl,
    })),
  };
}

// Branch policies decide what is allowed; Azure DevOps refuses the rest when merging.
const METHODS = { merge: true, squash: true, rebase: true };
const STRATEGY = { merge: 'noFastForward', squash: 'squash', rebase: 'rebase' };

// The project's default team, the people to ask for a review: { id, login }.
async function members(slug) {
  const { org, project } = split(slug);
  const proj = await request(`${orgUrl(org)}/_apis/projects/${enc(project)}`);
  if (!proj?.defaultTeam?.id) return [];
  const list = await pages(`${orgUrl(org)}/_apis/projects/${enc(project)}/teams/${enc(proj.defaultTeam.id)}/members`);
  return list
    .map((m) => m.identity ?? m)
    .filter((u) => u?.id && !u.isContainer)
    .map((u) => ({ id: u.id, login: login(u) }));
}

async function repoInfo(slug) {
  const [r, team] = await Promise.all([request(repoApi(slug)), members(slug).catch(() => [])]);
  return {
    defaultBranch: r.defaultBranch ? branch(r.defaultBranch) : null,
    canPush: true,
    mergeMethods: METHODS,
    labels: [],
    assignees: team.map((u) => u.login).filter(Boolean),
  };
}

// Completing a pull request runs in the background: wait a little for it.
async function completed(base) {
  for (let i = 0; i < 15; i++) {
    const p = await request(base);
    if (p.status === 'completed') return p;
    if (MERGE_BLOCKERS[p.mergeStatus] || p.mergeStatus === 'conflicts')
      throw new Error(p.mergeFailureMessage || MERGE_BLOCKERS[p.mergeStatus] || 'The pull request has conflicts.');
    await new Promise((done) => setTimeout(done, 1000));
  }
  throw new Error('Azure DevOps is still completing the pull request. Refresh in a moment.');
}

// Each takes the remote's { slug } first.
const actions = {
  pullRequest: ({ slug }, n) => pullRequestDetails(slug, n),
  issue: () => {
    throw new Error('Azure DevOps keeps work items in Azure Boards.');
  },
  repoInfo: ({ slug }) => repoInfo(slug),
  comment: async ({ slug }, n, body, kind = 'pr') => {
    if (kind === 'issue') throw new Error('Azure DevOps keeps work items in Azure Boards.');
    const t = await request(`${prApi(slug, n)}/threads`, {
      method: 'POST',
      body: { comments: [{ parentCommentId: 0, content: text(body), commentType: 1 }], status: 1 },
    });
    const c = t?.comments?.[0] ?? {};
    return {
      id: `${t?.id}-${c.id}`,
      user: person(c.author),
      body: c.content ?? '',
      html: null,
      created: c.publishedDate,
    };
  },
  // A review is its comment (if any), then the vote: approve (10) or wait for the author (-5).
  review: async ({ slug }, n, event, body) => {
    if (!['COMMENT', 'APPROVE', 'REQUEST_CHANGES'].includes(event)) throw new Error(`Unknown review: ${event}`);
    if (String(body ?? '').trim()) await actions.comment({ slug }, n, body);
    if (event === 'COMMENT') return;
    const me = await whoami(split(slug).org);
    await request(`${prApi(slug, n)}/reviewers/${enc(me.id)}`, {
      method: 'PUT',
      body: { vote: event === 'APPROVE' ? 10 : -5 },
    });
  },
  merge: async ({ slug }, n, { method, title, message, sha }) => {
    if (!Object.hasOwn(STRATEGY, method)) throw new Error(`Unknown merge method: ${method}`);
    const base = prApi(slug, n);
    const commitId = sha || (await request(base)).lastMergeSourceCommit?.commitId;
    const msg = [text(title, 1024), text(message)].filter((s) => s.trim()).join('\n\n');
    await request(base, {
      method: 'PATCH',
      body: {
        status: 'completed',
        lastMergeSourceCommit: { commitId },
        completionOptions: {
          mergeStrategy: STRATEGY[method],
          deleteSourceBranch: false,
          ...(msg ? { mergeCommitMessage: msg } : {}),
        },
      },
    });
    return completed(base);
  },
  setState: async ({ slug }, n, kind, state) => {
    if (kind !== 'pr') throw new Error('Azure DevOps keeps work items in Azure Boards.');
    if (!['open', 'closed'].includes(state)) throw new Error(`Unknown state: ${state}`);
    await request(prApi(slug, n), { method: 'PATCH', body: { status: state === 'closed' ? 'abandoned' : 'active' } });
  },
  deleteBranch: async ({ slug }, ref) => {
    const name = `refs/heads/${text(ref, 512)}`;
    const refs = await request(`${repoApi(slug)}/refs?filter=${enc(name.slice(5))}`);
    const old = (refs?.value ?? []).find((r) => r.name === name)?.objectId;
    if (!old) throw new Error(`There is no ${ref} branch on Azure DevOps.`);
    const res = await request(`${repoApi(slug)}/refs`, {
      method: 'POST',
      body: [{ name, oldObjectId: old, newObjectId: ZERO }],
    });
    const r = res?.value?.[0];
    if (r && r.success === false) throw new Error(r.customMessage || `Azure DevOps did not delete ${ref}.`);
  },
  // From a fork, the pull request names the fork as its source.
  createPullRequest: async ({ slug }, { headBranch, headRepo, base, title, body, draft, reviewers = [] }) => {
    const fork = headRepo && headRepo.toLowerCase() !== slug.toLowerCase();
    const wanted = names(reviewers);
    const [team, source] = await Promise.all([
      wanted.length ? members(slug).catch(() => []) : [],
      fork ? request(repoApi(text(headRepo, 512))) : null,
    ]);
    const warnings = [];
    const ids = wanted.flatMap((name) => {
      const u = team.find((x) => x.login?.toLowerCase() === name.toLowerCase());
      if (!u) warnings.push(`Reviewers: ${name} is not in the project's team`);
      return u ? [{ id: u.id }] : [];
    });
    const p = await request(`${repoApi(slug)}/pullrequests`, {
      method: 'POST',
      body: {
        sourceRefName: `refs/heads/${text(headBranch, 512)}`,
        targetRefName: `refs/heads/${text(base, 512)}`,
        title: text(title, 400),
        description: text(body, 4000),
        isDraft: Boolean(draft),
        reviewers: ids,
        ...(source ? { forkSource: { repository: { id: source.id } } } : {}),
      },
    });
    return { number: p.pullRequestId, url: `${webUrl(slug)}/pullrequest/${p.pullRequestId}`, warnings };
  },
};

async function lists(slug) {
  const pulls = await pages(`${repoApi(slug)}/pullrequests?searchCriteria.status=active`);
  return { pulls: pulls.map((p) => pullRequest(p, slug)), issues: [] };
}

const links = (slug) => ({
  pull: `${webUrl(slug)}/pullrequest/{n}`,
  files: `${webUrl(slug)}/pullrequest/{n}?_a=files`,
  compare: `${webUrl(slug)}/pullrequestcreate?sourceRef={branch}&targetRef={base}`,
});
// No issues, assignees or labels to pick; files come without line counts.
const FEATURES = {
  issues: false,
  labels: false,
  assignees: false,
  reopen: true,
  draft: true,
  lineStats: false,
  requestChanges: true,
};
const connected = async () => Boolean(saved());

// --- New repositories, the Clone dialog and SSH keys ---------------------------

const NOT_CONNECTED = 'Set up Azure DevOps in Preferences > Integrations to do this.';

// The Clone dialog: the organization's repositories.
async function repos() {
  const c = saved();
  if (!c) throw new Error(NOT_CONNECTED);
  const body = await request(`${orgUrl(c.org)}/_apis/git/repositories`);
  return (body?.value ?? [])
    .filter((r) => !r.isDisabled)
    .map((r) => ({
      slug: `${c.org}/${r.project?.name}/${r.name}`,
      description: r.project?.description ?? '',
      private: r.project?.visibility !== 'public',
      https: r.remoteUrl,
      ssh: r.sshUrl ?? null,
      updated: r.project?.lastUpdateTime ?? null,
    }));
}

// The Init form: the organization's projects.
async function accounts() {
  const c = saved();
  if (!c) return { login: null, owners: [] };
  const [me, list] = await Promise.all([whoami().catch(() => null), pages(`${orgUrl(c.org)}/_apis/projects`)]);
  return { login: me?.login ?? c.org, owners: list.map((p) => ({ id: p.name, name: p.name })) };
}

// A new, empty repository in project `owner`. It follows the project's visibility.
async function createRepo({ owner, name } = {}) {
  if (!/^[\w.-]{1,64}$/.test(String(name ?? '')) || /^[.-]|\.$/.test(name))
    throw new Error('Repository names may use letters, digits, ".", "-" and "_"');
  const c = saved();
  if (!c) throw new Error(NOT_CONNECTED);
  if (!owner) throw new Error('Choose a project');
  const proj = await request(`${orgUrl(c.org)}/_apis/projects/${enc(text(owner, 256))}`);
  const r = await request(`${orgUrl(c.org)}/${enc(proj.name)}/_apis/git/repositories`, {
    method: 'POST',
    body: { name, project: { id: proj.id } },
  });
  const slug = `${c.org}/${proj.name}/${r.name}`;
  return { url: r.webUrl ?? webUrl(slug), cloneUrl: r.remoteUrl, slug };
}

// Azure DevOps has no public API for SSH keys.
async function addSshKey() {
  throw new Error('Azure DevOps has no API for adding SSH keys. Add it under User settings > SSH public keys.');
}

// --- Preferences > Integrations ---------------------------------------------

async function status() {
  const c = saved();
  if (!c) return { source: null, login: null };
  try {
    const me = await whoami(c.org);
    return { source: 'token', org: c.org, url: orgUrl(c.org), login: me.login, name: me.name };
  } catch (e) {
    return { source: 'token', org: c.org, url: orgUrl(c.org), login: null, error: e.message };
  }
}

// { org, token } saves the organization ('https://dev.azure.com/org' or
// 'https://org.visualstudio.com' work too); '' forgets it.
function setToken(value) {
  if (!value) save(null);
  else {
    const raw = text(value.org, 2048).trim();
    const at = /^https?:\/\//i.test(raw) ? hostAndPath(raw) : null;
    const org = at
      ? (/^([\w-]+)\.visualstudio\.com$/.exec(at.host)?.[1] ?? at.path.split('/').filter(Boolean)[0])
      : raw.replace(/^\/+|\/+$/g, '');
    if (!/^[\w][\w.-]{0,49}$/.test(org ?? '')) throw new Error('Enter your Azure DevOps organization, e.g. contoso');
    const token = text(value.token, 4096).trim();
    if (!token) throw new Error('Paste an Azure DevOps personal access token');
    save({ org, token });
  }
  return status();
}

// git asks GIT_ASKPASS for HTTPS credentials to dev.azure.com (or an
// org.visualstudio.com host): any username, and the token.
const VS_PROMPT = /^(Username|Password) for 'https:\/\/(?:[^@'/]+@)?[\w-]+\.visualstudio\.com'/;
async function credential(prompt) {
  const c = saved();
  if (!c) return null;
  const which =
    asks(prompt, GIT_ORIGIN) ??
    asks(prompt, 'https://dev.azure.com') ??
    { Username: 'user', Password: 'pass' }[VS_PROMPT.exec(prompt)?.[1]];
  if (!which) return null;
  return which === 'user' ? 'git-octa' : c.token;
}

module.exports = {
  id: 'azure',
  name: 'Azure DevOps',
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
