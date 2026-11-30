// The hosting providers' parts that need no server: remote URLs, git's HTTPS
// prompts and the sections' filters. The addresses point at the integration
// suite's mock server, which isn't running here.
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const APP = path.resolve(import.meta.dirname, '..', '..');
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
const { gitlab, gitlabSelfManaged: glsm } = require(APP + '/electron/hosting/gitlab.js');
const azure = require(APP + '/electron/hosting/azure.js');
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
});
