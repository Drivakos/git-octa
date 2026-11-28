// The hosting providers' parts that need no app: remote URLs, git's HTTPS
// prompts, the sections' filters, Bitbucket's and GitLab's OAuth sign-in and
// refresh, and GitLab's, Azure DevOps' and GitHub Enterprise Server's API
// calls against mock servers.
import { createRequire } from 'node:module';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

const APP = path.resolve(import.meta.dirname, '..');
const PORT = 9481;
const CALLBACK = 9482;
Object.assign(process.env, {
  GITOCTA_BITBUCKET_API: `http://127.0.0.1:${PORT}/2.0`,
  GITOCTA_BITBUCKET_WEB: `http://127.0.0.1:${PORT}`,
  GITOCTA_BITBUCKET_CLIENT_ID: 'octa-client',
  GITOCTA_BITBUCKET_CLIENT_SECRET: 'octa-secret',
  GITOCTA_BITBUCKET_CALLBACK_PORT: String(CALLBACK),
  // GitHub goes to the same mock, with a fake token (never the GitHub CLI's).
  GITOCTA_GITHUB_API: `http://127.0.0.1:${PORT}`,
  GITOCTA_GITHUB_WEB: `http://127.0.0.1:${PORT}`,
  GITHUB_TOKEN: 'gh-test',
  // gitlab.com and Azure DevOps under their own paths of the mock.
  GITOCTA_GITLAB_WEB: `http://127.0.0.1:${PORT}/gl`,
  GITOCTA_GITLAB_CLIENT_ID: 'gl-client',
  GITOCTA_GITLAB_CALLBACK_PORT: String(CALLBACK),
  GITOCTA_AZURE_API: `http://127.0.0.1:${PORT}/az`,
});
const require = createRequire(import.meta.url);
const bitbucket = require(APP + '/electron/hosting/bitbucket.js');
const dc = require(APP + '/electron/hosting/bitbucket-dc.js');
const github = require(APP + '/electron/hosting/github.js');
const ghe = github.githubEnterprise;
const { gitlab, gitlabSelfManaged: glsm } = require(APP + '/electron/hosting/gitlab.js');
const azure = require(APP + '/electron/hosting/azure.js');
const hosting = require(APP + '/electron/hosting.js');
const { serverUrl } = require(APP + '/electron/hosting/shared.js');
const { defaultPullRequestFilters, hostLink, matches } = await import(pathToFileURL(APP + '/src/hosting.js').href);

// Credentials kept in memory instead of the app's secrets store.
const memory = (value = '') => {
  const box = { value };
  return { box, store: { get: () => box.value, set: (v) => (box.value = v) } };
};

describe('remote URLs', () => {
  test('GitHub and Bitbucket Cloud', () => {
    assert.equal(github.slugOf('git@github.com:ada/demo.git'), 'ada/demo');
    assert.equal(bitbucket.slugOf('https://ada@bitbucket.org/ada/demo.git'), 'ada/demo');
    assert.equal(bitbucket.slugOf('git@bitbucket.org:team/web-app.git'), 'team/web-app');
    assert.equal(bitbucket.slugOf('https://bitbucket.org/team/web-app'), 'team/web-app');
    assert.equal(bitbucket.slugOf('https://github.com/ada/demo.git'), null);
  });

  test('Bitbucket Data Center, on the configured server only', () => {
    const { store } = memory(JSON.stringify({ url: 'https://git.example.com/bitbucket', username: 'ada', token: 't' }));
    dc.useStore(store);
    assert.equal(dc.slugOf('https://ada@git.example.com/bitbucket/scm/proj/demo.git'), 'PROJ/demo');
    assert.equal(dc.slugOf('ssh://git@git.example.com:7999/proj/demo.git'), 'PROJ/demo');
    assert.equal(dc.slugOf('git@git.example.com:proj/demo.git'), 'PROJ/demo');
    assert.equal(dc.slugOf('https://git.example.com/bitbucket/scm/~ada/notes.git'), '~ada/notes');
    assert.equal(dc.slugOf('https://other.example.com/scm/proj/demo.git'), null);
    assert.equal(dc.slugOf('https://git.example.com/proj/demo.git'), null, 'HTTPS needs /scm/');
    assert.equal(dc.webUrl('PROJ/demo'), 'https://git.example.com/bitbucket/projects/PROJ/repos/demo');
    assert.equal(dc.webUrl('~ADA/notes'), 'https://git.example.com/bitbucket/users/ada/repos/notes');
    dc.useStore(memory().store);
    assert.equal(dc.slugOf('https://git.example.com/bitbucket/scm/proj/demo.git'), null, 'no server set up');
  });
});

describe("git's HTTPS prompts", () => {
  test('a Bitbucket Cloud API token', async () => {
    bitbucket.useStore(memory(JSON.stringify({ kind: 'token', email: 'ada@example.com', token: 'bb' })).store);
    assert.equal(await bitbucket.credential(`Username for 'http://127.0.0.1:${PORT}': `), 'x-bitbucket-api-token-auth');
    assert.equal(await bitbucket.credential(`Password for 'http://ada@127.0.0.1:${PORT}': `), 'bb');
    assert.equal(await bitbucket.credential("Username for 'https://github.com': "), null);
  });

  test('a Data Center server', async () => {
    dc.useStore(
      memory(JSON.stringify({ url: 'https://git.example.com:8443/bb', username: 'ada', token: 'pat' })).store,
    );
    assert.equal(await dc.credential("Username for 'https://git.example.com:8443': "), 'ada');
    assert.equal(await dc.credential("Password for 'https://ada@git.example.com:8443': "), 'pat');
    assert.equal(await dc.credential("Username for 'https://git.example.com': "), null, 'another port');
  });

  test('a self-hosted server must use https, except on this computer', () => {
    for (const ok of ['https://git.example.com', 'http://localhost:7990', 'http://127.0.0.1/x', 'http://[::1]:80'])
      assert.equal(serverUrl(ok, 'e').href, new URL(ok).href, ok);
    for (const bad of ['http://git.example.com', 'http://127.0.0.2', 'http://localhost.example.com', 'ftp://x'])
      assert.throws(() => serverUrl(bad, 'e'), /must start with https:\/\//, bad);
    assert.throws(() => serverUrl('not a url', 'https://git.example.com'), /e\.g\. https:\/\/git\.example\.com/);
  });

  test('Data Center checks its settings', () => {
    dc.useStore(memory().store);
    assert.throws(() => dc.setToken({ url: 'ftp://x', username: 'a', token: 't' }), /https/);
    assert.throws(() => dc.setToken({ url: 'http://x.example', username: 'a', token: 't' }), /https/);
    assert.throws(() => dc.setToken({ url: 'https://x.example', username: '', token: 't' }), /username/);
  });
});

describe('filters', () => {
  const pr = { number: 1, title: 'Fix', author: 'ada', assignees: [], reviewers: ['bob'], labels: [] };
  test('@me is the account on the item’s host', () => {
    assert.equal(matches(pr, 'author:@me', 'pr', 'ada'), true);
    assert.equal(matches(pr, 'author:@me', 'pr', 'bob'), false);
    assert.equal(matches(pr, 'review-requested:@me', 'pr', 'bob'), true);
    assert.equal(matches(pr, 'author:@me', 'pr', null), false, 'nobody signed in');
    assert.equal(matches(pr, '-author:@me', 'pr', 'bob'), true);
  });
  test('defaults: "Assigned To Me" only where pull requests have assignees', () => {
    assert.deepEqual(
      defaultPullRequestFilters(true, false).map((f) => f.name),
      ['My Pull Requests', 'Review Requested', 'All Pull Requests'],
    );
    assert.deepEqual(
      defaultPullRequestFilters(false).map((f) => f.name),
      ['All Pull Requests'],
    );
  });
  test('links fill in their placeholders', () => {
    const repo = { links: bitbucket.links('ada/demo') };
    assert.equal(
      hostLink(repo, 'compare', { branch: 'feature/a b', base: 'main' }),
      `http://127.0.0.1:${PORT}/ada/demo/pull-requests/new?source=feature/a%20b&dest=main`,
    );
    assert.equal(hostLink(repo, 'nope'), null);
  });
});

describe('Bitbucket Cloud OAuth', () => {
  const seen = [];
  let issued = 0;
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    seen.push({ url: req.url, auth: req.headers.authorization, body: new URLSearchParams(raw) });
    res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
    if (req.url === '/site/oauth2/access_token') {
      issued++;
      return res.end(
        JSON.stringify({ access_token: `access-${issued}`, refresh_token: `refresh-${issued}`, expires_in: 7200 }),
      );
    }
    if (req.url === '/2.0/user') return res.end(JSON.stringify({ nickname: 'ada', display_name: 'Ada Lovelace' }));
    res.end('{}');
  });
  before(() => new Promise((r) => server.listen(PORT, '127.0.0.1', r)));
  // Both suites use PORT, so the servers answer with Connection: close: fetch
  // would otherwise reuse a socket of the closed one in the next suite.
  after(() => new Promise((r) => server.close(r)));

  test('signs in through the browser, then refreshes the expired token', async () => {
    const { box, store } = memory();
    bitbucket.useStore(store);
    const start = await bitbucket.connectStart();
    const uri = new URL(start.uri);
    assert.equal(uri.pathname, '/site/oauth2/authorize');
    assert.equal(uri.searchParams.get('client_id'), 'octa-client');
    assert.equal(uri.searchParams.get('response_type'), 'code');
    const waiting = bitbucket.connectWait();
    // The browser comes back with the wrong state, then the right one.
    const wrong = await fetch(`http://127.0.0.1:${CALLBACK}/callback?code=x&state=nope`);
    assert.equal(wrong.status, 400);
    const back = await fetch(
      `http://127.0.0.1:${CALLBACK}/callback?code=the-code&state=${uri.searchParams.get('state')}`,
    );
    assert.equal(back.status, 200);
    const status = await waiting;
    assert.equal(status.login, 'ada');
    assert.equal(status.source, 'oauth');
    const exchange = seen.find((s) => s.url === '/site/oauth2/access_token');
    assert.equal(exchange.auth, 'Basic ' + Buffer.from('octa-client:octa-secret').toString('base64'));
    assert.equal(exchange.body.get('grant_type'), 'authorization_code');
    assert.equal(exchange.body.get('code'), 'the-code');
    assert.equal(seen.find((s) => s.url === '/2.0/user').auth, 'Bearer access-1');
    assert.equal(await bitbucket.credential(`Username for 'http://127.0.0.1:${PORT}': `), 'x-token-auth');

    // Two hours later: the next request refreshes first.
    box.value = JSON.stringify({ ...JSON.parse(box.value), expires: Date.now() - 1 });
    bitbucket.resetToken();
    seen.length = 0;
    assert.equal(await bitbucket.user(), 'ada');
    assert.equal(seen[0].body.get('grant_type'), 'refresh_token');
    assert.equal(seen[0].body.get('refresh_token'), 'refresh-1');
    assert.equal(seen[1].auth, 'Bearer access-2');
    assert.equal(JSON.parse(box.value).refresh, 'refresh-2', 'the new login is kept');
  });

  test('cancelling resolves null and frees the port', async () => {
    bitbucket.useStore(memory().store);
    await bitbucket.connectStart();
    const waiting = bitbucket.connectWait();
    bitbucket.connectCancel();
    assert.equal(await waiting, null);
    await bitbucket.connectStart();
    bitbucket.connectCancel();
  });

  test('a callback port in use fails clearly and opens no sign-in page', async () => {
    bitbucket.useStore(memory().store);
    const squatter = http.createServer();
    await new Promise((r) => squatter.listen(CALLBACK, '127.0.0.1', r));
    try {
      await assert.rejects(bitbucket.connectStart(), new RegExp(`Port ${CALLBACK} is in use`));
      await assert.rejects(bitbucket.connectWait(), /Start connecting first/);
    } finally {
      await new Promise((r) => squatter.close(r));
    }
    await bitbucket.connectStart();
    bitbucket.connectCancel();
  });
});

