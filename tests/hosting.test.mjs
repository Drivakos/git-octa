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
});
const require = createRequire(import.meta.url);
const bitbucket = require(APP + '/electron/hosting/bitbucket.js');
const dc = require(APP + '/electron/hosting/bitbucket-dc.js');
const github = require(APP + '/electron/hosting/github.js');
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
    res.writeHead(200, { 'content-type': 'application/json' });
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
  after(() => server.close());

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
});
