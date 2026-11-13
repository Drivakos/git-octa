// Bitbucket Cloud and Data Center, from mock servers.
import path from 'node:path';
import http from 'node:http';
import { test } from '@playwright/test';
import { useApp, gitc, port } from './harness.mjs';

const h = useApp();
const { run, until, waitFor, key, shot, openIntegration } = h;
const { cloneFromHost, cloneField, openInit, keyAdded } = h;
const gitPort = `${port(9471)}`;
let fixture, demo, main;
test.beforeAll(() => ({ fixture, demo, main } = h));

// An SSH key pair (Preferences > SSH), to add to the hosting accounts.
// The pull request filters the GitHub tests save for the repository (they use @me, so they work on every host).
test.beforeAll(async () => {
  await run(`await window.octa.sshGenerate()`);

  const filters = [
    { id: 'my', name: 'My Pull Requests', query: 'author:@me' },
    { id: 'assigned', name: 'Assigned To Me', query: 'assignee:@me' },
    { id: 'review', name: 'Review Requested', query: 'review-requested:@me' },
    { id: 'all', name: 'All Pull Requests', query: '' },
  ];
  await run(
    `await window.octa.setRepoSettings(${JSON.stringify(demo)}, { pullRequests: { filters: ${JSON.stringify(filters)} } })`,
  );
});