// The Clone dialog's repository lists, the Init form's new repositories and
// Preferences > SSH's keys, against one mock of all three APIs.
describe('repositories, new repositories and SSH keys', () => {
  const seen = [];
  const dcProjects = { values: [{ key: 'WEB', name: 'Web', type: 'NORMAL' }], isLastPage: true };
  const routes = {
    'GET /user/repos': [
      {
        full_name: 'ada/old',
        description: null,
        private: false,
        clone_url: 'https://github.com/ada/old.git',
        ssh_url: 'git@github.com:ada/old.git',
        updated_at: '2026-01-01T00:00:00Z',
      },
      {
        full_name: 'ada/new',
        description: 'Newest',
        private: true,
        clone_url: 'https://github.com/ada/new.git',
        ssh_url: 'git@github.com:ada/new.git',
        updated_at: '2026-03-01T00:00:00Z',
      },
    ],
    'POST /user/keys': [201, { id: 1 }],
    'GET /2.0/user': { nickname: 'ada', uuid: '{u-1}' },
    'GET /2.0/user/workspaces': {
      values: [{ workspace: { slug: 'ada', name: 'Ada' } }, { workspace: { slug: 'team', name: 'The Team' } }],
    },
    'GET /2.0/repositories/ada': {
      values: [
        {
          full_name: 'ada/notes',
          is_private: true,
          updated_on: '2026-02-01T00:00:00Z',
          links: {
            clone: [
              { name: 'https', href: 'https://ada@bitbucket.org/ada/notes.git' },
              { name: 'ssh', href: 'git@bitbucket.org:ada/notes.git' },
            ],
          },
        },
      ],
    },
    'GET /2.0/repositories/team': {
      values: [{ full_name: 'team/web', description: 'Site', is_private: false, updated_on: '2026-04-01T00:00:00Z' }],
    },
    'GET /2.0/workspaces/team/projects': { values: [{ key: 'WEB', name: 'Web' }] },
    'POST /2.0/repositories/team/new-app': {
      full_name: 'team/new-app',
      links: { html: { href: 'https://bitbucket.org/team/new-app' } },
    },
    'POST /2.0/users/%7Bu-1%7D/ssh-keys': [201, { uuid: '{k-1}' }],
    'GET /dc/rest/api/1.0/users/ada': { name: 'ada' },
    'GET /dc/rest/api/1.0/repos': {
      values: [
        {
          slug: 'demo',
          public: false,
          project: { key: 'WEB' },
          links: {
            clone: [
              { name: 'http', href: 'http://ada@127.0.0.1:9481/dc/scm/web/demo.git' },
              { name: 'ssh', href: 'ssh://git@127.0.0.1:7999/web/demo.git' },
            ],
          },
        },
      ],
      isLastPage: true,
    },
    // An older server: REPO_CREATE isn't a permission it knows.
    'GET /dc/rest/api/1.0/projects': (url) =>
      url.searchParams.get('permission') === 'REPO_CREATE'
        ? [400, { errors: [{ message: 'Unknown permission' }] }]
        : dcProjects,
    'POST /dc/rest/api/1.0/projects/WEB/repos': [
      201,
      {
        slug: 'new-app',
        project: { key: 'WEB' },
        links: {
          self: [{ href: 'http://127.0.0.1:9481/dc/projects/WEB/repos/new-app/browse' }],
          clone: [{ name: 'http', href: 'http://ada@127.0.0.1:9481/dc/scm/web/new-app.git' }],
        },
      },
    ],
    'POST /dc/rest/ssh/1.0/keys': [409, { errors: [{ message: 'This SSH key is already in use.' }] }],
  };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, 'http://x');
    seen.push({
      method: req.method,
      url: req.url,
      auth: req.headers.authorization,
      body: raw ? JSON.parse(raw) : null,
    });
    let out = routes[`${req.method} ${url.pathname}`];
    if (typeof out === 'function') out = out(url, seen.at(-1));
    const [status, body] =
      out === undefined
        ? [404, { message: 'Not Found' }]
        : Array.isArray(out) && typeof out[0] === 'number'
          ? out
          : [200, out];
    res.writeHead(status, { 'content-type': 'application/json', connection: 'close' });
    res.end(JSON.stringify(body));
  });
  const sent = (method, path) => seen.find((s) => s.method === method && s.url.split('?')[0] === path);
  const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKqP3Cr632C2dNhhgKVcon4ldUSAeKiku2yP9O9/bDtY ada@example.com';
  before(() => new Promise((r) => server.listen(PORT, '127.0.0.1', r)));
  // Both suites use PORT, so the servers answer with Connection: close: fetch
  // would otherwise reuse a socket of the closed one in the next suite.
  after(() => new Promise((r) => server.close(r)));

  test('GitHub: the account’s repositories, newest first, and its SSH keys', async () => {
    const list = await hosting.repos('github');
    assert.deepEqual(
      list.map((r) => [r.slug, r.https, r.ssh, r.private, r.description]),
      [
        ['ada/new', 'https://github.com/ada/new.git', 'git@github.com:ada/new.git', true, 'Newest'],
        ['ada/old', 'https://github.com/ada/old.git', 'git@github.com:ada/old.git', false, ''],
      ],
    );
    assert.equal(sent('GET', '/user/repos').url, '/user/repos?per_page=100&sort=updated');
    assert.equal(sent('GET', '/user/repos').auth, 'Bearer gh-test');
    await hosting.addSshKey('github', KEY, 'Git Octa (laptop)');
    assert.deepEqual(sent('POST', '/user/keys').body, { title: 'Git Octa (laptop)', key: KEY });
    routes['POST /user/keys'] = [404, { message: 'Not Found' }];
    await assert.rejects(hosting.addSshKey('github', KEY, 'x'), /write:public_key/);
  });

  test('GitHub: an organization that restricts OAuth apps', async () => {
    const message =
      'Although you appear to have the correct authorization credentials, the `esat` organization has enabled OAuth App access restrictions, meaning that data access to third-parties is limited.';
    const docs = 'https://docs.github.com/articles/restricting-access-to-your-organization-s-data/';
    routes['GET /repos/esat/web/pulls'] = [403, { message, documentation_url: docs }];
    routes['GET /repos/esat/web/issues'] = [403, { message, documentation_url: docs }];
    // GITHUB_TOKEN: the organization has to approve whatever app made it.
    await assert.rejects(github.lists('esat/web'), (e) => {
      assert.equal(e.status, 403);
      assert.match(e.message, /^The esat organization has not approved the app behind GITHUB_TOKEN/);
      assert.deepEqual(e.link, { label: 'How organizations approve apps', url: docs });
      return true;
    });
    // Git Octa's own sign-in: its user can request access.
    github.useStore(memory('gho_signed_in').store);
    try {
      await assert.rejects(github.lists('esat/web'), (e) => {
        assert.match(e.message, /^The esat organization has not approved Git Octa\./);
        assert.equal(e.link.url, `http://127.0.0.1:${PORT}/settings/connections/applications/Ov23liFVas3HMN2yjhI6`);
        return true;
      });
    } finally {
      github.useStore(memory().store);
    }
  });

  // GitHub OAuth apps hand out 8-hour tokens with a refresh token (offline_access).
  test('GitHub: Connect to GitHub keeps the refresh token and refreshes it', async () => {
    const { box, store } = memory();
    github.useStore(store);
    let issued = 0;
    let refreshError = null;
    routes['POST /login/device/code'] = {
      device_code: 'octa-device',
      user_code: 'ABCD-EFGH',
      verification_uri: `http://127.0.0.1:${PORT}/login/device`,
      expires_in: 900,
      interval: 0,
    };
    routes['POST /login/oauth/access_token'] = (_url, { body }) => {
      if (body.grant_type === 'refresh_token' && refreshError) return { error: refreshError };
      issued++;
      return {
        access_token: `gho_access-${issued}`,
        refresh_token: `ghr_refresh-${issued}`,
        expires_in: 28800,
        refresh_token_expires_in: 15897600,
        token_type: 'bearer',
      };
    };
    let rejectOnce = false;
    routes['GET /user'] = () => {
      if (!rejectOnce) return { login: 'ada', name: 'Ada Lovelace' };
      rejectOnce = false;
      return [401, { message: 'Bad credentials' }];
    };
    routes['GET /repos/ada/demo/pulls'] = [];
    routes['GET /repos/ada/demo/issues'] = [];
    const all = (method, path) => seen.filter((s) => s.method === method && s.url.split('?')[0] === path);
    try {
      const start = await github.connectStart();
      assert.deepEqual([start.mode, start.userCode], ['device', 'ABCD-EFGH']);
      const scopes = sent('POST', '/login/device/code').body.scope.split(' ');
      assert.ok(scopes.includes('repo') && scopes.includes('offline_access'), `scopes: ${scopes}`);
      const status = await github.connectWait();
      assert.deepEqual([status.source, status.login], ['saved', 'ada']);
      const kept = JSON.parse(box.value);
      assert.deepEqual([kept.kind, kept.access, kept.refresh], ['oauth', 'gho_access-1', 'ghr_refresh-1']);
      assert.ok(Math.abs(kept.expires - (Date.now() + 28800 * 1000)) < 60000, 'expires in 8 hours');
      assert.equal(sent('GET', '/user').auth, 'Bearer gho_access-1');
      assert.equal(await github.credential(`Password for 'http://x-access-token@127.0.0.1:${PORT}': `), 'gho_access-1');

      // Eight hours later: the next requests share one refresh, then use the new token.
      box.value = JSON.stringify({ ...kept, expires: Date.now() - 1 });
      github.resetToken();
      seen.length = 0;
      await github.lists('ada/demo');
      const refreshes = all('POST', '/login/oauth/access_token');
      assert.equal(refreshes.length, 1, 'one refresh for both requests');
      assert.deepEqual(refreshes[0].body, {
        client_id: 'Ov23liFVas3HMN2yjhI6',
        grant_type: 'refresh_token',
        refresh_token: 'ghr_refresh-1',
      });
      assert.deepEqual(
        [...all('GET', '/repos/ada/demo/pulls'), ...all('GET', '/repos/ada/demo/issues')].map((s) => s.auth),
        ['Bearer gho_access-2', 'Bearer gho_access-2'],
      );
      assert.equal(JSON.parse(box.value).refresh, 'ghr_refresh-2', 'the new pair is kept');

      // GitHub rejects a token that hasn't expired yet: refresh, then retry once.
      seen.length = 0;
      rejectOnce = true;
      assert.equal((await github.status()).login, 'ada');
      assert.deepEqual(
        seen.map((s) => [s.method, s.url, s.auth ?? s.body?.refresh_token]),
        [
          ['GET', '/user', 'Bearer gho_access-2'],
          ['POST', '/login/oauth/access_token', 'ghr_refresh-2'],
          ['GET', '/user', 'Bearer gho_access-3'],
        ],
      );

      // The refresh token is no good any more: connect again.
      refreshError = 'bad_refresh_token';
      box.value = JSON.stringify({ ...JSON.parse(box.value), expires: Date.now() - 1 });
      github.resetToken();
      const expired = await github.status();
      assert.equal(expired.source, 'saved');
      assert.equal(expired.error, 'GitHub sign-in expired. Connect again in Preferences > Integrations.');
      assert.equal(expired.reconnect, true);
      // The sections still load: the lists say what's wrong.
      assert.equal(await github.user(), null);
      assert.equal(await github.connected(), true);
      await assert.rejects(github.lists('ada/demo'), { status: 401, message: expired.error });

      // A token saved before refresh tokens (or a pasted one) is used as it is.
      github.useStore(memory('gho_old').store);
      seen.length = 0;
      await github.lists('ada/demo');
      assert.deepEqual(all('POST', '/login/oauth/access_token'), []);
      assert.equal(sent('GET', '/repos/ada/demo/pulls').auth, 'Bearer gho_old');
      rejectOnce = true;
      const rejected = await github.status();
      assert.match(rejected.error, /^GitHub rejected the token/);
      assert.equal(rejected.reconnect, true);
      assert.deepEqual(all('POST', '/login/oauth/access_token'), [], 'nothing to refresh');
    } finally {
      github.useStore(memory().store);
    }
  });

  test('Bitbucket Cloud: repositories per workspace, a new repository, an SSH key', async () => {
    bitbucket.useStore(memory(JSON.stringify({ kind: 'token', email: 'ada@example.com', token: 'bb' })).store);
    const list = await hosting.repos('bitbucket');
    assert.deepEqual(
      list.map((r) => [r.slug, r.https, r.ssh, r.private]),
      [
        ['team/web', `http://127.0.0.1:${PORT}/team/web.git`, null, false],
        ['ada/notes', `http://127.0.0.1:${PORT}/ada/notes.git`, 'git@bitbucket.org:ada/notes.git', true],
      ],
    );
    assert.equal(
      sent('GET', '/2.0/repositories/ada').url,
      '/2.0/repositories/ada?role=member&pagelen=100&sort=-updated_on',
    );

    assert.deepEqual(await hosting.accounts('bitbucket'), {
      login: 'ada',
      owners: [
        { id: 'ada', name: 'Ada' },
        { id: 'team', name: 'The Team' },
      ],
    });
    assert.deepEqual(await hosting.projects('bitbucket', 'team'), [{ id: 'WEB', name: 'Web' }]);
    const created = await hosting.createRepo('bitbucket', {
      owner: 'team',
      project: 'WEB',
      name: 'New-App',
      description: 'An app',
      private: true,
    });
    assert.deepEqual(created, {
      url: 'https://bitbucket.org/team/new-app',
      cloneUrl: `http://127.0.0.1:${PORT}/team/new-app.git`,
      slug: 'team/new-app',
      providerName: 'Bitbucket',
    });
    assert.deepEqual(sent('POST', '/2.0/repositories/team/new-app').body, {
      scm: 'git',
      name: 'New-App',
      is_private: true,
      description: 'An app',
      project: { key: 'WEB' },
    });
    await assert.rejects(hosting.createRepo('bitbucket', { owner: 'team', name: 'a b' }), /letters, digits/);

    await hosting.addSshKey('bitbucket', KEY, 'Git Octa (laptop)');
    assert.deepEqual(sent('POST', '/2.0/users/%7Bu-1%7D/ssh-keys').body, { key: KEY, label: 'Git Octa (laptop)' });
    assert.ok(
      seen
        .filter((s) => s.url.startsWith('/2.0/'))
        .every((s) => s.auth === 'Basic ' + Buffer.from('ada@example.com:bb').toString('base64')),
    );
  });

  test('Bitbucket Data Center: readable repositories, projects to create in, SSH key errors', async () => {
    dc.useStore(memory(JSON.stringify({ url: `http://127.0.0.1:${PORT}/dc`, username: 'ada', token: 'pat' })).store);
    assert.deepEqual(await hosting.repos('bitbucket-dc'), [
      {
        slug: 'WEB/demo',
        description: '',
        private: true,
        https: 'http://ada@127.0.0.1:9481/dc/scm/web/demo.git',
        ssh: 'ssh://git@127.0.0.1:7999/web/demo.git',
        updated: null,
      },
    ]);
    assert.equal(
      sent('GET', '/dc/rest/api/1.0/repos').url,
      '/dc/rest/api/1.0/repos?permission=REPO_READ&limit=100&start=0',
    );
    assert.deepEqual(await hosting.accounts('bitbucket-dc'), {
      login: 'ada',
      owners: [
        { id: 'WEB', name: 'Web (WEB)' },
        { id: '~ADA', name: 'ada (personal)' },
      ],
    });
    const created = await hosting.createRepo('bitbucket-dc', { owner: 'WEB', name: 'new-app', private: true });
    assert.deepEqual(created, {
      url: 'http://127.0.0.1:9481/dc/projects/WEB/repos/new-app/browse',
      cloneUrl: 'http://ada@127.0.0.1:9481/dc/scm/web/new-app.git',
      slug: 'WEB/new-app',
      providerName: 'Bitbucket Data Center',
    });
    assert.deepEqual(sent('POST', '/dc/rest/api/1.0/projects/WEB/repos').body, { name: 'new-app', scmId: 'git' });
    await assert.rejects(hosting.addSshKey('bitbucket-dc', KEY, 'Git Octa (laptop)'), /already in use/);
    assert.deepEqual(sent('POST', '/dc/rest/ssh/1.0/keys').body, { text: KEY, label: 'Git Octa (laptop)' });
    assert.ok(seen.filter((s) => s.url.startsWith('/dc/')).every((s) => s.auth === 'Bearer pat'));
  });

  test('not connected', async () => {
    bitbucket.useStore(memory().store);
    dc.useStore(memory().store);
    await assert.rejects(hosting.repos('bitbucket'), /Connect Bitbucket/);
    await assert.rejects(hosting.repos('bitbucket-dc'), /Set up Bitbucket Data Center/);
    assert.deepEqual(await hosting.accounts('bitbucket'), { login: null, owners: [] });
  });
});

