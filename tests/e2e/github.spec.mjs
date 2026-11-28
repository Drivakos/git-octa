// Pull requests and issues from a mock GitHub, and app updates.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { test } from '@playwright/test';
import { useApp, gitc, port } from './harness.mjs';

const h = useApp();
const { run, until, never, waitFor, key, shot, openIntegration } = h;
const { palette, cloneFromHost, cloneField, keyAdded } = h;
const gitPort = `${port(9471)}`;
let fixture, demo, main, shotsDir;
test.beforeAll(() => ({ fixture, demo, main, shotsDir } = h));

// An SSH key pair (Preferences > SSH), to add to the hosting accounts.
test.beforeAll(async () => {
  await run(`await window.octa.sshGenerate()`);
});

test('Pull Requests and GitHub Issues: default filters with counts; pull request view (checks, reviewers, sanitized description, file diff, comment, review, squash merge, delete branch); issue view (close); Create Pull Request panel; fork checkout menu, section search, custom filter, branch from an issue; Connect to GitHub in the browser (device code), the connected token answers the HTTPS login for git, the Clone dialog lists the account’s repositories, the SSH key added to the account, Disconnect', async () => {
  // The Clone dialog's list of the connected account's repositories on `host`.

  // Pull Requests and GitHub Issues, from a mock GitHub API (GITOCTA_GITHUB_API)
  {
    const assert = (cond, msg) => {
      if (!cond) throw new Error(msg);
    };
    const loginSha = gitc(demo, 'rev-parse', 'feature/login');
    const pr = (number, title, author, head, extra = {}) => ({
      number,
      title,
      html_url: `https://github.com/ada/demo/pull/${number}`,
      user: { login: author },
      assignees: [],
      requested_reviewers: [],
      labels: [],
      draft: false,
      head: {
        ref: head.ref,
        sha: head.sha,
        repo: {
          full_name: head.repo,
          owner: { login: head.repo.split('/')[0] },
          clone_url: `https://github.com/${head.repo}.git`,
        },
      },
      base: { ref: main, repo: { full_name: 'ada/demo' } },
      ...extra,
    });
    const baseSha = gitc(demo, 'rev-parse', 'feature/login~2');
    const writes = [];
    const comments = [];
    let merged = false;
    let release = {
      tag_name: 'v99.0.0',
      html_url: 'https://github.com/Drivakos/git-octa-releases/releases/tag/v99.0.0',
    };
    const releaseAuth = [];
    const ghServer = http.createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const json = (status, body) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(body === undefined ? '' : JSON.stringify(body));
      };
      // The source repository has no public release (it may still be private).
      if (req.url === '/repos/Drivakos/git-octa/releases/latest') return json(404, { message: 'Not Found' });
      if (req.url === '/repos/Drivakos/git-octa-releases/releases/latest') {
        releaseAuth.push(req.headers.authorization ?? null);
        return release ? json(200, release) : json(404, { message: 'Not Found' });
      }
      if (req.method !== 'GET') {
        const body = raw ? JSON.parse(raw) : null;
        writes.push({ method: req.method, url: req.url, body });
        if (req.url === '/repos/ada/demo/issues/1/comments') {
          const c = {
            id: comments.length + 10,
            user: { login: 'ada' },
            body: body.body,
            body_html: `<p>${body.body}</p>`,
            created_at: '2026-01-03T00:00:00Z',
          };
          comments.push(c);
          return json(201, c);
        }
        if (req.url === '/repos/ada/demo/pulls/1/merge') {
          merged = true;
          return json(200, { merged: true });
        }
        if (req.url === '/repos/ada/demo/pulls')
          return json(201, { number: 9, html_url: 'https://github.com/ada/demo/pull/9' });
        if (req.url === '/login/device/code')
          return json(200, {
            device_code: 'octa-device',
            user_code: 'WDJB-MJHT',
            verification_uri: `http://127.0.0.1:${port(9473)}/login/device`,
            expires_in: 900,
            interval: 0.2,
          });
        if (req.url === '/login/oauth/access_token') {
          // Pending until the second poll, as while the user is still on GitHub.
          return json(
            200,
            writes.filter((x) => x.url === req.url).length < 2
              ? { error: 'authorization_pending' }
              : {
                  access_token: 'gho_octatest',
                  refresh_token: 'ghr_octatest',
                  expires_in: 28800,
                  refresh_token_expires_in: 15897600,
                  token_type: 'bearer',
                  scope: 'repo',
                },
          );
        }
        return json(req.method === 'DELETE' ? 204 : 200, req.method === 'DELETE' ? undefined : {});
      }
      if (req.url === '/repos/ada/demo')
        return json(200, {
          default_branch: main,
          permissions: { push: true },
          allow_merge_commit: true,
          allow_squash_merge: true,
          allow_rebase_merge: false,
        });
      if (req.url.startsWith('/repos/ada/demo/labels')) return json(200, [{ name: 'bug' }, { name: 'docs' }]);
      if (req.url.startsWith('/repos/ada/demo/assignees')) return json(200, [{ login: 'ada' }, { login: 'bob' }]);
      if (req.url === '/repos/ada/demo/pulls/1') {
        return json(200, {
          ...pr(1, 'Add login page', 'ada', { ref: 'feature/login', sha: loginSha, repo: 'ada/demo' }),
          body: 'Adds the login',
          body_html:
            '<p>Adds the <strong>login</strong></p><script>window.hacked = 1</script><img src=x onerror="window.hacked = 2">' +
            '<noscript><p title="</noscript><img src=x onerror=window.hacked=3>"></p></noscript>' +
            '<a href="java&#x09;script:window.hacked=4">js</a><a href="data:text/html,x">data</a><a href="https://example.com/ok">ok</a>' +
            '<form action="https://example.com"><button formaction="javascript:1">b</button><input name="q"></form>' +
            '<svg><a xlink:href="javascript:1"><text>s</text></a></svg><iframe srcdoc="<script>parent.hacked=5</script>"></iframe>' +
            '<ul><li class="task-list-item modal-backdrop"><input type="checkbox" checked> done</li></ul>' +
            '<p style="position:fixed;inset:0" class="modal">styled</p>',
          state: merged ? 'closed' : 'open',
          merged,
          mergeable: true,
          mergeable_state: 'clean',
          commits: 2,
          additions: 2,
          deletions: 0,
          changed_files: 1,
          base: { ref: main, sha: baseSha, repo: { full_name: 'ada/demo' } },
        });
      }
      if (req.url.startsWith('/repos/ada/demo/pulls/1/reviews'))
        return json(200, [
          { id: 1, user: { login: 'bob' }, state: 'APPROVED', body: '', submitted_at: '2026-01-01T00:00:00Z' },
        ]);
      if (req.url.startsWith('/repos/ada/demo/issues/1/comments')) return json(200, comments);
      if (req.url.startsWith('/repos/ada/demo/pulls/1/files'))
        return json(200, [{ filename: 'login.txt', status: 'added', additions: 2, deletions: 0 }]);
      if (req.url.startsWith(`/repos/ada/demo/commits/${loginSha}/check-runs`))
        return json(200, {
          check_runs: [{ name: 'build', status: 'completed', conclusion: 'success', html_url: 'https://ci.example/1' }],
        });
      if (req.url === `/repos/ada/demo/commits/${loginSha}/status`) return json(200, { statuses: [] });
      if (req.url === '/repos/ada/demo/issues/4')
        return json(200, {
          number: 4,
          title: 'Login fails',
          html_url: 'https://github.com/ada/demo/issues/4',
          user: { login: 'bob' },
          assignees: [{ login: 'ada' }],
          labels: [{ name: 'bug' }],
          state: 'open',
          body: 'It fails',
          body_html: '<p>It fails</p>',
          created_at: '2026-01-01T00:00:00Z',
        });
      if (req.url.startsWith('/repos/ada/demo/issues/4/comments')) return json(200, []);
      if (req.url === '/user')
        return json(
          200,
          req.headers.authorization === 'Bearer gho_octatest'
            ? { login: 'ada', name: 'Ada Lovelace' }
            : { login: 'ada' },
        );
      if (req.url === '/user/repos?per_page=100&sort=updated')
        return json(200, [
          {
            full_name: 'ada/tools',
            private: true,
            description: null,
            clone_url: 'https://github.com/ada/tools.git',
            ssh_url: 'git@github.com:ada/tools.git',
            updated_at: '2026-01-01T00:00:00Z',
          },
          {
            full_name: 'ada/demo',
            private: false,
            description: 'The demo',
            clone_url: 'https://github.com/ada/demo.git',
            ssh_url: 'git@github.com:ada/demo.git',
            updated_at: '2026-03-01T00:00:00Z',
          },
        ]);
      if (req.url.startsWith('/repos/ada/demo/pulls?')) {
        return json(200, [
          pr(1, 'Add login page', 'ada', { ref: 'feature/login', sha: loginSha, repo: 'ada/demo' }),
          pr(
            2,
            'Fix crash',
            'bob',
            { ref: 'crash', sha: 'b'.repeat(40), repo: 'ada/demo' },
            { requested_reviewers: [{ login: 'ada' }], labels: [{ name: 'bug' }] },
          ),
          pr(
            3,
            'Faster startup',
            'bob',
            { ref: 'fast', sha: 'c'.repeat(40), repo: 'bob/demo' },
            { assignees: [{ login: 'ada' }], draft: true },
          ),
        ]);
      }
      if (req.url.startsWith('/repos/ada/demo/issues?')) {
        return json(200, [
          {
            number: 4,
            title: 'Login fails',
            html_url: 'https://github.com/ada/demo/issues/4',
            user: { login: 'bob' },
            assignees: [{ login: 'ada' }],
            labels: [{ name: 'bug' }],
          },
          {
            number: 5,
            title: 'Write docs',
            html_url: 'https://github.com/ada/demo/issues/5',
            user: { login: 'bob' },
            assignees: [],
            labels: [],
          },
        ]);
      }
      json(404, { message: 'Not Found' });
    });
    await new Promise((r) => ghServer.listen(port(9473), '127.0.0.1', r));

    // Help > Check for Updates (here from the palette): asks for the latest release without the token.
    await key('P', { ctrl: true, shift: true });
    await palette('check for updates');
    await waitFor(
      `$t('.modal h3', 'Update available') && $t('.modal .dialog-msg', 'Git Octa 99.0.0 is available')`,
      'update offered',
    );
    await shot('39a-update-available');
    await run(`$click('.modal .dialog-actions button', 'Cancel')`);
    // A development build can't install it, so the status bar links to the release page.
    await waitFor(`$t('[data-test=update]', 'Git Octa 99.0.0 is available')`, 'update in the status bar');
    // It also gets a notification that stays up. Closing it only hides it until the next start.
    await waitFor(
      `$t('.toast', 'Git Octa 99.0.0 is available') && $t('.toast .toast-action', 'Download') && $t('.toast .toast-more', "Don't show again")`,
      'update notification',
    );
    await shot('39a-update-notification');
    await run(`$click('.toast', 'Git Octa 99.0.0 is available')`);
    await waitFor(`!$t('.toast', 'Git Octa 99.0.0 is available')`, 'update notification closed');
    await never(
      `(await window.octa.uiPrefs()).data.updateNoticeSkipped != null`,
      'closing the notice skipped the version',
    );
    // Don't show again skips that version only: the next one notifies again.
    const newRelease = (tag) => ({ tag_name: tag, html_url: release.html_url });
    const checkNow = async () => {
      await key('P', { ctrl: true, shift: true });
      await palette('check for updates');
      await waitFor(`$t('.modal h3', 'Update available')`, 'update offered again');
      await run(`$click('.modal .dialog-actions button', 'Cancel')`);
    };
    release = newRelease('v99.1.0');
    await checkNow();
    await waitFor(`$t('.toast', 'Git Octa 99.1.0 is available')`, 'newer update notification');
    await run(`$click('.toast .toast-more', "Don't show again")`);
    await waitFor(`!$t('.toast', 'Git Octa 99.1.0 is available')`, 'update notification skipped');
    await waitFor(
      `(await window.octa.uiPrefs()).data.updateNoticeSkipped === '99.1.0'`,
      'skipped version remembered in the settings',
    );
    release = newRelease('v99.2.0');
    await checkNow();
    await waitFor(`$t('.toast', 'Git Octa 99.2.0 is available')`, 'next version notifies again');
    await run(`$click('.toast', 'Git Octa 99.2.0 is available')`);
    // A skipped version gets no notification again, only the status bar.
    release = newRelease('v99.3.0');
    await checkNow();
    await waitFor(`$t('.toast', 'Git Octa 99.3.0 is available')`, 'notification for 99.3.0');
    await run(`$click('.toast .toast-more', "Don't show again")`);
    await waitFor(`!$t('.toast', 'Git Octa 99.3.0 is available')`, '99.3.0 skipped');
    await checkNow();
    await waitFor(`$t('[data-test=update]', 'Git Octa 99.3.0 is available')`, 'status bar offers the skipped version');
    await never(`$t('.toast', 'Git Octa 99.3.0 is available')`, 'a notification for a skipped version');
    release = { tag_name: 'v0.5.0', html_url: release.html_url };
    await key('P', { ctrl: true, shift: true });
    await palette('check for updates');
    await waitFor(`$t('.toast, .sb-note', 'is the latest version')`, 'up to date');
    await waitFor(`!document.querySelector('[data-test=update]')`, 'status bar update cleared');
    // A failed check stays in the status bar, and clicking it checks again.
    const upToDate = release;
    release = null;
    await key('P', { ctrl: true, shift: true });
    await palette('check for updates');
    await waitFor(`$t('.toast', "Couldn't check for updates: No published release found")`, 'check error toast');
    await waitFor(
      `$t('[data-test=update]', "Couldn't check for updates") && document.querySelector('[data-test=update]').title.includes('Drivakos/git-octa/releases')`,
      'check error in the status bar',
    );
    await shot('39b-update-check-failed');
    release = upToDate;
    await run(`$click('[data-test=update]')`);
    await waitFor(`!document.querySelector('[data-test=update]')`, 'check error cleared after a retry');
    assert(
      releaseAuth.length === 8 && releaseAuth.every((a) => a === null),
      'no token sent: ' + JSON.stringify(releaseAuth),
    );
    const startBranch = gitc(demo, 'branch', '--show-current');
    gitc(demo, 'remote', 'add', 'origin', 'https://github.com/ada/demo.git');
    const section = (title) =>
      `$all('.side-section').find((s) => s.querySelector('.side-title')?.textContent === '${title}')`;
    const groups = (title) =>
      run(
        `return [...${section(title)}.querySelectorAll('.side-item.group')].filter((g) => !g.classList.contains('nested-group')).map((g) => g.querySelector('.item-name').textContent + ' ' + g.querySelector('.track').textContent)`,
      );
    await waitFor(
      `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '3'`,
      'pull requests section',
    );
    // Both start folded at the bottom of the panel.
    assert(
      await run(
        `return !${section('Pull Requests')}.classList.contains('open') && !${section('GitHub Issues')}.classList.contains('open')`,
      ),
      'hosting sections start collapsed',
    );
    await run(
      `${section('Pull Requests')}.querySelector('.side-head').click(); ${section('GitHub Issues')}.querySelector('.side-head').click()`,
    );
    assert(
      JSON.stringify(await groups('Pull Requests')) ===
        JSON.stringify(['My Pull Requests 1', 'Assigned To Me 1', 'Review Requested 1', 'All Pull Requests 3']),
      'default pull request filters: ' + (await groups('Pull Requests')),
    );
    await waitFor(
      `${section('GitHub Issues')}?.querySelector('.side-head .count')?.textContent === '2'`,
      'issues section',
    );
    assert(
      JSON.stringify(await groups('GitHub Issues')) === JSON.stringify(['All Open Issues 2', 'My Open Issues 1']),
      'default issue filters: ' + (await groups('GitHub Issues')),
    );
    await shot('38-pull-requests');

    // A pull request row opens the pull request view and highlights its head commit.
    await run(`$t('.side-item', '#1 Add login page').click()`);
    await waitFor(
      `document.querySelector('.graph-row.selected .msg-text')?.textContent === 'Polish login'`,
      'pull request head selected in the graph',
    );
    const prPanel = `document.querySelector('[data-test=pr-panel]')`;
    await waitFor(
      `${prPanel}?.textContent.includes('Every check passed') && ${prPanel}.querySelector('.md strong')?.textContent === 'login'`,
      'pull request view',
    );
    assert(
      await run(`const md = ${prPanel}.querySelector('.md');
        const links = [...md.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'));
        const box = md.querySelector('input');
        return !window.hacked && !md.querySelector('script, noscript, form, button, svg, iframe, [onerror], [style], [formaction], .modal, .modal-backdrop')
          && md.querySelectorAll('input').length === 1 && box.type === 'checkbox' && box.disabled && box.checked
          && md.querySelector('li').className === 'task-list-item'
          && links.length === 1 && links[0] === 'https://example.com/ok'
          && [...md.querySelectorAll('a')].every((a) => a.target === '_blank' && a.rel === 'noreferrer')`),
      'description sanitized',
    );
    // Chromium reports the payload's onerror against the page's policy as soon as
    // it parses the description, even in an inert document; it never runs.
    h.expectErrors(/^Executing inline event handler violates the following Content Security Policy/);
    assert(
      await run(
        `return ${prPanel}.textContent.includes('ada wants to merge feature/login into ${main}') && $t('.gh-reviewer', 'bob')?.textContent.includes('approved')`,
      ),
      'pull request summary and reviewers',
    );
    await h.clickUntil(
      `$click('[data-test=pr-panel] .file-row', 'login.txt')`,
      `$t('.diff-table', 'login')`,
      'pull request file diff from the repository',
    );
    await shot('40-pull-request-view');
    await h.clickUntil(
      `$click('[data-test=pr-panel] .file-row', 'login.txt')`,
      `!document.querySelector('.diff-table') && !$t('[data-test=pr-panel] .file-row.active', 'login.txt')`,
      'second click on the file closes its diff',
    );
    await h.clickUntil(
      `$click('[data-test=pr-panel] .file-row', 'login.txt')`,
      `$t('.diff-table', 'login')`,
      'third click opens it again',
    );
    await key('Escape');
    await waitFor(
      `!document.querySelector('.diff-table') && $t('.side-item', '#4 Login fails')`,
      'diff closed, left panel back',
    );
    await run(`$type(${prPanel}.querySelector('.gh-add-comment textarea'), 'Ship it')`);
    await run(`$click('[data-test=pr-panel] .gh-add-comment button', 'Add Comment')`);
    await waitFor(`$t('[data-test=pr-panel] .gh-comment', 'Ship it')`, 'comment added');
    await run(
      `$all('[data-test=pr-panel] .gh-radio').find((l) => l.textContent.includes('Approve')).querySelector('input').click()`,
    );
    await run(`$click('[data-test=pr-panel] button', 'Submit Review')`);
    await waitFor(`$t('.toast, .sb-note', 'Review submitted')`, 'review submitted');
    await run(`$select(${prPanel}.querySelector('.gh-block select'), 'squash')`);
    await waitFor(`$t('[data-test=pr-panel] button', 'Confirm Squash and merge')`, 'squash picked');
    assert(
      await run(`return ![...${prPanel}.querySelector('.gh-block select').options].some((o) => o.value === 'rebase')`),
      'disabled merge methods hidden',
    );
    await run(`$click('[data-test=pr-panel] button', 'Confirm Squash and merge')`);
    await waitFor(`$t('[data-test=pr-panel]', 'Pull request merged')`, 'merged');
    await run(`$click('[data-test=pr-panel] button', 'Delete branch')`);
    await waitFor(`$t('.toast, .sb-note', 'Deleted feature/login on GitHub')`, 'branch deleted on GitHub');
    const w = (url) => writes.find((x) => x.url === url);
    assert(w('/repos/ada/demo/issues/1/comments')?.body.body === 'Ship it', 'comment posted');
    assert(
      JSON.stringify(w('/repos/ada/demo/pulls/1/reviews')?.body) === JSON.stringify({ event: 'APPROVE', body: '' }),
      'review posted',
    );
    assert(
      JSON.stringify(w('/repos/ada/demo/pulls/1/merge')?.body) ===
        JSON.stringify({
          merge_method: 'squash',
          sha: loginSha,
          commit_title: 'Add login page (#1)',
          commit_message: '',
        }),
      'merge request: ' + JSON.stringify(w('/repos/ada/demo/pulls/1/merge')?.body),
    );
    assert(w('/repos/ada/demo/git/refs/heads/feature/login')?.method === 'DELETE', 'branch delete request');
    await run(`$all('[data-test=pr-panel] .gh-head button').find((b) => b.title === 'Close').click()`);
    await waitFor(`!${prPanel}`, 'pull request view closed');

    // An issue opens in the right panel; it can be closed from there.
    await run(`$t('.side-item', '#4 Login fails').click()`);
    await waitFor(
      `$t('[data-test=issue-panel]', 'Created by bob') && $t('[data-test=issue-panel] .md', 'It fails') && document.querySelector('[data-test=issue-branch-name]')?.value === '4-login-fails'`,
      'issue view',
    );
    await run(`$click('[data-test=issue-panel] button', 'Close issue')`);
    await until(() => writes.some((x) => x.url === '/repos/ada/demo/issues/4'), 'issue closed on the server', 5000);
    assert(
      JSON.stringify(writes.find((x) => x.url === '/repos/ada/demo/issues/4')?.body) ===
        JSON.stringify({ state: 'closed' }),
      'issue closed',
    );
    await run(`$all('[data-test=issue-panel] .gh-head button').find((b) => b.title === 'Close').click()`);

    // The Create Pull Request panel, from a pushed branch's menu.
    gitc(demo, 'update-ref', 'refs/remotes/origin/feature/login', loginSha);
    gitc(demo, 'update-ref', `refs/remotes/origin/${main}`, gitc(demo, 'rev-parse', main));
    gitc(demo, 'branch', '-q', '--set-upstream-to=origin/feature/login', 'feature/login');
    await waitFor(
      `$all('.side-item').some((e) => e.title === 'feature/login → origin/feature/login')`,
      'branch tracks origin',
    );
    await run(`$ctx($all('.side-item').find((e) => e.title === 'feature/login → origin/feature/login'))`);
    await run(`$click('.context-menu .menu-item', 'Start a pull request from feature/login')`);
    await waitFor(
      `document.querySelector('[data-test=pr-title]')?.value === 'Polish login' && document.querySelector('[data-test=pr-to-branch]')?.value === '${main}' && document.querySelector('[data-test=pr-from-branch]')?.value === 'feature/login'`,
      'create pull request panel',
    );
    await run(
      `$select($all('[data-test=create-pr] .gh-pick').find((p) => p.textContent.startsWith('Reviewers')).querySelector('select'), 'bob')`,
    );
    await run(`$all('[data-test=create-pr] .gh-draft input')[0].click()`);
    await shot('41-create-pull-request');
    await run(`$click('[data-test=create-pr] button', 'Create Pull Request')`);
    await waitFor(
      `$t('.toast, .sb-note', 'Pull request opened') && !document.querySelector('[data-test=create-pr]')`,
      'pull request created',
    );
    assert(
      JSON.stringify(w('/repos/ada/demo/pulls')?.body) ===
        JSON.stringify({ head: 'feature/login', base: main, title: 'Polish login', body: '', draft: true }),
      'create request: ' + JSON.stringify(w('/repos/ada/demo/pulls')?.body),
    );
    assert(
      JSON.stringify(w('/repos/ada/demo/pulls/9/requested_reviewers')?.body) === JSON.stringify({ reviewers: ['bob'] }),
      'reviewers requested',
    );
    await key('Escape');
    await run(`document.querySelector('[data-test=pr-panel] .gh-head button[title=Close]')?.click()`);

    // Its menu checks out a fork's branch through a new remote.
    await run(`$ctx($t('.side-item', '#3 Faster startup'))`);
    const prMenu = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
    assert(
      JSON.stringify(prMenu) ===
        JSON.stringify([
          'View pull request #3 on GitHub',
          'Copy link for pull request #3',
          'Go to fast in graph',
          'Add remote and checkout fast',
        ]),
      'pull request menu: ' + prMenu,
    );
    await key('Escape');

    // Away to a new tab and back: the pull requests show on the next frame, not a skeleton.
    await run(`$all('.tab-icon-btn').find((b) => b.title.startsWith('New tab')).click()`);
    await waitFor(`$t('.tab.active .tab-name', 'New tab')`, 'new tab');
    const prsBack = await run(
      `$click('.tab', 'demo'); await new Promise(requestAnimationFrame); return ${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent ?? null`,
    );
    assert(prsBack === '3', 'pull requests right after switching back: ' + prsBack);
    await run(
      `$all('.tab').find((t) => t.querySelector('.tab-name').textContent === 'New tab').querySelector('.tab-close').click()`,
    );
    await waitFor(`!$t('.tab .tab-name', 'New tab') && $t('.tab.active .tab-name', 'demo')`, 'new tab closed');
    // The new tab had no left panel, so the sections are folded again.
    for (const title of ['Pull Requests', 'GitHub Issues'])
      await run(
        `if (!${section(title)}.classList.contains('open')) ${section(title)}.querySelector('.side-head').click()`,
      );

    // The section's own search, then a custom filter saved for the repository, then removed.
    await run(`$type(${section('Pull Requests')}.querySelector('.side-search input'), '#2')`);
    await waitFor(
      `${section('Pull Requests')}.querySelector('.side-head .count').textContent === '1'`,
      'pull request search',
    );
    await run(`$type(${section('Pull Requests')}.querySelector('.side-search input'), '')`);
    await run(`${section('Pull Requests')}.querySelector('.side-search button').click()`);
    await waitFor(`$t('.modal h3', 'New Pull Request Filter')`, 'filter dialog');
    await run(
      `const [n, q] = $all('.modal .field input'); $type(n, 'Bugs'); $type(q, 'label:bug'); $click('.modal button[type=submit]')`,
    );
    await waitFor(`$all('.side-item.group').some((g) => g.textContent === 'Bugs1')`, 'custom filter row');
    const repoSettings = JSON.parse(
      fs.readFileSync(path.join(path.dirname(shotsDir), 'userdata', 'settings.json'), 'utf8'),
    ).repos[demo];
    assert(
      repoSettings.pullRequests.filters.map((f) => f.name).join() ===
        'My Pull Requests,Assigned To Me,Review Requested,All Pull Requests,Bugs',
      'filters saved for the repository',
    );
    await run(`$ctx($all('.side-item.group').find((g) => g.textContent === 'Bugs1'))`);
    await run(`$click('.context-menu .menu-item', 'Delete filter')`);
    await run(`$click('.modal button', 'Remove')`);
    await waitFor(`!$all('.side-item.group').some((g) => g.textContent === 'Bugs1')`, 'custom filter removed');

    // An issue's menu creates a branch named after it.
    await run(`$ctx($t('.side-item', '#4 Login fails'))`);
    await run(`$click('.context-menu .menu-item', 'Start a Branch for This Issue')`);
    await waitFor(`$all('.modal .field input')[0]?.value === '4-login-fails'`, 'issue branch name');
    await run(`$click('.modal button[type=submit]')`);
    await waitFor(`$t('.toast, .sb-note', 'Created branch 4-login-fails')`, 'issue branch created');
    assert(gitc(demo, 'branch', '--show-current') === '4-login-fails', 'issue branch checked out');

    await openIntegration('github');
    await waitFor(
      `$t('[data-test=github-status]', '@ada') && $t('[data-test=github-status]', 'From the GITHUB_TOKEN / GH_TOKEN environment variable') && !document.querySelector('[data-test=github-disconnect]')`,
      'integrations status',
    );
    await run(`$click('[data-test=github-connect]')`);
    await waitFor(`$t('[data-test=github-code]', 'WDJB-MJHT')`, 'device code shown');
    await shot('39-integrations');
    await waitFor(
      `$t('[data-test=github-status]', '@ada (Ada Lovelace)') && $t('[data-test=github-status]', 'Signed in through Git Octa') && $t('.toast, .sb-note', 'Connected to GitHub as @ada') && !document.querySelector('[data-test=github-device]')`,
      'connected through the browser',
      10000,
    );
    const device = writes.find((x) => x.url === '/login/device/code')?.body;
    assert(
      device?.client_id === 'octa-test-client' &&
        device.scope.split(' ').includes('repo') &&
        device.scope.split(' ').includes('offline_access'),
      'device code asked with the client ID and scopes ' + JSON.stringify(device),
    );
    assert(
      writes
        .filter((x) => x.url === '/login/oauth/access_token')
        .every(
          (x) =>
            x.body.device_code === 'octa-device' &&
            x.body.grant_type === 'urn:ietf:params:oauth:grant-type:device_code',
        ),
      'token polled with the device code',
    );
    await shot('39b-integrations-connected');
    await run(`$click('.pref-exit')`);

    gitc(demo, 'switch', '-q', startBranch);
    gitc(demo, 'branch', '-q', '-D', '4-login-fails');
    gitc(demo, 'remote', 'remove', 'origin');
    await waitFor(`!${section('Pull Requests')}`, 'sections gone without a GitHub remote');
    // The connected account answers git's HTTPS login for the GitHub host, with no prompt,
    // ahead of the user's own credential helper (here one with another account's login).
    const ghOrigin = `http://127.0.0.1:${gitPort}`;
    gitc(
      fixture,
      'config',
      '--global',
      `credential.${ghOrigin}.helper`,
      '!f(){ echo username=other; echo password=wrong; }; f',
    );
    gitc(demo, 'remote', 'add', 'gh', `${ghOrigin}/private.git`);
    const fetched = await run(`return await Promise.race([window.octa.git('fetchRemote', ${JSON.stringify(demo)}, 'gh'),
      new Promise((r) => setTimeout(() => r({ ok: false, prompt: document.querySelector('.modal')?.textContent ?? 'timed out' }), 10000))])`);
    assert(fetched.ok, 'fetch with the connected token ' + JSON.stringify(fetched));
    assert(gitc(demo, 'rev-parse', '--verify', 'gh/main'), 'fetched from the token-protected host');
    gitc(demo, 'remote', 'remove', 'gh');
    const ghClone = path.join(fixture, 'gh-clone');
    const cloned =
      await run(`return await Promise.race([window.octa.cloneRepo('${ghOrigin}/private.git', ${JSON.stringify(ghClone)}, {}),
      new Promise((r) => setTimeout(() => r({ ok: false, prompt: document.querySelector('.modal')?.textContent ?? 'timed out' }), 10000))])`);
    assert(cloned.ok, 'clone with the connected token ' + JSON.stringify(cloned));
    gitc(fixture, 'config', '--global', '--unset', `credential.${ghOrigin}.helper`);
    // Opening the clone moved the watcher and the recent list to it: back to demo.
    await run(
      `await window.octa.openRepo(${JSON.stringify(demo)}); await window.octa.recentRemove(${JSON.stringify(ghClone)}); return true`,
    );

    // Clone dialog: the connected account's repositories, newest first, with a search.
    await cloneFromHost('github', 2);
    assert(
      (await run(`return $all('[data-test=clone-repos] .hosted-repo-name').map((e) => e.textContent).join()`)) ===
        'ada/demo,ada/tools',
      'github repositories, newest first',
    );
    await run(`$type('[data-test=clone-search]', 'tool')`);
    await waitFor(`$all('[data-test=clone-repos] .hosted-repo').length === 1`, 'repositories searched');
    await run(`$click('[data-test=clone-repos] .hosted-repo', 'ada/tools')`);
    await waitFor(
      `${cloneField('Repository URL')} === 'https://github.com/ada/tools.git' && ${cloneField('Folder name')} === 'tools'`,
      'the picked repository fills in the URL and folder',
    );
    await run(`$click('.hosted-repos .seg button', 'SSH')`);
    await waitFor(`${cloneField('Repository URL')} === 'git@github.com:ada/tools.git'`, 'its SSH address');
    await shot('39c-clone-from-github');
    await run(`$click('.modal button', 'Cancel')`);
    // Preferences > SSH: the generated public key added to the account.
    await keyAdded('github', 'GitHub');
    const ghKey = w('/user/keys')?.body;
    assert(
      ghKey?.key.startsWith('ssh-ed25519 ') && ghKey.title.startsWith('Git Octa ('),
      'github key request: ' + JSON.stringify(ghKey),
    );

    await openIntegration('github');
    await waitFor(`document.querySelector('[data-test=github-disconnect]')`, 'connected account shown');
    await run(`$click('[data-test=github-disconnect]')`);
    await waitFor(
      `$t('[data-test=github-status]', 'From the GITHUB_TOKEN / GH_TOKEN environment variable') && document.querySelector('[data-test=github-connect]')`,
      'disconnected, back to the environment token',
    );
    await run(`$click('.pref-exit')`);
    ghServer.close();
  }
});