test('Bitbucket Cloud (API token): pull requests with filters and no issues (the tracker is gone), pull request view (abbreviated head resolved, checks, sanitized description, comment, approve, squash merge, delete branch), decline with the push permission from the workspace, Create Pull Request with reviewer uuids, the token answers the HTTPS login, Clone list, SSH key, Init with a project (created, cloned, pushed); Bitbucket Data Center: server setup, Clone list, SSH key, Init in a project, pull request view (replies, build status, merge vetoes), approve, merge with version and strategy, delete branch, Create Pull Request, Disconnect', async () => {
  // Bitbucket Cloud and Bitbucket Data Center, from mock servers
  // (GITOCTA_BITBUCKET_API and the Data Center address saved in Preferences).
  {
    const assert = (cond, msg) => {
      if (!cond) throw new Error(msg);
    };
    const loginSha = gitc(demo, 'rev-parse', 'feature/login');
    const baseSha = gitc(demo, 'rev-parse', 'feature/login~2');
    const writes = [];
    const read = async (req) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      return raw ? JSON.parse(raw) : null;
    };
    const reply = (res, status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    const section = (title) =>
      `$all('.side-section').find((s) => s.querySelector('.side-title')?.textContent === '${title}')`;
    const groups = (title) =>
      run(
        `return [...${section(title)}.querySelectorAll('.side-item.group')].filter((g) => !g.classList.contains('nested-group')).map((g) => g.querySelector('.item-name').textContent + ' ' + g.querySelector('.track').textContent)`,
      );
    const w = (method, url) => writes.find((x) => x.method === method && x.url === url);
    const prPanel = `document.querySelector('[data-test=pr-panel]')`;
    // A remote branch for feature/login on `remote`, which feature/login tracks.
    const trackOn = (remote) => {
      gitc(demo, 'update-ref', `refs/remotes/${remote}/feature/login`, loginSha);
      gitc(demo, 'update-ref', `refs/remotes/${remote}/${main}`, gitc(demo, 'rev-parse', main));
      gitc(demo, 'branch', '-q', `--set-upstream-to=${remote}/feature/login`, 'feature/login');
    };
    const startPullRequest = async () => {
      await waitFor(
        `$all('.side-item').some((e) => e.title === 'feature/login → origin/feature/login')`,
        'branch tracks origin',
      );
      await run(`$ctx($all('.side-item').find((e) => e.title === 'feature/login → origin/feature/login'))`);
      await run(`$click('.context-menu .menu-item', 'Start a pull request from feature/login')`);
      await waitFor(
        `document.querySelector('[data-test=pr-title]')?.value === 'Polish login' && document.querySelector('[data-test=pr-to-branch]')?.value === '${main}'`,
        'create pull request panel',
      );
      await run(
        `$select($all('[data-test=create-pr] .gh-pick').find((p) => p.textContent.startsWith('Reviewers')).querySelector('select'), 'bob')`,
      );
    };

    // --- Bitbucket Cloud -------------------------------------------------------
    const bbAuth = 'Basic ' + Buffer.from('ada@example.com:bb-test-token').toString('base64');
    const person = (name) => ({
      nickname: name,
      display_name: name === 'ada' ? 'Ada Lovelace' : 'Bob',
      uuid: `{${name}}`,
      links: { avatar: { href: `https://evil.example/${name}.png` } },
    });
    let bbMerged = false;
    const bbComments = [];
    const cloudPr = (id, title, author, branch, hash, extra = {}) => ({
      id,
      title,
      state: 'OPEN',
      author: person(author),
      links: { html: { href: `https://bitbucket.org/ada/demo/pull-requests/${id}` } },
      source: { branch: { name: branch }, commit: { hash }, repository: { full_name: 'ada/demo' } },
      destination: {
        branch: { name: main, merge_strategies: ['merge_commit', 'squash', 'fast_forward'] },
        commit: { hash: baseSha.slice(0, 12) },
        repository: { full_name: 'ada/demo' },
      },
      reviewers: [],
      participants: [],
      created_on: '2026-01-01T00:00:00Z',
      ...extra,
    });
    const cloudPulls = () => [
      cloudPr(1, 'Add login page', 'ada', 'feature/login', loginSha.slice(0, 12), {
        reviewers: [person('bob')],
        participants: [
          {
            user: person('bob'),
            role: 'REVIEWER',
            approved: true,
            state: 'approved',
            participated_on: '2026-01-02T00:00:00Z',
          },
        ],
      }),
      cloudPr(2, 'Fix crash', 'bob', 'crash', 'b'.repeat(12), { reviewers: [person('ada')] }),
    ];
    const bbReads = [];
    const bbServer = http.createServer(async (req, res) => {
      const body = await read(req);
      const url = req.url;
      if (req.method === 'GET') bbReads.push(url);
      const json = (status, b) => reply(res, status, b);
      if (req.headers.authorization !== bbAuth && url.startsWith('/2.0/user'))
        return json(401, { error: { message: 'Unauthorized' } });
      if (req.method !== 'GET') {
        writes.push({ method: req.method, url, body, auth: req.headers.authorization });
        if (url === '/2.0/repositories/ada/demo/pullrequests/1/comments') {
          const c = {
            id: 50 + bbComments.length,
            user: person('ada'),
            content: { raw: body.content.raw, html: `<p>${body.content.raw}</p>` },
            created_on: '2026-01-03T00:00:00Z',
          };
          bbComments.push(c);
          return json(201, c);
        }
        if (url === '/2.0/repositories/ada/demo/pullrequests/1/merge') {
          bbMerged = true;
          return json(200, { ...cloudPulls()[0], state: 'MERGED' });
        }
        if (url === '/2.0/repositories/ada/demo/pullrequests')
          return json(201, { id: 9, links: { html: { href: 'https://bitbucket.org/ada/demo/pull-requests/9' } } });
        if (url === '/2.0/repositories/ada/made-on-bitbucket') {
          gitc(fixture, 'init', '-q', '--bare', 'ada/made-on-bitbucket.git');
          return json(200, {
            full_name: 'ada/made-on-bitbucket',
            links: { html: { href: 'https://bitbucket.org/ada/made-on-bitbucket' } },
          });
        }
        if (url === '/2.0/users/%7Bada%7D/ssh-keys') return json(201, { uuid: '{key}' });
        return json(req.method === 'DELETE' ? 204 : 200, req.method === 'DELETE' ? undefined : {});
      }
      const path = url.split('?')[0];
      if (path === '/2.0/user') return json(200, person('ada'));
      if (path === '/2.0/user/workspaces') return json(200, { values: [{ workspace: { slug: 'ada', name: 'Ada' } }] });
      if (url === '/2.0/repositories/ada?role=member&pagelen=100&sort=-updated_on')
        return json(200, {
          values: [
            {
              full_name: 'ada/demo',
              is_private: true,
              updated_on: '2026-02-01T00:00:00Z',
              links: { clone: [{ name: 'ssh', href: 'git@bitbucket.org:ada/demo.git' }] },
            },
            { full_name: 'ada/site', is_private: false, updated_on: '2026-01-01T00:00:00Z' },
          ],
        });
      if (path === '/2.0/workspaces/ada/projects') return json(200, { values: [{ key: 'PROJ', name: 'Project' }] });
      if (path === '/2.0/repositories/ada/demo/pullrequests') return json(200, { values: cloudPulls() });
      // Bitbucket Cloud removed its issue tracker; the live API answers 410.
      if (path.startsWith('/2.0/repositories/ada/demo/issues'))
        return json(410, { error: { message: 'Issue tracker has been removed' } });
      if (path === '/2.0/repositories/ada/demo/pullrequests/1')
        return json(200, {
          ...cloudPulls()[0],
          state: bbMerged ? 'MERGED' : 'OPEN',
          description: 'Adds the login',
          rendered: {
            description: {
              html: '<p>Adds the <strong>login</strong></p><script>window.hacked = 1</script><img src=x onerror="window.hacked = 2">',
            },
          },
        });
      if (path === '/2.0/repositories/ada/demo/pullrequests/2') return json(200, cloudPulls()[1]);
      if (/^\/2\.0\/repositories\/ada\/demo\/pullrequests\/2\/\w+$/.test(path)) return json(200, { values: [] });
      if (path === '/2.0/repositories/ada/demo/pullrequests/1/comments') return json(200, { values: bbComments });
      if (path === '/2.0/repositories/ada/demo/pullrequests/1/diffstat')
        return json(200, {
          values: [{ status: 'added', lines_added: 2, lines_removed: 0, old: null, new: { path: 'login.txt' } }],
        });
      if (path === '/2.0/repositories/ada/demo/pullrequests/1/commits')
        return json(200, { values: [{ hash: loginSha }, { hash: gitc(demo, 'rev-parse', 'feature/login~1') }] });
      if (path === '/2.0/repositories/ada/demo/pullrequests/1/statuses')
        return json(200, { values: [{ state: 'SUCCESSFUL', name: 'build', url: 'https://ci.example/1' }] });
      if (path === '/2.0/repositories/ada/demo') return json(200, { mainbranch: { name: main } });
      if (path === '/2.0/user/workspaces/ada/permissions/repositories')
        return json(200, { values: [{ permission: 'write' }] });
      if (path === '/2.0/workspaces/ada/members')
        return json(200, { values: [{ user: person('ada') }, { user: person('bob') }] });
      json(404, { error: { message: 'Not Found' } });
    });
    await new Promise((r) => bbServer.listen(port(9474), '127.0.0.1', r));

    // An API token with its account's email.
    await openIntegration('bitbucket');
    await waitFor(`$t('[data-test=bitbucket-status]', 'Not connected')`, 'bitbucket not connected');
    assert(
      await run(`return document.querySelector('[data-test=bitbucket-connect]').disabled`),
      'no OAuth client in tests',
    );
    await run(
      `$type('[data-test=bitbucket-email]', 'ada@example.com'); $type('[data-test=bitbucket-token]', 'bb-test-token')`,
    );
    await run(
      `document.querySelector('[data-test=bitbucket-token]').closest('.input-row').querySelector('button').click()`,
    );
    await waitFor(
      `$t('[data-test=bitbucket-status]', 'ada (Ada Lovelace)') && $t('[data-test=bitbucket-status]', 'With an API token for ada@example.com')`,
      'bitbucket connected',
    );
    await shot('42-bitbucket-integrations');
    await run(`$click('.pref-exit')`);

    // Clone dialog and Preferences > SSH on the connected account.
    await cloneFromHost('bitbucket', 2);
    await run(`$click('[data-test=clone-repos] .hosted-repo', 'ada/site')`);
    await waitFor(
      `${cloneField('Repository URL')} === 'http://127.0.0.1:${gitPort}/ada/site.git' && ${cloneField('Folder name')} === 'site'`,
      'bitbucket repository picked',
    );
    await run(`$click('.modal button', 'Cancel')`);
    await keyAdded('bitbucket', 'Bitbucket');
    const bbKey = w('POST', '/2.0/users/%7Bada%7D/ssh-keys')?.body;
    assert(
      bbKey?.key.startsWith('ssh-ed25519 ') && bbKey.label.startsWith('Git Octa ('),
      'bitbucket key request: ' + JSON.stringify(bbKey),
    );

    const startBranch = gitc(demo, 'branch', '--show-current');
    gitc(demo, 'remote', 'add', 'origin', 'https://bitbucket.org/ada/demo.git');
    await waitFor(
      `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '2'`,
      'bitbucket pull requests',
    );
    assert(
      !(await run(`return !!${section('Bitbucket Issues')}`)) && !bbReads.some((u) => u.includes('/issues')),
      'no issues for Bitbucket Cloud, and none asked for',
    );
    await run(
      `const s = ${section('Pull Requests')}; if (!s.classList.contains('open')) s.querySelector('.side-head').click()`,
    );
    // The filters saved above use @me, so they follow the account on each host.
    assert(
      JSON.stringify(await groups('Pull Requests')) ===
        JSON.stringify(['My Pull Requests 1', 'Assigned To Me 0', 'Review Requested 1', 'All Pull Requests 2']),
      'bitbucket pull request filters: ' + (await groups('Pull Requests')),
    );
    assert(
      await run(`return !!${section('Pull Requests')}.querySelector('.remote-avatar.hosted svg')`),
      'bitbucket mark on the remote',
    );
    await shot('43-bitbucket-pull-requests');

    // The pull request view: the abbreviated head id resolves to the graph's commit.
    await run(`$t('.side-item', '#1 Add login page').click()`);
    await waitFor(
      `document.querySelector('.graph-row.selected .msg-text')?.textContent === 'Polish login'`,
      'bitbucket pull request head selected in the graph',
    );
    await waitFor(
      `${prPanel}?.textContent.includes('Every check passed') && ${prPanel}.querySelector('.md strong')?.textContent === 'login'`,
      'bitbucket pull request view',
    );
    assert(
      await run(`return !window.hacked && !${prPanel}.querySelector('script, [onerror]')`),
      'description sanitized',
    );
    // Chromium reports the payload's onerror against the page's policy as soon as
    // it parses the description, even in an inert document; it never runs.
    h.expectErrors(/^Executing inline event handler violates the following Content Security Policy/);
    assert(
      await run(
        `return ${prPanel}.textContent.includes('ada wants to merge feature/login into ${main}') && $t('.gh-reviewer', 'bob')?.textContent.includes('approved') && ${prPanel}.textContent.includes('2 commits · 1 file changed · +2')`,
      ),
      'bitbucket summary, reviewers and stats',
    );
    assert(
      await run(
        `return !$t('[data-test=pr-panel] .gh-field-label', 'Labels') && !$t('[data-test=pr-panel] .gh-field-label', 'Assignees')`,
      ),
      'no labels or assignees on Bitbucket pull requests',
    );
    await h.clickUntil(
      `$click('[data-test=pr-panel] .file-row', 'login.txt')`,
      `$t('.diff-table', 'login')`,
      'bitbucket pull request file diff',
    );
    await key('Escape');
    await run(`$type(${prPanel}.querySelector('.gh-add-comment textarea'), 'Ship it')`);
    await run(`$click('[data-test=pr-panel] .gh-add-comment button', 'Add Comment')`);
    await waitFor(`$t('[data-test=pr-panel] .gh-comment', 'Ship it')`, 'bitbucket comment added');
    await run(
      `$all('[data-test=pr-panel] .gh-radio').find((l) => l.textContent.includes('Approve')).querySelector('input').click()`,
    );
    await run(`$click('[data-test=pr-panel] button', 'Submit Review')`);
    await waitFor(`$t('.toast, .sb-note', 'Review submitted')`, 'bitbucket review submitted');
    const options = await run(`return [...${prPanel}.querySelector('.gh-block select').options].map((o) => o.value)`);
    assert(
      JSON.stringify(options) === JSON.stringify(['merge', 'squash', 'ff']),
      'merge methods from the branch: ' + options,
    );
    await run(`$select(${prPanel}.querySelector('.gh-block select'), 'squash')`);
    await run(`$click('[data-test=pr-panel] button', 'Confirm Squash and merge')`);
    await waitFor(`$t('[data-test=pr-panel]', 'Pull request merged')`, 'bitbucket merged');
    await run(`$click('[data-test=pr-panel] button', 'Delete branch')`);
    await waitFor(`$t('.toast, .sb-note', 'Deleted feature/login on Bitbucket')`, 'branch deleted on Bitbucket');
    assert(
      JSON.stringify(w('POST', '/2.0/repositories/ada/demo/pullrequests/1/comments')?.body) ===
        JSON.stringify({ content: { raw: 'Ship it' } }),
      'bitbucket comment posted',
    );
    assert(w('POST', '/2.0/repositories/ada/demo/pullrequests/1/approve'), 'bitbucket approval posted');
    assert(
      JSON.stringify(w('POST', '/2.0/repositories/ada/demo/pullrequests/1/merge')?.body) ===
        JSON.stringify({
          type: 'pullrequest',
          merge_strategy: 'squash',
          message: 'Add login page (#1)',
          close_source_branch: false,
        }),
      'bitbucket merge request: ' + JSON.stringify(w('POST', '/2.0/repositories/ada/demo/pullrequests/1/merge')?.body),
    );
    assert(w('DELETE', '/2.0/repositories/ada/demo/refs/branches/feature/login'), 'bitbucket branch delete request');
    assert(
      writes.every((x) => x.auth === bbAuth),
      'every write sends the API token',
    );
    await run(`$all('[data-test=pr-panel] .gh-head button').find((b) => b.title === 'Close').click()`);

    // A declined pull request can't be reopened on Bitbucket Cloud.
    await run(`$t('.side-item', '#2 Fix crash').click()`);
    await waitFor(`$t('[data-test=pr-panel] button', 'Decline pull request')`, 'decline offered');
    assert(
      bbReads.includes(
        `/2.0/user/workspaces/ada/permissions/repositories?q=${encodeURIComponent('repository.full_name="ada/demo"')}`,
      ),
      'push permission from the workspace permissions',
    );
    await run(`$all('[data-test=pr-panel] .gh-head button').find((b) => b.title === 'Close').click()`);

    // Create Pull Request: reviewers by their workspace uuid, no labels or assignees.
    trackOn('origin');
    await startPullRequest();
    assert(
      await run(
        `return !$all('[data-test=create-pr] .gh-pick').some((p) => /^(Assignees|Labels)/.test(p.textContent))`,
      ),
      'no assignee or label pickers',
    );
    await run(`$all('[data-test=create-pr] .gh-draft input')[0].click()`);
    await run(`$click('[data-test=create-pr] button', 'Create Pull Request')`);
    await waitFor(
      `$t('.toast, .sb-note', 'Pull request opened') && !document.querySelector('[data-test=create-pr]')`,
      'bitbucket pull request created',
    );
    assert(
      JSON.stringify(w('POST', '/2.0/repositories/ada/demo/pullrequests')?.body) ===
        JSON.stringify({
          title: 'Polish login',
          description: '',
          source: { branch: { name: 'feature/login' }, repository: { full_name: 'ada/demo' } },
          destination: { branch: { name: main } },
          reviewers: [{ uuid: '{bob}' }],
          close_source_branch: false,
          draft: true,
        }),
      'bitbucket create request: ' + JSON.stringify(w('POST', '/2.0/repositories/ada/demo/pullrequests')?.body),
    );
    await key('Escape');
    await run(`document.querySelector('[data-test=pr-panel] .gh-head button[title=Close]')?.click()`);
    await run(`$ctx($t('.side-item', '#2 Fix crash'))`);
    assert(
      await run(`return $t('.context-menu .menu-item', 'View pull request #2 on Bitbucket') != null`),
      'menu names Bitbucket',
    );
    await key('Escape');
    gitc(demo, 'remote', 'remove', 'origin');
    await waitFor(`!${section('Pull Requests')}`, 'sections gone without a hosted remote');

    // The API token answers git's HTTPS login for bitbucket.org, with no prompt.
    gitc(demo, 'remote', 'add', 'bb', `http://127.0.0.1:${gitPort}/private.git`);
    const fetched = await run(`return await Promise.race([window.octa.git('fetchRemote', ${JSON.stringify(demo)}, 'bb'),
      new Promise((r) => setTimeout(() => r({ ok: false, prompt: document.querySelector('.modal')?.textContent ?? 'timed out' }), 10000))])`);
    assert(fetched.ok, 'fetch with the bitbucket token ' + JSON.stringify(fetched));
    assert(gitc(demo, 'rev-parse', '--verify', 'bb/main'), 'fetched with the bitbucket token');
    gitc(demo, 'remote', 'remove', 'bb');

    // Init on Bitbucket: a workspace and a project, created there, cloned here
    // and the first commit pushed (the API token answers git's login).
    await openInit('bitbucket');
    await waitFor(
      `document.querySelector('[data-test=init-owner]')?.value === 'ada' && document.querySelector('[data-test=init-project] option[value=PROJ]')`,
      'bitbucket workspaces and projects',
    );
    await run(`
      $select('[data-test=init-project]', 'PROJ');
      $type('[data-test=init-name]', 'made-on-bitbucket');
      $type($t('.modal .field', 'Clone into').querySelector('input'), ${JSON.stringify(fixture)});
    `);
    await waitFor(`!document.querySelector('[data-test=init-create]').disabled`, 'create enabled');
    await shot('43b-init-on-bitbucket');
    await run(`$click('[data-test=init-create]')`);
    await waitFor(
      `$t('.tab.active .tab-name', 'made-on-bitbucket') && $t('.graph-row .msg-text', 'Initial commit')`,
      'bitbucket repository cloned',
      30000,
    );
    await waitFor(`$t('.toast, .sb-note', 'Created ada/made-on-bitbucket on Bitbucket')`, 'created on Bitbucket');
    assert(
      JSON.stringify(w('POST', '/2.0/repositories/ada/made-on-bitbucket')?.body) ===
        JSON.stringify({
          scm: 'git',
          name: 'made-on-bitbucket',
          is_private: true,
          description: '',
          project: { key: 'PROJ' },
        }),
      'bitbucket create request: ' + JSON.stringify(w('POST', '/2.0/repositories/ada/made-on-bitbucket')?.body),
    );
    assert(
      gitc(path.join(fixture, 'ada', 'made-on-bitbucket.git'), 'log', '--all', '--format=%s') === 'Initial commit',
      'first commit pushed to Bitbucket',
    );
    await run(`$all('.tab').find((t) => t.querySelector('.tab-name').textContent === 'demo').click()`);
    await waitFor(`$t('.tab.active .tab-name', 'demo')`, 'back on demo');
    bbServer.close();

    // --- Bitbucket Data Center -------------------------------------------------
    const dcWrites = [];
    let dcApproved = false;
    let dcMerged = false;
    const dcRepo = { slug: 'demo', project: { key: 'ADA' } };
    const dcPr = () => ({
      id: 5,
      version: 3,
      title: 'Add login page',
      state: dcMerged ? 'MERGED' : 'OPEN',
      author: { user: { name: 'bob', displayName: 'Bob' } },
      reviewers: [{ user: { name: 'ada' }, status: dcApproved ? 'APPROVED' : 'UNAPPROVED' }],
      fromRef: {
        id: 'refs/heads/feature/login',
        displayId: 'feature/login',
        latestCommit: loginSha,
        repository: dcRepo,
      },
      toRef: { id: `refs/heads/${main}`, displayId: main, latestCommit: baseSha, repository: dcRepo },
      links: { self: [{ href: `http://127.0.0.1:${port(9475)}/projects/ADA/repos/demo/pull-requests/5` }] },
      createdDate: Date.parse('2026-01-01T00:00:00Z'),
    });
    const page = (values) => ({ values, isLastPage: true });
    const repoApi = '/rest/api/1.0/projects/ADA/repos/demo';
    const dcServer = http.createServer(async (req, res) => {
      const body = await read(req);
      const json = (status, b) => reply(res, status, b);
      if (req.headers.authorization !== 'Bearer dc-test-token')
        return json(401, { errors: [{ message: 'Unauthorized' }] });
      const path = req.url.split('?')[0];
      if (req.method !== 'GET') {
        dcWrites.push({ method: req.method, url: req.url, body });
        if (path === '/rest/api/1.0/projects/ADA/repos')
          return json(201, {
            slug: 'dc-made',
            project: { key: 'ADA' },
            links: {
              self: [{ href: `http://127.0.0.1:${port(9475)}/projects/ADA/repos/dc-made/browse` }],
              clone: [{ name: 'http', href: `http://ada@127.0.0.1:${port(9475)}/scm/ada/dc-made.git` }],
            },
          });
        if (path === '/rest/ssh/1.0/keys') return json(201, { id: 1 });
        if (path === `${repoApi}/pull-requests/5/participants/ada`) dcApproved = true;
        if (path === `${repoApi}/pull-requests/5/merge`) dcMerged = true;
        if (path === `${repoApi}/pull-requests`)
          return json(201, {
            id: 6,
            links: { self: [{ href: `http://127.0.0.1:${port(9475)}/projects/ADA/repos/demo/pull-requests/6` }] },
          });
        return json(req.method === 'DELETE' ? 204 : 200, req.method === 'DELETE' ? undefined : {});
      }
      if (path === '/rest/api/1.0/users/ada')
        return json(200, { name: 'ada', slug: 'ada', displayName: 'Ada Lovelace' });
      if (path === '/rest/api/1.0/users') return json(200, page([{ name: 'ada' }, { name: 'bob' }]));
      if (req.url === '/rest/api/1.0/repos?permission=REPO_READ&limit=100&start=0')
        return json(
          200,
          page([
            {
              slug: 'demo',
              public: false,
              project: { key: 'ADA' },
              links: {
                clone: [
                  { name: 'http', href: `http://ada@127.0.0.1:${port(9475)}/scm/ada/demo.git` },
                  { name: 'ssh', href: 'ssh://git@127.0.0.1:7999/ada/demo.git' },
                ],
              },
            },
          ]),
        );
      if (req.url === '/rest/api/1.0/projects?permission=REPO_CREATE&limit=100&start=0')
        return json(200, page([{ key: 'ADA', name: 'Ada' }]));
      if (path === `${repoApi}/pull-requests`) return json(200, page(dcMerged ? [] : [dcPr()]));
      if (path === `${repoApi}/pull-requests/5`) return json(200, dcPr());
      if (path === `${repoApi}/pull-requests/5/activities`)
        return json(
          200,
          page([
            {
              id: 1,
              action: 'COMMENTED',
              commentAction: 'ADDED',
              createdDate: Date.parse('2026-01-02T00:00:00Z'),
              user: { name: 'bob' },
              comment: {
                id: 11,
                text: 'Looks good',
                author: { name: 'bob' },
                createdDate: Date.parse('2026-01-02T00:00:00Z'),
                comments: [
                  { id: 12, text: 'Thanks', author: { name: 'ada' }, createdDate: Date.parse('2026-01-02T01:00:00Z') },
                ],
              },
            },
          ]),
        );
      if (path === `${repoApi}/pull-requests/5/changes`)
        return json(200, page([{ path: { toString: 'login.txt' }, type: 'ADD' }]));
      if (path === `${repoApi}/pull-requests/5/commits`) return json(200, page([{ id: loginSha }, { id: baseSha }]));
      if (path === `${repoApi}/pull-requests/5/merge`)
        return json(
          200,
          dcApproved
            ? { canMerge: true, vetoes: [] }
            : { canMerge: false, vetoes: [{ summaryMessage: 'Requires 1 approval' }] },
        );
      if (path === `/rest/build-status/1.0/commits/${loginSha}`)
        return json(200, page([{ state: 'INPROGRESS', name: 'ci', url: 'https://ci.example/2' }]));
      if (path === `${repoApi}/settings/pull-requests`)
        return json(200, {
          mergeConfig: {
            strategies: [
              { id: 'no-ff', enabled: true },
              { id: 'squash', enabled: true },
              { id: 'ff-only', enabled: false },
            ],
          },
        });
      if (path === `${repoApi}/default-branch`) return json(200, { displayId: main });
      if (path === repoApi) return json(200, dcRepo);
      json(404, { errors: [{ message: 'Not Found' }] });
    });
    await new Promise((r) => dcServer.listen(port(9475), '127.0.0.1', r));

    await openIntegration('bitbucket-dc');
    await waitFor(`$t('[data-test=bbdc-status]', 'Not set up')`, 'data center not set up');
    await run(
      `$type('[data-test=bbdc-url]', 'http://127.0.0.1:${port(9475)}/'); $type('[data-test=bbdc-username]', 'ada'); $type('[data-test=bbdc-token]', 'dc-test-token')`,
    );
    await run(`document.querySelector('[data-test=bbdc-token]').closest('.input-row').querySelector('button').click()`);
    await waitFor(
      `$t('[data-test=bbdc-status]', 'ada (Ada Lovelace)') && $t('[data-test=bbdc-status]', 'On http://127.0.0.1:${port(9475)}')`,
      'data center connected',
    );
    await run(`$click('.pref-exit')`);

    // Clone dialog, Preferences > SSH and Init (without cloning) on the server.
    const dcSent = (method, path) => dcWrites.find((x) => x.method === method && x.url.split('?')[0] === path);
    await cloneFromHost('bitbucket-dc', 1);
    await run(`$click('[data-test=clone-repos] .hosted-repo', 'ADA/demo')`);
    await run(`$click('.hosted-repos .seg button', 'SSH')`);
    await waitFor(
      `${cloneField('Repository URL')} === 'ssh://git@127.0.0.1:7999/ada/demo.git' && ${cloneField('Folder name')} === 'demo'`,
      'data center repository picked',
    );
    await run(`$click('.modal button', 'Cancel')`);
    await keyAdded('bitbucket-dc', 'Bitbucket Data Center');
    const dcKey = dcSent('POST', '/rest/ssh/1.0/keys')?.body;
    assert(
      dcKey?.text.startsWith('ssh-ed25519 ') && dcKey.label.startsWith('Git Octa ('),
      'data center key request: ' + JSON.stringify(dcKey),
    );
    await openInit('bitbucket-dc');
    await waitFor(
      `document.querySelector('[data-test=init-owner]')?.value === 'ADA' && document.querySelector('[data-test=init-owner] option[value="~ADA"]')`,
      'data center projects and the personal one',
    );
    await run(`
      $t('.modal .check', 'Clone after init').querySelector('input').click();
      $type('[data-test=init-name]', 'dc-made');
    `);
    await waitFor(
      `$t('[data-test=init-create]', 'Create Repository') && !$t('[data-test=init-create]', 'Clone') && !document.querySelector('[data-test=init-create]').disabled`,
      'create without cloning',
    );
    await run(`$click('[data-test=init-create]')`);
    await waitFor(`$t('.toast, .sb-note', 'Created ADA/dc-made on Bitbucket Data Center')`, 'created on Data Center');
    assert(
      JSON.stringify(dcSent('POST', '/rest/api/1.0/projects/ADA/repos')?.body) ===
        JSON.stringify({ name: 'dc-made', scmId: 'git' }),
      'data center create request: ' + JSON.stringify(dcSent('POST', '/rest/api/1.0/projects/ADA/repos')?.body),
    );

    gitc(demo, 'remote', 'add', 'origin', `http://127.0.0.1:${port(9475)}/scm/ada/demo.git`);
    await waitFor(
      `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '1'`,
      'data center pull requests',
    );
    await run(
      `if (!${section('Pull Requests')}.classList.contains('open')) ${section('Pull Requests')}.querySelector('.side-head').click()`,
    );
    assert(
      JSON.stringify(await groups('Pull Requests')) ===
        JSON.stringify(['My Pull Requests 0', 'Assigned To Me 0', 'Review Requested 1', 'All Pull Requests 1']),
      'data center pull request filters: ' + (await groups('Pull Requests')),
    );
    assert(
      await run(`return !$all('.side-title').some((t) => /Issues$/.test(t.textContent))`),
      'no issues section for Data Center',
    );
    await run(`$t('.side-item', '#5 Add login page').click()`);
    await waitFor(
      `${prPanel}?.textContent.includes('Some checks are still running') && $t('[data-test=pr-panel] .gh-comment', 'Thanks')`,
      'data center pull request view',
    );
    assert(
      await run(
        `return ${prPanel}.textContent.includes('bob wants to merge feature/login into ${main}') && ${prPanel}.textContent.includes('2 commits · 1 file changed') && !${prPanel}.querySelector('.gh-stats .add-text') && $t('[data-test=pr-panel] .warn-text', 'Requires 1 approval') && $t('[data-test=pr-panel] button', 'Confirm Merge commit').disabled`,
      ),
      'data center summary, stats without line counts, merge blocked until approved',
    );
    await shot('44-bitbucket-data-center-pull-request');
    await run(
      `$all('[data-test=pr-panel] .gh-radio').find((l) => l.textContent.includes('Approve')).querySelector('input').click()`,
    );
    await run(`$click('[data-test=pr-panel] button', 'Submit Review')`);
    await waitFor(`$t('.toast, .sb-note', 'Review submitted')`, 'data center review submitted');
    await waitFor(
      `!$t('[data-test=pr-panel] button', 'Confirm Merge commit').disabled`,
      'merge allowed after approval',
    );
    await run(`$click('[data-test=pr-panel] button', 'Confirm Merge commit')`);
    await waitFor(`$t('[data-test=pr-panel]', 'Pull request merged')`, 'data center merged');
    await run(`$click('[data-test=pr-panel] button', 'Delete branch')`);
    const dw = (method, path) => dcWrites.find((x) => x.method === method && x.url.split('?')[0] === path);
    await until(
      () => dw('DELETE', '/rest/branch-utils/1.0/projects/ADA/repos/demo/branches'),
      'branch deleted on the server',
      5000,
    );
    assert(
      JSON.stringify(dw('PUT', `${repoApi}/pull-requests/5/participants/ada`)?.body) ===
        JSON.stringify({ user: { name: 'ada' }, status: 'APPROVED' }),
      'data center approval',
    );
    const merge = dw('POST', `${repoApi}/pull-requests/5/merge`);
    assert(
      merge?.url.endsWith('?version=3') &&
        JSON.stringify(merge.body) ===
          JSON.stringify({
            version: 3,
            message: 'Merged in feature/login (pull request #5)\n\nAdd login page',
            strategyId: 'no-ff',
          }),
      'data center merge request: ' + JSON.stringify(merge),
    );
    assert(
      JSON.stringify(dw('DELETE', '/rest/branch-utils/1.0/projects/ADA/repos/demo/branches')?.body) ===
        JSON.stringify({ name: 'refs/heads/feature/login', dryRun: false }),
      'data center branch delete: ' +
        JSON.stringify(dcWrites) +
        ' ' +
        (await run(`return $all('.toast, .sb-note').map((t) => t.textContent).join(' | ')`)),
    );
    await run(`$all('[data-test=pr-panel] .gh-head button').find((b) => b.title === 'Close').click()`);

    trackOn('origin');
    await startPullRequest();
    await run(`$click('[data-test=create-pr] button', 'Create Pull Request')`);
    // The toasts match the Cloud ones above, so wait for the request itself.
    await until(() => dw('POST', `${repoApi}/pull-requests`), 'pull request created on the server', 5000);
    await waitFor(`!document.querySelector('[data-test=create-pr]')`, 'data center pull request created');
    assert(
      JSON.stringify(dw('POST', `${repoApi}/pull-requests`)?.body) ===
        JSON.stringify({
          title: 'Polish login',
          description: '',
          fromRef: { id: 'refs/heads/feature/login', repository: { slug: 'demo', project: { key: 'ADA' } } },
          toRef: { id: `refs/heads/${main}`, repository: { slug: 'demo', project: { key: 'ADA' } } },
          reviewers: [{ user: { name: 'bob' } }],
        }),
      'data center create request: ' + JSON.stringify(dw('POST', `${repoApi}/pull-requests`)?.body),
    );
    await key('Escape');
    await run(`document.querySelector('[data-test=pr-panel] .gh-head button[title=Close]')?.click()`);

    await openIntegration('bitbucket-dc');
    await waitFor(`document.querySelector('[data-test=bbdc-disconnect]')`, 'data center account shown');
    await run(`$click('[data-test=bbdc-disconnect]')`);
    await waitFor(`$t('[data-test=bbdc-status]', 'Not set up')`, 'data center forgotten');
    await run(`$click('[data-integration=bitbucket]')`);
    await waitFor(`document.querySelector('[data-test=bitbucket-disconnect]')`, 'bitbucket account shown');
    await run(`$click('[data-test=bitbucket-disconnect]')`);
    await waitFor(`$t('[data-test=bitbucket-status]', 'Not connected')`, 'bitbucket disconnected');
    await run(`$click('.pref-exit')`);
    gitc(demo, 'remote', 'remove', 'origin');
    gitc(demo, 'switch', '-q', startBranch);
    dcServer.close();
  }
});