describe('GitLab and Azure DevOps remotes and prompts', () => {
  test('gitlab.com and a Self-Managed server', () => {
    assert.equal(gitlab.slugOf('git@gitlab.com:group/sub/proj.git'), 'group/sub/proj');
    assert.equal(gitlab.slugOf('https://gitlab.com/ada/demo.git'), 'ada/demo');
    assert.equal(gitlab.slugOf('ssh://git@gitlab.com/ada/demo.git'), 'ada/demo');
    assert.equal(gitlab.slugOf('https://gitlab.com/ada/demo/-/tree/main'), null);
    assert.equal(gitlab.slugOf('https://gitlab.com/ada'), null, 'a project needs a namespace');
    assert.equal(gitlab.slugOf('https://github.com/ada/demo.git'), null);
    glsm.useStore(memory(JSON.stringify({ kind: 'token', url: 'https://git.example.com/gitlab', token: 't' })).store);
    assert.equal(glsm.slugOf('https://ada@git.example.com/gitlab/team/app.git'), 'team/app');
    assert.equal(glsm.slugOf('git@git.example.com:team/app.git'), 'team/app', 'SSH paths have no root');
    assert.equal(glsm.slugOf('https://git.example.com/team/app.git'), null, 'HTTPS needs the root');
    assert.equal(glsm.slugOf('https://git.example.com:8443/gitlab/team/app.git'), null, 'another port');
    assert.equal(glsm.webUrl('team/app'), 'https://git.example.com/gitlab/team/app');
    glsm.useStore(memory().store);
    assert.equal(glsm.slugOf('https://git.example.com/gitlab/team/app.git'), null, 'no server set up');
  });

  test('Azure DevOps, old and new addresses', () => {
    assert.equal(azure.slugOf('https://ada@dev.azure.com/ada/Web%20Site/_git/app'), 'ada/Web Site/app');
    assert.equal(azure.slugOf('git@ssh.dev.azure.com:v3/ada/Web%20Site/app'), 'ada/Web Site/app');
    assert.equal(azure.slugOf('https://contoso.visualstudio.com/DefaultCollection/Web/_git/app'), 'contoso/Web/app');
    assert.equal(azure.slugOf('contoso@vs-ssh.visualstudio.com:v3/contoso/Web/app'), 'contoso/Web/app');
    assert.equal(azure.slugOf('https://dev.azure.com/ada/_git/app'), 'ada/app/app', 'project named after the repo');
    assert.equal(azure.slugOf('https://dev.azure.com/ada/Web/_git/app/branches'), null);
    assert.equal(azure.webUrl('ada/Web Site/app'), `http://127.0.0.1:${PORT}/az/ada/Web%20Site/_git/app`);
  });

  test("git's HTTPS prompts", async () => {
    gitlab.useStore(memory(JSON.stringify({ kind: 'token', token: 'glpat' })).store);
    assert.equal(await gitlab.credential(`Username for 'http://127.0.0.1:${PORT}': `), 'oauth2');
    assert.equal(await gitlab.credential(`Password for 'http://oauth2@127.0.0.1:${PORT}': `), 'glpat');
    assert.equal(await gitlab.credential("Username for 'https://github.com': "), null);
    glsm.useStore(memory(JSON.stringify({ kind: 'token', url: 'https://git.example.com:8443/gl', token: 'sm' })).store);
    assert.equal(await glsm.credential("Password for 'https://ada@git.example.com:8443': "), 'sm');
    assert.equal(await glsm.credential("Password for 'https://ada@git.example.com': "), null, 'another port');
    azure.useStore(memory(JSON.stringify({ org: 'ada', token: 'azp' })).store);
    assert.equal(await azure.credential("Password for 'https://ada@dev.azure.com': "), 'azp');
    assert.equal(await azure.credential("Username for 'https://contoso.visualstudio.com': "), 'git-octa');
    assert.equal(await azure.credential("Password for 'https://github.com': "), null);
  });

  test('settings are checked', () => {
    glsm.useStore(memory().store);
    assert.throws(() => glsm.setToken({ url: 'ftp://x', token: 't' }), /https/);
    assert.throws(() => glsm.setToken({ url: 'http://gitlab.example.com', token: 't' }), /https/);
    assert.throws(() => glsm.setToken({ url: 'https://x.example', token: ' ' }), /token/);
    azure.useStore(memory().store);
    assert.throws(() => azure.setToken({ org: 'a b', token: 't' }), /organization/);
    const { box, store } = memory();
    azure.useStore(store);
    azure.setToken({ org: 'https://contoso.visualstudio.com/', token: 'x' }).catch(() => {});
    assert.equal(JSON.parse(box.value).org, 'contoso');
    azure.setToken({ org: 'https://dev.azure.com/fabrikam/Web', token: 'x' }).catch(() => {});
    assert.equal(JSON.parse(box.value).org, 'fabrikam');
  });
});

