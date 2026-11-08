// GitLab Self-Managed, from a mock server.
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

test('GitLab Self-Managed: server setup, merge requests and GitLab Issues sections, merge request view (comments, stats, no Request Changes), merge with the head commit and GitLab’s merge message, Disconnect; Azure DevOps page', async () => {
  // GitLab Self-Managed, from a mock server whose address is saved in
  // Preferences: merge requests and issues in the sections, the merge request
  // view and its merge, Disconnect. Azure DevOps' page asks for its settings.
  {
    const assert = (cond, msg) => {
      if (!cond) throw new Error(msg);
    };
    const loginSha = gitc(demo, 'rev-parse', 'feature/login');
    const baseSha = gitc(demo, 'rev-parse', 'feature/login~2');
    const section = (title) =>
      `$all('.side-section').find((s) => s.querySelector('.side-title')?.textContent === '${title}')`;
    const prPanel = `document.querySelector('[data-test=pr-panel]')`;
    const glWrites = [];
    const P = '/gitlab/api/v4/projects/team%2Fdemo';
    const person = (username, id) => ({ id, username, name: username === 'ada' ? 'Ada Lovelace' : 'Bob' });
    let merged = false;
    const mr = () => ({
      iid: 3,
      title: 'Polish login',
      description: 'Makes the login page nicer',
      web_url: `http://127.0.0.1:${port(9476)}/gitlab/team/demo/-/merge_requests/3`,
      state: merged ? 'merged' : 'opened',
      author: person('bob', 2),
      assignees: [],
      reviewers: [person('ada', 1)],
      labels: ['ui'],
      draft: false,
      source_branch: 'feature/login',
      target_branch: main,
      sha: loginSha,
      source_project_id: 1,
      target_project_id: 1,
      detailed_merge_status: 'mergeable',
      diff_refs: { head_sha: loginSha, base_sha: baseSha },
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
    });
    const glServer = http.createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const json = (status, b) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(b));
      };
      if (req.headers.authorization !== 'Bearer gl-test-token') return json(401, { message: '401 Unauthorized' });
      const path = req.url.split('?')[0];
      if (req.method !== 'GET') glWrites.push({ method: req.method, url: path, body: raw ? JSON.parse(raw) : null });
      if (path === '/gitlab/api/v4/user') return json(200, person('ada', 1));
      if (path === `${P}/merge_requests`) return json(200, merged ? [] : [mr()]);
      if (path === `${P}/issues`)
        return json(200, [
          {
            iid: 9,
            title: 'Login is slow',
            web_url: `http://127.0.0.1:${port(9476)}/gitlab/team/demo/-/issues/9`,
            author: person('bob', 2),
            assignees: [person('ada', 1)],
            labels: ['perf'],
            user_notes_count: 0,
          },
        ]);
      if (path === `${P}/merge_requests/3`) return json(200, mr());
      if (path === `${P}/merge_requests/3/notes`)
        return json(200, [{ id: 1, body: 'Nice work', author: person('ada', 1), created_at: '2026-01-02T00:00:00Z' }]);
      if (path === `${P}/merge_requests/3/approvals`) return json(200, { approved_by: [] });
      if (path === `${P}/merge_requests/3/diffs`)
        return json(200, [
          { old_path: 'login.txt', new_path: 'login.txt', new_file: true, diff: '@@ -0,0 +1 @@\n+login\n' },
        ]);
      if (path === `${P}/merge_requests/3/commits`) return json(200, [{ id: loginSha }]);
      if (path === `${P}/merge_requests/3/merge`) {
        merged = true;
        return json(200, mr());
      }
      if (path === P)
        return json(200, {
          id: 1,
          default_branch: main,
          merge_method: 'merge',
          squash_option: 'default_off',
          permissions: { project_access: { access_level: 40 } },
        });
      if (path === `${P}/labels`) return json(200, [{ name: 'ui' }]);
      if (path === `${P}/members/all`) return json(200, [person('ada', 1), person('bob', 2)]);
      json(404, { message: '404 Not Found' });
    });
    await new Promise((r) => glServer.listen(port(9476), '127.0.0.1', r));

    await openIntegration('gitlab-sm');
    await waitFor(`$t('[data-test=gitlab-sm-status]', 'Not set up')`, 'gitlab not set up');
    await run(
      `$type('[data-test=gitlab-sm-url]', 'http://127.0.0.1:${port(9476)}/gitlab/'); $type('[data-test=gitlab-sm-token]', 'gl-test-token')`,
    );
    await run(
      `document.querySelector('[data-test=gitlab-sm-token]').closest('.input-row').querySelector('button').click()`,
    );
    await waitFor(
      `$t('[data-test=gitlab-sm-status]', '@ada (Ada Lovelace)') && $t('[data-test=gitlab-sm-status]', 'On http://127.0.0.1:${port(9476)}/gitlab') && $t('[data-test=gitlab-sm-status]', 'Connected')`,
      'gitlab connected',
    );
    await shot('45-gitlab-integrations');
    // Azure DevOps: its page, with the settings it needs and where SSH keys go.
    await run(`$click('[data-integration=azure]')`);
    await waitFor(
      `$t('[data-test=azure-status]', 'Not set up') && document.querySelector('[data-test=azure-org]') && document.querySelector('[data-test=azure-token]')`,
      'azure page',
    );
    await run(`$click('.pref-exit')`);

    gitc(demo, 'remote', 'add', 'origin', `http://127.0.0.1:${port(9476)}/gitlab/team/demo.git`);
    await waitFor(
      `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '1' && ${section('GitLab Issues')}`,
      'gitlab merge requests and issues',
    );
    await run(
      `if (!${section('Pull Requests')}.classList.contains('open')) ${section('Pull Requests')}.querySelector('.side-head').click()`,
    );
    await run(`$t('.side-item', '#3 Polish login').click()`);
    await waitFor(
      `${prPanel}?.textContent.includes('bob wants to merge feature/login into ${main}') && $t('[data-test=pr-panel] .gh-comment', 'Nice work')`,
      'gitlab merge request view',
    );
    assert(
      await run(
        `return ${prPanel}.textContent.includes('1 commit · 1 file changed') && !$all('[data-test=pr-panel] .gh-radio').some((l) => l.textContent.includes('Request Changes'))`,
      ),
      'gitlab stats, and no Request Changes (its API has none)',
    );
    await shot('46-gitlab-merge-request');
    await run(`$click('[data-test=pr-panel] button', 'Confirm Merge commit')`);
    await waitFor(`$t('[data-test=pr-panel]', 'Pull request merged')`, 'gitlab merged');
    const merge = glWrites.find((x) => x.method === 'PUT' && x.url === `${P}/merge_requests/3/merge`)?.body;
    assert(
      merge?.squash === false &&
        merge.sha === loginSha &&
        merge.merge_commit_message.startsWith(`Merge branch 'feature/login' into '${main}'`),
      'gitlab merge request: ' + JSON.stringify(merge),
    );
    await key('Escape');
    await run(`document.querySelector('[data-test=pr-panel] .gh-head button[title=Close]')?.click()`);

    await openIntegration('gitlab-sm');
    await waitFor(`document.querySelector('[data-test=gitlab-sm-disconnect]')`, 'gitlab account shown');
    await run(`$click('[data-test=gitlab-sm-disconnect]')`);
    await waitFor(`$t('[data-test=gitlab-sm-status]', 'Not set up')`, 'gitlab forgotten');
    await run(`$click('.pref-exit')`);
    gitc(demo, 'remote', 'remove', 'origin');
    glServer.close();
  }
});
