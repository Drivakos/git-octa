// Pull requests and issues for the left panel's Pull Requests and Issues
// sections, from the repository's remotes on GitHub (github.com and
// Enterprise Server), Bitbucket Cloud,
// Bitbucket Data Center, GitLab (gitlab.com and Self-Managed) and Azure
// DevOps. Each provider (electron/hosting/*) gives the same
// shapes; this file picks the provider of each remote and puts them together.
const git = require('./git');
const github = require('./hosting/github');
const { githubEnterprise } = github;
const bitbucket = require('./hosting/bitbucket');
const bitbucketDc = require('./hosting/bitbucket-dc');
const { gitlab, gitlabSelfManaged } = require('./hosting/gitlab');
const azure = require('./hosting/azure');

// A remote belongs to the first provider that knows its URL: the servers set
// up in Preferences come before github.com and gitlab.com.
const PROVIDERS = [githubEnterprise, github, bitbucket, bitbucketDc, gitlabSelfManaged, gitlab, azure];
const provider = (id) => {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown hosting provider: ${id}`);
  return p;
};

// The repository's hosted remotes, origin first, one per repository.
async function hostedRemotes(repo) {
  const remotes = await git.ops.remotes(repo).catch(() => []);
  const ordered = [...remotes.filter((r) => r.name === 'origin'), ...remotes.filter((r) => r.name !== 'origin')];
  const seen = new Set();
  const out = [];
  for (const r of ordered) {
    for (const p of PROVIDERS) {
      const slug = p.slugOf(r.url);
      if (!slug) continue;
      const key = `${p.id}:${slug.toLowerCase()}`;
      if (!seen.has(key)) out.push({ remote: r.name, slug, provider: p });
      seen.add(key);
      break;
    }
  }
  return out;
}

// Everything the sections show. Each repository carries its own error, so
// one private fork doesn't hide the others. `missing` names the providers
// that aren't connected, for the sections' "Connect …" row.
async function list(repo) {
  const remotes = await hostedRemotes(repo);
  if (!remotes.length) return { remotes: [], user: null, connected: false, missing: [], missingIds: [] };
  const used = [...new Set(remotes.map((r) => r.provider))];
  const [users, connections] = await Promise.all([
    Promise.all(used.map((p) => p.user())),
    Promise.all(used.map((p) => p.connected())),
  ]);
  const userOf = (p) => users[used.indexOf(p)] ?? null;
  const repos = await Promise.all(
    remotes.map(async ({ remote, slug, provider: p }) => {
      const base = {
        remote,
        slug,
        provider: p.id,
        providerName: p.name,
        url: p.webUrl(slug),
        links: p.links(slug),
        features: p.features(),
        user: userOf(p),
      };
      try {
        const { pulls, issues, features } = await p.lists(slug, repo);
        return { ...base, features: features ?? base.features, pulls, issues };
      } catch (e) {
        return { ...base, pulls: [], issues: [], error: e.message, errorLink: e.link ?? null };
      }
    }),
  );
  const unconnected = used.filter((p, i) => !connections[i]);
  const missing = [...new Set(unconnected.map((p) => p.name))];
  return {
    remotes: repos,
    // Someone to fill in the "my" filters' @me with.
    user: users.find(Boolean) ?? null,
    connected: !missing.length,
    missing,
    // Their Preferences > Integrations pages.
    missingIds: unconnected.map((p) => p.id),
  };
}

// A panel action on one of the repository's hosted remotes, by remote name.
async function call(repo, action, remote, ...args) {
  const target = (await hostedRemotes(repo)).find((r) => r.remote === remote);
  if (!target) throw new Error("That remote is not one of this repository's hosted remotes");
  const { actions, name } = target.provider;
  if (!Object.hasOwn(actions, action)) throw new Error(`Unknown ${name} action: ${action}`);
  return actions[action]({ slug: target.slug, repo }, ...args);
}

// git's HTTPS prompts: the first provider whose host it is answers.
async function credential(prompt) {
  for (const p of PROVIDERS) {
    const answer = await p.credential(prompt).catch(() => null);
    if (answer != null) return answer;
  }
  return null;
}

// Origins whose connected account git uses ahead of the user's own
// credential helpers (git/run.js).
const connectedOrigins = () => PROVIDERS.map((p) => p.gitOrigin?.()).filter(Boolean);

// Preferences > Integrations, per provider.
const status = (id) => provider(id).status();
const setToken = (id, value) => provider(id).setToken(value);
function connectStart(id) {
  const p = provider(id);
  if (!p.connectStart) throw new Error(`${p.name} has no browser sign-in`);
  return p.connectStart();
}
const connectWait = (id) => provider(id).connectWait();
const connectCancel = (id) => provider(id).connectCancel?.();

// The Clone dialog: the connected account's repositories, newest first
// (Data Center gives no dates and keeps its own order).
async function repos(id) {
  const list = await provider(id).repos();
  return list.sort((a, b) => String(b.updated ?? '').localeCompare(String(a.updated ?? '')));
}

// The Init form: where a new repository can go ({ login, owners: [{ id, name }] }),
// a Bitbucket Cloud workspace's projects, and the repository itself.
const accounts = (id = 'github') => provider(id).accounts();
async function projects(id, owner) {
  const p = provider(id);
  return p.projects ? p.projects(owner) : [];
}
async function createRepo(id, opts) {
  const p = provider(id);
  return { ...(await p.createRepo(opts)), providerName: p.label ?? p.name };
}

// Preferences > SSH: add a public key to the connected account.
const addSshKey = (id, key, title) => provider(id).addSshKey({ key, title });

// github.com always has these: make() leaves them out only for GitHub Enterprise Server.
const githubCom = /** @type {typeof github & Required<Pick<typeof github, 'initTemplates' | 'templateTexts'>>} */ (
  github
);

module.exports = {
  list,
  call,
  credential,
  connectedOrigins,
  status,
  setToken,
  connectStart,
  connectWait,
  connectCancel,
  repos,
  accounts,
  projects,
  createRepo,
  addSshKey,
  // GitHub only: pull request templates, the Init form's templates, and
  // commit avatars.
  templates: github.templates,
  initTemplates: githubCom.initTemplates,
  templateTexts: githubCom.templateTexts,
  slugOf: github.slugOf,
};