// GitLab's and Azure DevOps' API calls against one mock: a route is
// 'METHOD /path' (its encoded path), answering a body, [status, body], or a
// function of the URL and the request body.
describe('GitLab and Azure DevOps APIs', () => {
  const seen = [];
  const routes = {};
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, 'http://x');
    const ct = req.headers['content-type'] ?? '';
    const body = raw ? (ct.includes('json') ? JSON.parse(raw) : new URLSearchParams(raw)) : null;
    seen.push({ method: req.method, url: req.url, path: url.pathname, auth: req.headers.authorization, body });
    let out = routes[`${req.method} ${url.pathname}`];
    if (typeof out === 'function') out = out(url, body);
    const [status, reply] =
      out === undefined
        ? [404, { message: '404 Not Found' }]
        : Array.isArray(out) && typeof out[0] === 'number'
          ? out
          : [200, out];
    res.writeHead(status, { 'content-type': 'application/json', connection: 'close' });
    res.end(JSON.stringify(reply));
  });
  const sent = (method, path) => seen.findLast((s) => s.method === method && s.path === path);
  before(() => new Promise((r) => server.listen(PORT, '127.0.0.1', r)));
  after(() => new Promise((r) => server.close(r)));

  const GL = '/gl/api/v4';
  const P = `${GL}/projects/team%2Fapp`;
  const person = (username, id) => ({ id, username, name: username.toUpperCase(), avatar_url: null });

  test('GitLab: merge requests from the project and a fork, and issues', async () => {
    gitlab.useStore(memory(JSON.stringify({ kind: 'token', token: 'glpat' })).store);
    Object.assign(routes, {
      [`GET ${P}/merge_requests`]: [
        {
          iid: 7,
          title: 'Add login',
          web_url: 'https://gitlab.com/team/app/-/merge_requests/7',
          author: person('ada', 1),
          assignees: [person('ada', 1)],
          reviewers: [person('bob', 2)],
          labels: ['auth'],
          draft: false,
          source_branch: 'feature/login',
          target_branch: 'main',
          sha: 'a'.repeat(40),
          source_project_id: 1,
          target_project_id: 1,
          created_at: '2026-10-01T00:00:00Z',
          updated_at: '2026-10-02T00:00:00Z',
        },
        {
          iid: 8,
          title: 'Fix typo',
          author: person('eve', 3),
          draft: true,
          source_branch: 'typo',
          target_branch: 'main',
          sha: 'b'.repeat(40),
          source_project_id: 9,
          target_project_id: 1,
        },
      ],
      [`GET ${GL}/projects/9`]: { path_with_namespace: 'eve/app', http_url_to_repo: 'https://gitlab.com/eve/app.git' },
      [`GET ${P}/issues`]: [
        {
          iid: 3,
          title: 'Crash',
          web_url: 'https://gitlab.com/team/app/-/issues/3',
          author: person('bob', 2),
          assignees: [],
          labels: ['bug'],
          milestone: { title: 'v1' },
          user_notes_count: 2,
        },
      ],
    });
    const { pulls, issues, features } = await gitlab.lists('team/app');
    assert.equal(features, undefined, 'issues are on');
    assert.deepEqual(
      pulls.map((p) => [
        p.number,
        p.author,
        p.reviewers,
        p.labels,
        p.draft,
        p.head.repo,
        p.head.owner,
        p.head.cloneUrl,
      ]),
      [
        [7, 'ada', ['bob'], ['auth'], false, 'team/app', 'team', null],
        [8, 'eve', [], [], true, 'eve/app', 'eve', 'https://gitlab.com/eve/app.git'],
      ],
    );
    assert.deepEqual(issues, [
      {
        number: 3,
        title: 'Crash',
        url: 'https://gitlab.com/team/app/-/issues/3',
        author: 'bob',
        assignees: [],
        labels: ['bug'],
        milestone: 'v1',
        comments: 2,
        created: undefined,
        updated: undefined,
      },
    ]);
    assert.equal(sent('GET', `${P}/merge_requests`).url, `${P}/merge_requests?state=opened&per_page=100`);
    assert.equal(sent('GET', `${P}/merge_requests`).auth, 'Bearer glpat');
    // Issues turned off in the project: no Issues section for it.
    routes[`GET ${P}/issues`] = [403, { message: '403 Forbidden' }];
    const off = await gitlab.lists('team/app');
    assert.equal(off.features.issues, false);
  });

  test('GitLab: one merge request, and what the panel does with it', async () => {
    gitlab.useStore(memory(JSON.stringify({ kind: 'token', token: 'glpat' })).store);
    const M = `${P}/merge_requests/7`;
    Object.assign(routes, {
      [`GET ${M}`]: {
        iid: 7,
        title: 'Add login',
        description: 'Adds a login form',
        state: 'opened',
        author: person('ada', 1),
        reviewers: [person('bob', 2), person('cy', 4)],
        source_branch: 'feature/login',
        target_branch: 'main',
        source_project_id: 1,
        target_project_id: 1,
        detailed_merge_status: 'not_approved',
        diff_refs: { base_sha: 'c'.repeat(40), head_sha: 'a'.repeat(40) },
        head_pipeline: { id: 5, project_id: 1, status: 'running', web_url: 'https://gitlab.com/p/5' },
      },
      [`GET ${M}/notes`]: [
        { id: 1, system: true, body: 'added 1 commit', author: person('ada', 1) },
        { id: 2, body: 'Looks good', author: person('bob', 2), created_at: '2026-10-03T00:00:00Z' },
      ],
      [`GET ${M}/approvals`]: { approved_by: [{ user: person('bob', 2) }] },
      [`GET ${M}/diffs`]: [
        { old_path: 'a.js', new_path: 'a.js', diff: '@@ -1 +1,2 @@\n-a\n+b\n+c\n' },
        { old_path: 'b.js', new_path: 'c.js', renamed_file: true, diff: '' },
        { old_path: 'new.md', new_path: 'new.md', new_file: true, diff: '@@ -0,0 +1 @@\n+hi\n' },
      ],
      [`GET ${M}/commits`]: [{ id: 'x' }, { id: 'y' }],
      [`GET ${P}`]: {
        id: 1,
        default_branch: 'main',
        merge_method: 'ff',
        squash_option: 'default_off',
        permissions: { project_access: { access_level: 30 } },
      },
      [`GET ${GL}/projects/1/pipelines/5/jobs`]: [
        { name: 'unit', stage: 'test', status: 'success', web_url: 'https://gitlab.com/j/1' },
        { name: 'lint', stage: 'test', status: 'running', web_url: 'https://gitlab.com/j/2' },
      ],
      [`GET ${P}/labels`]: [{ name: 'auth' }],
      [`GET ${P}/members/all`]: [person('ada', 1), person('bob', 2)],
      [`PUT ${M}/merge`]: { state: 'merged' },
      [`POST ${M}/approve`]: [201, {}],
      [`POST ${M}/notes`]: [201, { id: 9, body: 'Ship it', author: person('ada', 1) }],
      [`PUT ${P}/issues/3`]: { state: 'closed' },
      [`DELETE ${P}/repository/branches/feature%2Flogin`]: [204, null],
      [`POST ${P}/merge_requests`]: [201, { iid: 12, web_url: 'https://gitlab.com/team/app/-/merge_requests/12' }],
    });
    const pr = await gitlab.actions.pullRequest({ slug: 'team/app' }, 7);
    assert.equal(pr.state, 'open');
    assert.equal(pr.mergeable, false);
    assert.deepEqual(pr.blockers, ['It needs approval.']);
    assert.deepEqual(pr.reviewers, ['cy'], 'bob approved');
    assert.deepEqual(
      pr.reviews.map((r) => [r.user.login, r.state]),
      [['bob', 'APPROVED']],
    );
    assert.deepEqual(
      pr.comments.map((c) => c.body),
      ['Looks good'],
      'system notes left out',
    );
    assert.deepEqual(pr.mergeMethods, { merge: false, squash: true, ff: true });
    assert.deepEqual(pr.stats, { commits: 2, additions: 3, deletions: 1, files: 3 });
    assert.deepEqual(
      pr.files.map((f) => [f.path, f.orig, f.status, f.additions, f.deletions]),
      [
        ['a.js', null, 'modified', 2, 1],
        ['c.js', 'b.js', 'renamed', 0, 0],
        ['new.md', null, 'added', 1, 0],
      ],
    );
    assert.deepEqual(
      pr.checks.map((c) => [c.name, c.state]),
      [
        ['test: unit', 'success'],
        ['test: lint', 'pending'],
      ],
    );
    assert.equal(pr.base.sha, 'c'.repeat(40));

    const info = await gitlab.actions.repoInfo({ slug: 'team/app' });
    assert.deepEqual(info, {
      defaultBranch: 'main',
      canPush: true,
      mergeMethods: { merge: false, squash: true, ff: true },
      labels: ['auth'],
      assignees: ['ada', 'bob'],
    });

    await gitlab.actions.merge({ slug: 'team/app' }, 7, {
      method: 'squash',
      title: 'Add login (!7)',
      message: '',
      sha: 'a'.repeat(40),
    });
    assert.deepEqual(sent('PUT', `${M}/merge`).body, {
      squash: true,
      sha: 'a'.repeat(40),
      squash_commit_message: 'Add login (!7)',
    });
    await gitlab.actions.review({ slug: 'team/app' }, 7, 'APPROVE', 'Ship it');
    assert.deepEqual(sent('POST', `${M}/notes`).body, { body: 'Ship it' });
    assert.ok(sent('POST', `${M}/approve`));
    await assert.rejects(gitlab.actions.review({ slug: 'team/app' }, 7, 'REQUEST_CHANGES', ''), /can't take/);
    await gitlab.actions.setState({ slug: 'team/app' }, 3, 'issue', 'closed');
    assert.deepEqual(sent('PUT', `${P}/issues/3`).body, { state_event: 'close' });
    await gitlab.actions.deleteBranch({ slug: 'team/app' }, 'feature/login');
    assert.ok(sent('DELETE', `${P}/repository/branches/feature%2Flogin`));
    const made = await gitlab.actions.createPullRequest(
      { slug: 'team/app' },
      {
        headBranch: 'feature/login',
        headRepo: 'team/app',
        base: 'main',
        title: 'Add login',
        body: 'Body',
        draft: true,
        reviewers: ['bob', 'zed'],
        assignees: ['ada'],
        labels: ['auth', 'ui'],
      },
    );
    assert.deepEqual(made, {
      number: 12,
      url: 'https://gitlab.com/team/app/-/merge_requests/12',
      warnings: ['Reviewers: zed is not a member of the project'],
    });
    assert.deepEqual(sent('POST', `${P}/merge_requests`).body, {
      source_branch: 'feature/login',
      target_branch: 'main',
      title: 'Draft: Add login',
      description: 'Body',
      reviewer_ids: [2],
      assignee_ids: [1],
      labels: 'auth,ui',
    });
  });

  test('GitLab: OAuth sign-in with PKCE, then a refresh', async () => {
    const { box, store } = memory();
    gitlab.useStore(store);
    let issued = 0;
    routes['POST /gl/oauth/token'] = () => {
      issued++;
      return { access_token: `gl-access-${issued}`, refresh_token: `gl-refresh-${issued}`, expires_in: 7200 };
    };
    routes[`GET ${GL}/user`] = { username: 'ada', name: 'Ada Lovelace', avatar_url: 'https://evil.example/a.png' };
    const start = await gitlab.connectStart();
    const uri = new URL(start.uri);
    assert.equal(uri.pathname, '/gl/oauth/authorize');
    assert.equal(uri.searchParams.get('client_id'), 'gl-client');
    assert.equal(uri.searchParams.get('redirect_uri'), `http://127.0.0.1:${CALLBACK}/callback`);
    assert.equal(uri.searchParams.get('scope'), 'api');
    assert.equal(uri.searchParams.get('code_challenge_method'), 'S256');
    const waiting = gitlab.connectWait();
    await fetch(`http://127.0.0.1:${CALLBACK}/callback?code=gl-code&state=${uri.searchParams.get('state')}`);
    const status = await waiting;
    assert.equal(status.login, 'ada');
    assert.equal(status.source, 'oauth');
    assert.equal(status.avatar, null, 'pictures from hosts the renderer refuses are left out');
    const exchange = sent('POST', '/gl/oauth/token').body;
    assert.equal(exchange.get('grant_type'), 'authorization_code');
    assert.equal(exchange.get('code'), 'gl-code');
    const { createHash } = await import('node:crypto');
    assert.equal(
      createHash('sha256').update(exchange.get('code_verifier')).digest('base64url'),
      uri.searchParams.get('code_challenge'),
    );
    assert.equal(await gitlab.credential(`Password for 'http://oauth2@127.0.0.1:${PORT}': `), 'gl-access-1');

    box.value = JSON.stringify({ ...JSON.parse(box.value), expires: Date.now() - 1 });
    gitlab.resetToken();
    assert.equal(await gitlab.user(), 'ada');
    assert.equal(sent('POST', '/gl/oauth/token').body.get('refresh_token'), 'gl-refresh-1');
    assert.equal(sent('GET', `${GL}/user`).auth, 'Bearer gl-access-2');
  });

  test('GitLab: projects to clone, namespaces to create in, SSH keys', async () => {
    gitlab.useStore(memory(JSON.stringify({ kind: 'token', token: 'glpat' })).store);
    Object.assign(routes, {
      [`GET ${GL}/user`]: { username: 'ada' },
      [`GET ${GL}/projects`]: [
        {
          path_with_namespace: 'team/app',
          description: 'App',
          visibility: 'internal',
          http_url_to_repo: 'https://gitlab.com/team/app.git',
          ssh_url_to_repo: 'git@gitlab.com:team/app.git',
          last_activity_at: '2026-10-01T00:00:00Z',
        },
      ],
      [`GET ${GL}/groups`]: [{ id: 42, full_path: 'team' }],
      [`POST ${GL}/projects`]: [
        201,
        {
          web_url: 'https://gitlab.com/team/new-app',
          http_url_to_repo: 'https://gitlab.com/team/new-app.git',
          path_with_namespace: 'team/new-app',
        },
      ],
      [`POST ${GL}/user/keys`]: [201, { id: 1 }],
    });
    assert.deepEqual(await hosting.repos('gitlab'), [
      {
        slug: 'team/app',
        description: 'App',
        private: true,
        https: 'https://gitlab.com/team/app.git',
        ssh: 'git@gitlab.com:team/app.git',
        updated: '2026-10-01T00:00:00Z',
      },
    ]);
    assert.deepEqual(await hosting.accounts('gitlab'), {
      login: 'ada',
      owners: [
        { id: 'ada', name: 'ada (personal)' },
        { id: 'group:42', name: 'team' },
      ],
    });
    assert.deepEqual(await hosting.createRepo('gitlab', { owner: 'group:42', name: 'new-app', private: true }), {
      url: 'https://gitlab.com/team/new-app',
      cloneUrl: 'https://gitlab.com/team/new-app.git',
      slug: 'team/new-app',
      providerName: 'GitLab',
    });
    assert.deepEqual(sent('POST', `${GL}/projects`).body, {
      name: 'new-app',
      path: 'new-app',
      description: '',
      visibility: 'private',
      namespace_id: 42,
    });
    await hosting.addSshKey('gitlab', 'ssh-ed25519 AAAA ada', 'Git Octa (laptop)');
    assert.deepEqual(sent('POST', `${GL}/user/keys`).body, { title: 'Git Octa (laptop)', key: 'ssh-ed25519 AAAA ada' });
    // A Self-Managed server answers at its own address.
    glsm.useStore(memory(JSON.stringify({ kind: 'token', url: `http://127.0.0.1:${PORT}/glsm`, token: 'sm' })).store);
    routes['GET /glsm/api/v4/user'] = { username: 'ada', name: 'Ada' };
    const sm = await hosting.status('gitlab-sm');
    assert.equal(sm.login, 'ada');
    assert.equal(sent('GET', '/glsm/api/v4/user').auth, 'Bearer sm');
    glsm.useStore(memory().store);
    await assert.rejects(hosting.repos('gitlab-sm'), /Connect GitLab Self-Managed/);
  });

  const AZ = '/az/ada/Web%20Site/_apis/git/repositories/app';
  test('Azure DevOps: pull requests, one in detail, and what the panel does with it', async () => {
    azure.useStore(memory(JSON.stringify({ org: 'ada', token: 'azp' })).store);
    const pr = {
      pullRequestId: 4,
      title: 'Add login',
      description: 'Body',
      status: 'active',
      createdBy: { uniqueName: 'ada@example.com', displayName: 'Ada' },
      reviewers: [
        { id: 'u-bob', uniqueName: 'bob@example.com', vote: 10 },
        { id: 'u-cy', uniqueName: 'cy@example.com', vote: 0 },
        { id: 't-1', uniqueName: '[Web]\\Team', vote: 0, isContainer: true },
      ],
      labels: [{ name: 'auth', active: true }],
      isDraft: false,
      sourceRefName: 'refs/heads/feature/login',
      targetRefName: 'refs/heads/main',
      lastMergeSourceCommit: { commitId: 'a'.repeat(40) },
      lastMergeTargetCommit: { commitId: 'c'.repeat(40) },
      mergeStatus: 'succeeded',
      creationDate: '2026-10-01T00:00:00Z',
    };
    let completes = 0;
    Object.assign(routes, {
      'GET /az/ada/_apis/connectionData': {
        authenticatedUser: {
          id: 'u-ada',
          providerDisplayName: 'Ada',
          properties: { Account: { $value: 'ada@example.com' } },
        },
      },
      [`GET ${AZ}/pullrequests`]: { value: [pr] },
      [`GET ${AZ}/pullrequests/4`]: () => (completes ? { ...pr, status: 'completed' } : pr),
      [`GET ${AZ}/pullrequests/4/threads`]: {
        value: [
          { id: 1, comments: [{ id: 1, content: 'Voted', commentType: 'system', author: {} }] },
          {
            id: 2,
            comments: [
              {
                id: 1,
                content: 'Nice',
                commentType: 'text',
                author: { uniqueName: 'bob@example.com' },
                publishedDate: '2026-10-02',
              },
            ],
          },
        ],
      },
      [`GET ${AZ}/pullrequests/4/iterations`]: { value: [{ id: 1 }, { id: 2 }] },
      [`GET ${AZ}/pullrequests/4/iterations/2/changes`]: {
        changeEntries: [
          { changeType: 'edit', item: { path: '/a.js' } },
          { changeType: 'rename', item: { path: '/c.js' }, originalPath: '/b.js' },
          { changeType: 'add', item: { path: '/src', isFolder: true } },
        ],
      },
      [`GET ${AZ}/pullrequests/4/commits`]: { value: [{ commitId: 'x' }] },
      [`GET ${AZ}/pullrequests/4/statuses`]: {
        value: [
          { context: { genre: 'ci', name: 'build' }, state: 'pending' },
          { context: { genre: 'ci', name: 'build' }, state: 'succeeded', targetUrl: 'https://x/1' },
        ],
      },
      [`PATCH ${AZ}/pullrequests/4`]: () => {
        completes++;
        return pr;
      },
      [`PUT ${AZ}/pullrequests/4/reviewers/u-ada`]: { vote: 10 },
      [`POST ${AZ}/pullrequests/4/threads`]: { id: 3, comments: [{ id: 1, content: 'Ok', author: {} }] },
      [`GET ${AZ}/refs`]: { value: [{ name: 'refs/heads/feature/login', objectId: 'a'.repeat(40) }] },
      [`POST ${AZ}/refs`]: { value: [{ success: true }] },
    });
    assert.equal(await azure.user(), 'ada@example.com');
    const { pulls } = await azure.lists('ada/Web Site/app');
    assert.deepEqual(
      pulls.map((p) => [p.number, p.author, p.reviewers, p.labels, p.head.ref, p.base.ref, p.url]),
      [
        [
          4,
          'ada@example.com',
          ['cy@example.com'],
          ['auth'],
          'feature/login',
          'main',
          `http://127.0.0.1:${PORT}/az/ada/Web%20Site/_git/app/pullrequest/4`,
        ],
      ],
    );
    assert.equal(
      sent('GET', `${AZ}/pullrequests`).url,
      `${AZ}/pullrequests?searchCriteria.status=active&$top=100&$skip=0&api-version=7.1`,
    );
    assert.equal(sent('GET', `${AZ}/pullrequests`).auth, 'Basic ' + Buffer.from(':azp').toString('base64'));

    const d = await azure.actions.pullRequest({ slug: 'ada/Web Site/app' }, 4);
    assert.equal(d.mergeable, true);
    assert.deepEqual(
      d.comments.map((c) => c.body),
      ['Nice'],
    );
    assert.deepEqual(
      d.reviews.map((r) => [r.user.login, r.state]),
      [['bob@example.com', 'APPROVED']],
    );
    assert.deepEqual(
      d.files.map((f) => [f.path, f.orig, f.status]),
      [
        ['a.js', null, 'modified'],
        ['c.js', 'b.js', 'renamed'],
      ],
    );
    assert.deepEqual(d.checks, [{ name: 'ci/build', state: 'success', url: 'https://x/1' }]);
    assert.deepEqual(d.stats, { commits: 1, additions: null, deletions: null, files: 2 });

    await azure.actions.merge({ slug: 'ada/Web Site/app' }, 4, {
      method: 'squash',
      title: 'Add login',
      message: '',
      sha: 'a'.repeat(40),
    });
    assert.deepEqual(sent('PATCH', `${AZ}/pullrequests/4`).body, {
      status: 'completed',
      lastMergeSourceCommit: { commitId: 'a'.repeat(40) },
      completionOptions: { mergeStrategy: 'squash', deleteSourceBranch: false, mergeCommitMessage: 'Add login' },
    });
    await azure.actions.review({ slug: 'ada/Web Site/app' }, 4, 'APPROVE', 'Ok');
    assert.deepEqual(sent('PUT', `${AZ}/pullrequests/4/reviewers/u-ada`).body, { vote: 10 });
    assert.equal(sent('POST', `${AZ}/pullrequests/4/threads`).body.comments[0].content, 'Ok');
    await azure.actions.deleteBranch({ slug: 'ada/Web Site/app' }, 'feature/login');
    assert.deepEqual(sent('POST', `${AZ}/refs`).body, [
      { name: 'refs/heads/feature/login', oldObjectId: 'a'.repeat(40), newObjectId: '0'.repeat(40) },
    ]);
    await assert.rejects(azure.actions.setState({ slug: 'ada/Web Site/app' }, 1, 'issue', 'closed'), /Azure Boards/);
  });

  test('Azure DevOps: repositories, projects, a new repository, no SSH key API', async () => {
    azure.useStore(memory(JSON.stringify({ org: 'ada', token: 'azp' })).store);
    Object.assign(routes, {
      'GET /az/ada/_apis/git/repositories': {
        value: [
          {
            name: 'app',
            project: { name: 'Web Site', visibility: 'private', lastUpdateTime: '2026-10-01T00:00:00Z' },
            remoteUrl: 'https://ada@dev.azure.com/ada/Web%20Site/_git/app',
            sshUrl: 'git@ssh.dev.azure.com:v3/ada/Web%20Site/app',
          },
          { name: 'old', project: { name: 'Web Site' }, isDisabled: true },
        ],
      },
      'GET /az/ada/_apis/projects': { value: [{ name: 'Web Site' }] },
      'GET /az/ada/_apis/projects/Web%20Site': { id: 'p-1', name: 'Web Site' },
      'POST /az/ada/Web%20Site/_apis/git/repositories': [
        201,
        { name: 'new-app', webUrl: 'https://dev.azure.com/ada/Web%20Site/_git/new-app', remoteUrl: 'https://r' },
      ],
    });
    assert.deepEqual(await hosting.repos('azure'), [
      {
        slug: 'ada/Web Site/app',
        description: '',
        private: true,
        https: 'https://ada@dev.azure.com/ada/Web%20Site/_git/app',
        ssh: 'git@ssh.dev.azure.com:v3/ada/Web%20Site/app',
        updated: '2026-10-01T00:00:00Z',
      },
    ]);
    assert.deepEqual(await hosting.accounts('azure'), {
      login: 'ada@example.com',
      owners: [{ id: 'Web Site', name: 'Web Site' }],
    });
    assert.deepEqual(await hosting.createRepo('azure', { owner: 'Web Site', name: 'new-app' }), {
      url: 'https://dev.azure.com/ada/Web%20Site/_git/new-app',
      cloneUrl: 'https://r',
      slug: 'ada/Web Site/new-app',
      providerName: 'Azure DevOps',
    });
    assert.deepEqual(sent('POST', '/az/ada/Web%20Site/_apis/git/repositories').body, {
      name: 'new-app',
      project: { id: 'p-1' },
    });
    await assert.rejects(hosting.addSshKey('azure', 'ssh-ed25519 AAAA', 't'), /no API for adding SSH keys/);
    // A token Azure DevOps doesn't take: its sign-in page, not a 401.
    routes['GET /az/ada/_apis/connectionData'] = [203, '<html>sign in</html>'];
    azure.resetToken();
    const s = await hosting.status('azure');
    assert.match(s.error, /rejected the token/);
  });
});

