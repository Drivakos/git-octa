// GitHub Enterprise Server, from a mock server.
import http from 'node:http';
import { test } from '@playwright/test';
import { useApp, gitc, port } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, shot, openIntegration } = h;
let demo, main;
test.beforeAll(() => ({ demo, main } = h));

// An SSH key pair (Preferences > SSH), to add to the hosting accounts.
test.beforeAll(async () => {
  await run(`await window.octa.sshGenerate()`);
});

test('GitHub Enterprise Server: server setup (no server avatar), pull requests and GitHub Issues sections from /api/v3, pull request view with comments, Disconnect', async () => {
  // GitHub Enterprise Server, from a mock server whose address is saved in
  // Preferences: REST under /api/v3, pull requests and issues in the sections,
  // the pull request view, Disconnect.
  {
    const assert = (cond, msg) => {
      if (!cond) throw new Error(msg);
    };
    const loginSha = gitc(demo, 'rev-parse', 'feature/login');
    const section = (title) =>
      `$all('.side-section').find((s) => s.querySelector('.side-title')?.textContent === '${title}')`;
    const prPanel = `document.querySelector('[data-test=pr-panel]')`;
    const WEB = `http://127.0.0.1:${port(9477)}`;
    const R = '/api/v3/repos/ada/demo';
    const person = (login) => ({ login, avatar_url: `${WEB}/avatars/u/${login}` });
    const pull = {
      number: 5,
      title: 'Polish login',
      body: 'Makes the login page nicer',
      html_url: `${WEB}/ada/demo/pull/5`,
      state: 'open',
      user: person('bob'),
      assignees: [],
      requested_reviewers: [person('ada')],
      labels: [{ name: 'ui' }],
      draft: false,
      head: { ref: 'feature/login', sha: loginSha, repo: { full_name: 'ada/demo', owner: { login: 'ada' } } },
      base: { ref: main, repo: { full_name: 'ada/demo' } },
      commits: 1,
      additions: 1,
      deletions: 0,
      changed_files: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
    };
    const ghePaths = [];
    const gheServer = http.createServer((req, res) => {
      const json = (status, b) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(b));
      };
      const path = req.url.split('?')[0];
      ghePaths.push(path);
      if (req.headers.authorization !== 'Bearer ghe-test-token') return json(401, { message: 'Bad credentials' });
      if (path === '/api/v3/user') return json(200, { ...person('ada'), name: 'Ada Lovelace' });
      if (path === `${R}/pulls`) return json(200, [pull]);
      if (path === `${R}/issues`)
        return json(200, [
          {
            number: 8,
            title: 'Login is slow',
            html_url: `${WEB}/ada/demo/issues/8`,
            user: person('bob'),
            assignees: [person('ada')],
            labels: [{ name: 'perf' }],
            comments: 0,
          },
          { number: 5, title: 'Polish login', pull_request: {} },
        ]);
      if (path === `${R}/pulls/5`) return json(200, { ...pull, mergeable: true, mergeable_state: 'clean' });
      if (path === `${R}/issues/5/comments`)
        return json(200, [{ id: 1, body: 'Nice work', user: person('ada'), created_at: '2026-01-02T00:00:00Z' }]);
      if (path === `${R}/pulls/5/reviews`) return json(200, []);
      if (path === `${R}/pulls/5/files`)
        return json(200, [{ filename: 'login.txt', status: 'added', additions: 1, deletions: 0 }]);
      if (path === `${R}/commits/${loginSha}/check-runs`) return json(200, { check_runs: [] });
      if (path === `${R}/commits/${loginSha}/status`) return json(200, { statuses: [] });
      if (path === R) return json(200, { default_branch: main, permissions: { push: true }, allow_merge_commit: true });
      if (path === `${R}/labels`) return json(200, [{ name: 'ui' }]);
      if (path === `${R}/assignees`) return json(200, [person('ada'), person('bob')]);
      json(404, { message: 'Not Found' });
    });
    await new Promise((r) => gheServer.listen(port(9477), '127.0.0.1', r));

    await openIntegration('github-es');
    await waitFor(`$t('[data-test=github-es-status]', 'Not set up')`, 'github enterprise not set up');
    await run(`$type('[data-test=github-es-url]', '${WEB}/'); $type('[data-test=github-es-token]', 'ghe-test-token')`);
    await run(
      `document.querySelector('[data-test=github-es-token]').closest('.input-row').querySelector('button').click()`,
    );
    await waitFor(
      `$t('[data-test=github-es-status]', '@ada (Ada Lovelace)') && $t('[data-test=github-es-status]', 'On ${WEB}') && $t('[data-test=github-es-status]', 'Connected')`,
      'github enterprise connected',
    );
    assert(
      await run(`return !document.querySelector('[data-test=github-es-status] img')`),
      'no avatar from the server (the CSP blocks it)',
    );
    await shot('47-github-enterprise-integrations');
    await run(`$click('.pref-exit')`);

    gitc(demo, 'remote', 'add', 'origin', `${WEB}/ada/demo.git`);
    await waitFor(
      `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '1' && ${section('GitHub Issues')}?.querySelector('.side-head .count')?.textContent === '1'`,
      'github enterprise pull requests and issues',
    );
    await run(
      `if (!${section('Pull Requests')}.classList.contains('open')) ${section('Pull Requests')}.querySelector('.side-head').click()`,
    );
    await run(`$t('.side-item', '#5 Polish login').click()`);
    await waitFor(
      `${prPanel}?.textContent.includes('bob wants to merge feature/login into ${main}') && $t('[data-test=pr-panel] .gh-comment', 'Nice work')`,
      'github enterprise pull request view',
    );
    assert(
      ghePaths.includes(`${R}/pulls/5`) && !ghePaths.some((p) => p.startsWith('/repos/')),
      'REST goes to /api/v3: ' + JSON.stringify(ghePaths),
    );
    await shot('48-github-enterprise-pull-request');
    await key('Escape');
    await run(`document.querySelector('[data-test=pr-panel] .gh-head button[title=Close]')?.click()`);

    await openIntegration('github-es');
    await waitFor(`document.querySelector('[data-test=github-es-disconnect]')`, 'github enterprise account shown');
    await run(`$click('[data-test=github-es-disconnect]')`);
    await waitFor(`$t('[data-test=github-es-status]', 'Not set up')`, 'github enterprise forgotten');
    await run(`$click('.pref-exit')`);
    gitc(demo, 'remote', 'remove', 'origin');
    gheServer.close();
  }
});
