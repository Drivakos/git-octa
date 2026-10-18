// The hosting providers' parts that need no app: remote URLs, git's HTTPS
// prompts, the sections' filters, and Bitbucket's OAuth sign-in and refresh
// against a mock server.
import { createRequire } from 'node:module';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

const APP = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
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
  GITHUB_TOKEN: 'gh-test',
});
const require = createRequire(import.meta.url);
const bitbucket = require(APP + '/electron/hosting/bitbucket.js');
const dc = require(APP + '/electron/hosting/bitbucket-dc.js');
const github = require(APP + '/electron/hosting/github.js');
const hosting = require(APP + '/electron/hosting.js');
const { defaultPullRequestFilters, hostLink, matches } = await import(APP + '/src/hosting.js');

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

  test('Data Center checks its settings', () => {
    dc.useStore(memory().store);
    assert.throws(() => dc.setToken({ url: 'ftp://x', username: 'a', token: 't' }), /https/);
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
      ['My Pull Requests', 'Awaiting My Review', 'All Pull Requests'],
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
    if (typeof out === 'function') out = out(url);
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