describe('GitHub Enterprise Server', () => {
  const server = 'https://ghe.example.com';
  const setUp = (url = server, token = 'ghe') => ghe.useStore(memory(JSON.stringify({ url, token })).store);

  test('remotes on the configured server only', () => {
    setUp();
    assert.equal(ghe.slugOf('https://ghe.example.com/ada/demo.git'), 'ada/demo');
    assert.equal(ghe.slugOf('https://ada@GHE.example.com/ada/demo'), 'ada/demo');
    assert.equal(ghe.slugOf('git@ghe.example.com:team/web-app.git'), 'team/web-app');
    assert.equal(ghe.slugOf('ssh://git@ghe.example.com:2222/team/web-app.git'), 'team/web-app', 'SSH on any port');
    assert.equal(ghe.slugOf('https://ghe.example.com:8443/ada/demo.git'), null, 'another HTTPS port');
    assert.equal(ghe.slugOf('https://ghe.example.com/ada/demo/pulls'), null);
    assert.equal(ghe.slugOf('https://other.example.com/ada/demo.git'), null);
    assert.equal(ghe.slugOf('https://github.com/ada/demo.git'), null);
    assert.equal(ghe.webUrl('ada/demo'), 'https://ghe.example.com/ada/demo');
    assert.equal(ghe.links('ada/demo').pull, 'https://ghe.example.com/ada/demo/pull/{n}');
    setUp('https://ghe.example.com:8443');
    assert.equal(ghe.slugOf('https://ghe.example.com:8443/ada/demo.git'), 'ada/demo');
    // github.com is unchanged: its remotes aren't the server's, and the server's aren't github.com's.
    assert.equal(github.slugOf('https://ghe.example.com/ada/demo.git'), null);
    assert.equal(github.webUrl('ada/demo'), 'https://github.com/ada/demo');
    ghe.useStore(memory().store);
    assert.equal(ghe.slugOf('https://ghe.example.com/ada/demo.git'), null, 'no server set up');
  });

  test("git's HTTPS prompts", async () => {
    setUp('https://ghe.example.com:8443');
    assert.equal(await ghe.credential("Username for 'https://ghe.example.com:8443': "), 'x-access-token');
    assert.equal(await ghe.credential("Password for 'https://ada@ghe.example.com:8443': "), 'ghe');
    assert.equal(await ghe.credential("Password for 'https://ada@ghe.example.com': "), null, 'another port');
    assert.equal(await ghe.credential("Password for 'https://ada@github.com': "), null);
    ghe.useStore(memory().store);
    assert.equal(await ghe.credential("Password for 'https://ada@ghe.example.com:8443': "), null, 'not set up');
  });

  test('settings are checked, and only the origin is kept', async () => {
    const { box, store } = memory();
    ghe.useStore(store);
    assert.throws(() => ghe.setToken({ url: 'ftp://x', token: 't' }), /https/);
    assert.throws(() => ghe.setToken({ url: 'http://ghe.example.com', token: 't' }), /https/);
    assert.throws(() => ghe.setToken({ url: 'not a url', token: 't' }), /address/);
    assert.throws(() => ghe.setToken({ url: server, token: ' ' }), /token/);
    ghe.setToken({ url: 'https://ghe.example.com/api/v3/', token: ' t ' }).catch(() => {});
    assert.deepEqual(JSON.parse(box.value), { url: server, token: 't' });
    assert.equal(ghe.connectStart, undefined, 'no browser sign-in');
    await ghe.setToken('');
    assert.equal(box.value, '');
    assert.equal(await ghe.connected(), false);
  });

  test('the API at /api/v3: account, pull requests, repositories, new repository, SSH key, comment', async () => {
    const seen = [];
    const routes = {
      'GET /api/v3/user': { login: 'ada', name: 'Ada', avatar_url: `http://127.0.0.1:${PORT}/avatars/u/1` },
      'GET /api/v3/repos/ada/demo/pulls': [
        {
          number: 5,
          title: 'Polish login',
          html_url: `http://127.0.0.1:${PORT}/ada/demo/pull/5`,
          user: { login: 'bob', avatar_url: `http://127.0.0.1:${PORT}/avatars/u/2` },
          requested_reviewers: [{ login: 'ada' }],
          labels: [{ name: 'ui' }],
          head: { ref: 'feature/login', sha: 'abc', repo: { full_name: 'ada/demo', owner: { login: 'ada' } } },
          base: { ref: 'main', repo: { full_name: 'ada/demo' } },
        },
      ],
      'GET /api/v3/repos/ada/demo/issues': [
        { number: 8, title: 'Login is slow', user: { login: 'bob' }, labels: ['perf'] },
        { number: 5, title: 'Polish login', pull_request: {} },
      ],
      'GET /api/v3/user/repos': [
        {
          full_name: 'team/web',
          description: null,
          private: true,
          clone_url: `http://127.0.0.1:${PORT}/team/web.git`,
          ssh_url: 'git@127.0.0.1:team/web.git',
          updated_at: '2026-10-01T00:00:00Z',
        },
      ],
      'GET /api/v3/user/orgs': [{ login: 'team' }],
      'POST /api/v3/orgs/team/repos': [
        201,
        { html_url: `http://127.0.0.1:${PORT}/team/new-app`, clone_url: 'http://c', full_name: 'team/new-app' },
      ],
      'POST /api/v3/user/keys': [201, { id: 1 }],
      'POST /api/v3/repos/ada/demo/issues/5/comments': [
        201,
        { id: 9, body: 'Thanks', user: { login: 'ada', avatar_url: 'x' }, created_at: '2026-10-02T00:00:00Z' },
      ],
    };
    const mock = http.createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const url = new URL(req.url, 'http://x');
      seen.push({
        method: req.method,
        path: url.pathname,
        auth: req.headers.authorization,
        body: raw ? JSON.parse(raw) : null,
      });
      const out = routes[`${req.method} ${url.pathname}`];
      const [status, body] =
        out === undefined ? [404, { message: 'Not Found' }] : typeof out[0] === 'number' ? out : [200, out];
      res.writeHead(status, { 'content-type': 'application/json', connection: 'close' });
      res.end(JSON.stringify(body));
    });
    await new Promise((r) => mock.listen(PORT, '127.0.0.1', r));
    const sent = (method, path) => seen.findLast((s) => s.method === method && s.path === path);
    try {
      setUp(`http://127.0.0.1:${PORT}`, 'ghe-pat');
      const s = await hosting.status('github-es');
      assert.deepEqual(
        [s.source, s.login, s.name, s.url, s.avatar, s.signIn],
        ['saved', 'ada', 'Ada', `http://127.0.0.1:${PORT}`, null, false],
      );
      assert.equal(sent('GET', '/api/v3/user').auth, 'Bearer ghe-pat');

      const { pulls, issues } = await ghe.lists('ada/demo');
      assert.deepEqual(
        pulls.map((p) => [p.number, p.author, p.avatar, p.reviewers, p.head.owner]),
        [[5, 'bob', null, ['ada'], 'ada']],
      );
      assert.deepEqual(
        issues.map((i) => [i.number, i.labels]),
        [[8, ['perf']]],
      );

      assert.deepEqual(await hosting.repos('github-es'), [
        {
          slug: 'team/web',
          description: '',
          private: true,
          https: `http://127.0.0.1:${PORT}/team/web.git`,
          ssh: 'git@127.0.0.1:team/web.git',
          updated: '2026-10-01T00:00:00Z',
        },
      ]);
      assert.deepEqual(await hosting.accounts('github-es'), {
        login: 'ada',
        owners: [
          { id: 'ada', name: 'ada' },
          { id: 'team', name: 'team' },
        ],
      });
      assert.deepEqual(await hosting.createRepo('github-es', { owner: 'team', name: 'new-app', private: true }), {
        url: `http://127.0.0.1:${PORT}/team/new-app`,
        cloneUrl: 'http://c',
        slug: 'team/new-app',
        providerName: 'GitHub Enterprise Server',
      });
      assert.deepEqual(sent('POST', '/api/v3/orgs/team/repos').body, {
        name: 'new-app',
        description: '',
        private: true,
      });
      await hosting.addSshKey('github-es', 'ssh-ed25519 AAAA ada', 'Git Octa (laptop)');
      assert.deepEqual(sent('POST', '/api/v3/user/keys').body, {
        title: 'Git Octa (laptop)',
        key: 'ssh-ed25519 AAAA ada',
      });
      const c = await ghe.actions.comment({ slug: 'ada/demo' }, 5, 'Thanks');
      assert.deepEqual([c.id, c.body, c.user], [9, 'Thanks', { login: 'ada', avatar: null }]);
      // This server's calls (another suite's sign-in may still be polling the same port).
      assert.ok(
        !seen.filter((x) => x.auth === 'Bearer ghe-pat').some((x) => !x.path.startsWith('/api/v3/')),
        'every call under /api/v3',
      );

      routes['GET /api/v3/user'] = [401, { message: 'Bad credentials' }];
      ghe.resetToken();
      assert.match((await hosting.status('github-es')).error, /GitHub Enterprise Server rejected the token/);
      ghe.useStore(memory().store);
      await assert.rejects(hosting.repos('github-es'), /Connect GitHub Enterprise Server/);
      await assert.rejects(ghe.lists('ada/demo'), /Set up GitHub Enterprise Server/);
    } finally {
      await new Promise((r) => mock.close(r));
    }
  });
});

// What each provider says when its API refuses, limits or fails, and the
// sign-in and refresh paths that only an expired or revoked login takes.
describe('when a host refuses', () => {
  const seen = [];
  let routes = {};
  // Every request without a route gets this.
  let fallback = [404, { message: 'Not Found' }];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, 'http://x');
    seen.push({ method: req.method, path: url.pathname, url: req.url, auth: req.headers.authorization, raw });
    let out = routes[`${req.method} ${url.pathname}`];
    if (typeof out === 'function') out = out(url, raw);
    const [status, body, headers = {}] =
      out === undefined ? fallback : Array.isArray(out) && typeof out[0] === 'number' ? out : [200, out];
    res.writeHead(status, { 'content-type': 'application/json', connection: 'close', ...headers });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  before(() => new Promise((r) => server.listen(PORT, '127.0.0.1', r)));
  after(() => new Promise((r) => server.close(r)));
  const reset = (next = {}, otherwise = [404, { message: 'Not Found' }]) => {
    routes = next;
    fallback = otherwise;
    seen.length = 0;
  };
  const refuses = async (call, status, body, pattern, headers) => {
    reset({}, [status, body, headers]);
    await assert.rejects(call(), pattern);
  };

  test('Azure DevOps: unreadable saved login, odd URLs, forbidden, rate limited, a conflict, no issues', async () => {
    azure.useStore(memory('{not json').store);
    assert.equal(await azure.user(), null);
    // A path segment that isn't valid percent-encoding is kept as it is.
    assert.equal(azure.slugOf('git@ssh.dev.azure.com:v3/ada/100%/app'), 'ada/100%/app');
    azure.useStore(memory(JSON.stringify({ org: 'ada', token: 'azp' })).store);
    const lists = () => azure.lists('ada/web/app');
    await refuses(lists, 403, { message: 'TF401027: You need Read' }, /TF401027: You need Read/);
    await refuses(lists, 403, {}, /The Azure DevOps token cannot do this\. Check its scopes\./);
    await refuses(lists, 429, {}, /Azure DevOps rate limit reached/);
    await refuses(lists, 500, 'oops', /Azure DevOps: 500/);
    const AZ = '/az/ada/web/_apis/git/repositories/app';
    reset(
      {
        [`GET ${AZ}/pullrequests/7`]: {
          pullRequestId: 7,
          title: 'x',
          status: 'active',
          mergeStatus: 'conflicts',
          createdBy: {},
          sourceRefName: 'refs/heads/a',
          targetRefName: 'refs/heads/main',
        },
      },
      [200, { value: [] }],
    );
    const pr = await azure.actions.pullRequest({ slug: 'ada/web/app' }, 7);
    assert.equal(pr.mergeable, false);
    assert.equal(pr.mergeableState, 'dirty');
    assert.throws(() => azure.actions.issue(), /Azure DevOps keeps work items in Azure Boards/);
  });

  test('Bitbucket Cloud: unreadable login, refresh on 401, an expired login, forbidden, rate limited', async () => {
    bitbucket.useStore(memory('{not json').store);
    assert.equal(await bitbucket.user(), null);
    const { box, store } = memory(
      JSON.stringify({ kind: 'oauth', access: 'old', refresh: 'r1', expires: Date.now() + 3600e3 }),
    );
    bitbucket.useStore(store);
    let calls = 0;
    reset({
      'POST /site/oauth2/access_token': { access_token: 'new', refresh_token: 'r2', expires_in: 7200 },
      'GET /2.0/user': () => (++calls === 1 ? [401, { error: { message: 'expired' } }] : { nickname: 'ada' }),
    });
    assert.equal(await bitbucket.user(), 'ada');
    assert.equal(JSON.parse(box.value).access, 'new');
    assert.equal(seen.at(-1).auth, 'Bearer new');
    // The refresh itself refused: connect again.
    box.value = JSON.stringify({ kind: 'oauth', access: 'old', refresh: 'r2', expires: Date.now() - 1 });
    bitbucket.resetToken();
    reset({ 'POST /site/oauth2/access_token': [400, { error: 'invalid_grant' }] });
    await assert.rejects(bitbucket.lists('ada/demo'), /The Bitbucket login expired\. Connect again/);
    bitbucket.useStore(memory(JSON.stringify({ kind: 'token', email: 'a@b.c', token: 't' })).store);
    const lists = () => bitbucket.lists('ada/demo');
    await refuses(lists, 403, {}, /The Bitbucket credentials cannot do this\. Check the token’s scopes\./);
    await refuses(lists, 429, {}, /Bitbucket API rate limit reached/);
    assert.throws(() => bitbucket.actions.issue(), /Bitbucket Cloud has no issues/);
    bitbucket.useStore(memory().store);
    await refuses(
      () => bitbucket.actions.merge({ slug: 'ada/demo' }, 1, { method: 'merge', title: 't', message: '' }),
      403,
      {},
      /Connect Bitbucket in Preferences > Integrations to do this\./,
    );
  });

  test('Bitbucket Cloud: a merge answered with a task is waited for', async () => {
    bitbucket.useStore(memory(JSON.stringify({ kind: 'token', email: 'a@b.c', token: 't' })).store);
    const PR = '/2.0/repositories/ada/demo/pullrequests/1';
    const task = `http://127.0.0.1:${PORT}/2.0/tasks/1`;
    let polls = 0;
    reset({
      [`GET ${PR}`]: { id: 1, destination: { branch: { merge_strategies: ['merge_commit'] } } },
      [`POST ${PR}/merge`]: [202, { links: { self: { href: task } } }],
      'GET /2.0/tasks/1': () =>
        ++polls < 2 ? { task_status: 'PENDING' } : { task_status: 'SUCCESS', merge_result: { id: 1, state: 'MERGED' } },
    });
    const merge = () =>
      bitbucket.actions.merge({ slug: 'ada/demo' }, 1, { method: 'merge', title: 'Merge', message: '' });
    assert.deepEqual(await merge(), { id: 1, state: 'MERGED' });
    routes['GET /2.0/tasks/1'] = { task_status: 'FAILED' };
    await assert.rejects(merge(), /Bitbucket could not merge the pull request/);
    // A task without an address to poll.
    routes[`POST ${PR}/merge`] = [202, {}];
    await assert.rejects(merge(), /Bitbucket is still merging the pull request\. Refresh in a moment\./);
  });

  test('Bitbucket Data Center: addresses that are not URLs, pages, reviews, SSH keys refused, no issues', async () => {
    dc.useStore(memory(JSON.stringify({ url: `http://127.0.0.1:${PORT}/dc`, username: 'ada', token: 'pat' })).store);
    assert.equal(dc.slugOf('::not a url::'), null);
    const R = '/dc/rest/api/1.0/projects/WEB/repos/demo';
    const pr = {
      id: 3,
      title: 'Add',
      state: 'OPEN',
      author: { user: { name: 'ada', displayName: 'Ada' } },
      fromRef: {
        displayId: 'feature',
        latestCommit: 'a'.repeat(40),
        repository: { slug: 'demo', project: { key: 'WEB' } },
      },
      toRef: { displayId: 'main', repository: { slug: 'demo', project: { key: 'WEB' } } },
      reviewers: [],
      links: { self: [{ href: 'http://x/pr/3' }] },
    };
    reset(
      {
        [`GET ${R}/pull-requests`]: (url) =>
          url.searchParams.get('start') === '0'
            ? { values: [pr], isLastPage: false, nextPageStart: 1 }
            : { values: [{ ...pr, id: 4 }], isLastPage: true },
        [`GET ${R}/pull-requests/3`]: pr,
        [`GET ${R}/pull-requests/3/activities`]: {
          isLastPage: true,
          values: [
            { id: 1, action: 'APPROVED', user: { name: 'bob' }, createdDate: 1e12 },
            { id: 2, action: 'REVIEWED', user: { name: 'cy' }, createdDate: 1e12 },
          ],
        },
        'POST /dc/rest/ssh/1.0/keys': [401, { errors: [{ message: 'no' }] }],
      },
      [200, { values: [], isLastPage: true }],
    );
    const { pulls } = await dc.lists('WEB/demo');
    assert.deepEqual(
      pulls.map((p) => p.number),
      [3, 4],
    );
    const details = await dc.actions.pullRequest({ slug: 'WEB/demo' }, 3);
    assert.deepEqual(
      details.reviews.map((r) => [r.user.login, r.state]),
      [
        ['bob', 'APPROVED'],
        ['cy', 'CHANGES_REQUESTED'],
      ],
    );
    await assert.rejects(
      dc.addSshKey({ key: 'ssh-ed25519 AAAA x', title: 't' }),
      /did not let the token add an SSH key/,
    );
    assert.throws(() => dc.actions.issue(), /Bitbucket Data Center has no issues/);
    dc.resetToken();
    assert.equal(dc.slugOf(`http://127.0.0.1:${PORT}/dc/scm/web/demo.git`), 'WEB/demo');
  });

  test('GitHub: unreadable saved logins, a refused merge, rate limits, SSH keys failing, the GitHub CLI', async () => {
    // Not JSON: a pasted token, used as it is.
    github.useStore(memory('{pasted').store);
    reset({ 'GET /user': { login: 'ada' } });
    assert.equal(await github.user(), 'ada');
    assert.equal(seen.at(-1).auth, 'Bearer {pasted');
    ghe.useStore(memory('{not json').store);
    assert.equal((await ghe.status()).login, null);
    github.useStore(memory('gho_x').store);
    await refuses(
      () => github.actions.merge({ slug: 'ada/demo' }, 1, { method: 'merge' }),
      405,
      { message: 'Pull Request is not mergeable' },
      /Pull Request is not mergeable/,
    );
    await refuses(
      () => github.actions.merge({ slug: 'ada/demo' }, 1, { method: 'merge' }),
      405,
      'not json',
      /GitHub refused the request\./,
    );
    await refuses(() => github.lists('ada/demo'), 403, {}, /GitHub API rate limit reached\. Try again later\./, {
      'x-ratelimit-remaining': '0',
    });
    await refuses(() => github.addSshKey({ key: 'ssh-ed25519 AAAA x', title: 't' }), 500, { message: 'boom' }, /boom/);
    // No saved token and none in the environment: the GitHub CLI's (a stand-in first on PATH).
    // The stand-in is a shell script, which Windows won't run in place of gh.exe.
    if (process.platform === 'win32') return;
    const saved = { GITHUB_TOKEN: process.env.GITHUB_TOKEN, GH_TOKEN: process.env.GH_TOKEN, PATH: process.env.PATH };
    const fs = await import('node:fs');
    const os = await import('node:os');
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-'));
    fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\necho gho_from_cli\n', { mode: 0o755 });
    delete process.env.GITHUB_TOKEN;
    delete process.env.GH_TOKEN;
    process.env.PATH = `${bin}${path.delimiter}${saved.PATH}`;
    try {
      github.useStore(memory().store);
      await refuses(() => github.lists('ada/demo'), 403, {}, /GitHub API rate limit reached/, {
        'x-ratelimit-remaining': '0',
      });
      assert.equal(seen.at(-1).auth, 'Bearer gho_from_cli');
    } finally {
      Object.assign(process.env, { GITHUB_TOKEN: saved.GITHUB_TOKEN, PATH: saved.PATH });
      if (saved.GH_TOKEN !== undefined) process.env.GH_TOKEN = saved.GH_TOKEN;
      fs.rmSync(bin, { recursive: true, force: true });
      github.useStore(memory().store);
    }
  });

  test('GitLab: error shapes, refresh on 401, an expired login, not connected, rate limited, older servers, SSH keys', async () => {
    const GL = '/gl/api/v4';
    const { box, store } = memory(
      JSON.stringify({ kind: 'oauth', access: 'old', refresh: 'r1', expires: Date.now() + 3600e3 }),
    );
    gitlab.useStore(store);
    let calls = 0;
    reset({
      'POST /gl/oauth/token': { access_token: 'new', refresh_token: 'r2', expires_in: 7200 },
      [`GET ${GL}/user`]: () => (++calls === 1 ? [401, { message: '401 Unauthorized' }] : { username: 'ada' }),
    });
    assert.equal(await gitlab.user(), 'ada');
    assert.equal(JSON.parse(box.value).access, 'new');
    box.value = JSON.stringify({ kind: 'oauth', access: 'old', refresh: 'r2', expires: Date.now() - 1 });
    gitlab.resetToken();
    reset({ 'POST /gl/oauth/token': [400, { error: 'invalid_grant' }] });
    await assert.rejects(gitlab.lists('team/app'), /The GitLab login expired\. Connect again/);
    // Not connected.
    gitlab.useStore(memory().store);
    const lists = () => gitlab.lists('team/app');
    await refuses(lists, 401, {}, /Connect GitLab in Preferences > Integrations to do this\./);
    await refuses(lists, 404, {}, /Project not found\. If it is private, connect GitLab/);
    // A token.
    gitlab.useStore(memory(JSON.stringify({ kind: 'token', token: 'glpat' })).store);
    await refuses(lists, 401, {}, /GitLab rejected the token/);
    await refuses(lists, 404, {}, /Project not found on GitLab, or the token cannot read it\./);
    await refuses(lists, 429, {}, /GitLab API rate limit reached/);
    await refuses(lists, 400, { message: ['is invalid', 'is too long'] }, /is invalid is too long/);
    await refuses(lists, 400, { message: { title: ['is missing'], base: 'x' } }, /title is missing; base x/);
    assert.match((await gitlab.status()).error, /title is missing/);
    // A server before 15.7 has /changes instead of /diffs.
    const MR = `${GL}/projects/team%2Fapp/merge_requests/5`;
    reset(
      {
        [MR]: undefined,
        [`GET ${MR}`]: {
          iid: 5,
          title: 'x',
          state: 'opened',
          author: { username: 'ada' },
          source_branch: 'a',
          target_branch: 'main',
          web_url: 'http://x',
        },
        [`GET ${MR}/diffs`]: [404, { message: '404 Not Found' }],
        [`GET ${MR}/changes`]: { changes: [{ new_path: 'a.txt', old_path: 'a.txt', new_file: true }] },
      },
      [200, []],
    );
    const mr = await gitlab.actions.pullRequest({ slug: 'team/app' }, 5);
    assert.deepEqual(
      mr.files.map((f) => [f.path, f.status]),
      [['a.txt', 'added']],
    );
    const key = { key: 'ssh-ed25519 AAAA x', title: 't' };
    await refuses(
      () => gitlab.addSshKey(key),
      403,
      {},
      /The GitLab token cannot add SSH keys\. It needs the api scope\./,
    );
    await refuses(
      () => gitlab.addSshKey(key),
      400,
      { message: { key: ['has already been taken'] } },
      /key has already been taken/,
    );
    // Connect with a token for gitlab.com, and an empty one.
    reset({ [`GET ${GL}/user`]: { username: 'ada' } });
    gitlab.useStore(memory().store);
    assert.equal((await gitlab.setToken({ token: ' glpat-2 ' })).login, 'ada');
    assert.throws(() => gitlab.setToken({ token: '  ' }), /Paste a GitLab personal access token/);
  });

  test('sign-in callbacks: other paths are not found, and a refused or failed sign-in says why', async () => {
    reset();
    for (const [query, pattern] of [
      ['error=access_denied', /GitLab access was denied\./],
      ['error=server_error&error_description=Try+later', /Try later/],
      ['', /GitLab did not authorize Git Octa\./],
    ]) {
      const start = await gitlab.connectStart();
      const state = new URL(start.uri).searchParams.get('state');
      const refused = assert.rejects(gitlab.connectWait(), pattern);
      const other = await fetch(`http://127.0.0.1:${CALLBACK}/favicon.ico`);
      assert.equal(other.status, 404);
      await fetch(`http://127.0.0.1:${CALLBACK}/callback?state=${state}${query ? `&${query}` : ''}`);
      await refused;
    }
    // GitHub's own loopback server, with a client secret.
    process.env.GITOCTA_GITHUB_CLIENT_SECRET = 'gh-secret';
    try {
      github.useStore(memory().store);
      const start = await github.connectStart();
      const redirect = new URL(new URL(start.uri).searchParams.get('redirect_uri'));
      const cancelled = github.connectWait();
      assert.equal((await fetch(`${redirect.origin}/favicon.ico`)).status, 404);
      github.connectCancel();
      assert.equal(await cancelled, null);
    } finally {
      delete process.env.GITOCTA_GITHUB_CLIENT_SECRET;
    }
    // Cancelled before the browser comes back.
    await gitlab.connectStart();
    const waiting = gitlab.connectWait();
    gitlab.connectCancel();
    assert.equal(await waiting, null);
  });
});
