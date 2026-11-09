// What the hosting sections and panels do beyond the provider specs: the pull
// request and issue menus (browser, copy link, checkout from the repository
// and from a fork), the panels' own links, editing and moving saved filters,
// cancelling GitHub's device sign-in, a GitLab issue (comment, close, reopen),
// a Bitbucket Cloud pull request (comment, decline) and a Bitbucket Data
// Center one (a refused token replaced, comment, decline, reopen). All from
// mock servers.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { test } from '@playwright/test';
import { useApp, gitc, port } from './harness.mjs';

const h = useApp();
const { run, until, waitFor, never, key, openIntegration } = h;
let demo, main, fixture, expSha, loginSha, baseSha;

const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const section = (title) =>
  `$all('.side-section').find((s) => s.querySelector('.side-title')?.textContent === '${title}')`;
const openSection = (title) =>
  run(`const s = ${section(title)}; if (!s.classList.contains('open')) s.querySelector('.side-head').click()`);
const groups = (title) =>
  run(
    `return [...${section(title)}.querySelectorAll('.side-item.group')].filter((g) => !g.classList.contains('nested-group')).map((g) => g.querySelector('.item-name').textContent + ' ' + g.querySelector('.track').textContent)`,
  );
const prPanel = `document.querySelector('[data-test=pr-panel]')`;
const issuePanel = `document.querySelector('[data-test=issue-panel]')`;
const panelButton = (panel, title) =>
  run(`$all('[data-test=${panel}] .gh-head button').find((b) => b.title === ${JSON.stringify(title)}).click()`);
const menuItems = () => run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
// What the app put on the clipboard (stubbed: other test runs share the real one).
const copied = () => h.app.evaluate(() => globalThis.copiedTexts);
const opened = (url) => until(async () => (await h.opened()).includes(url), `opened ${url}`);
const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
};
const readBody = async (req) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : null;
};
const listen = (server, n) => new Promise((r) => server.listen(port(n), '127.0.0.1', r));
const settings = () => JSON.parse(fs.readFileSync(path.join(h.userData, 'settings.json'), 'utf8')).repos[demo];

test.beforeAll(async () => {
  ({ demo, main, fixture } = h);
  expSha = gitc(demo, 'rev-parse', 'experiment');
  loginSha = gitc(demo, 'rev-parse', 'feature/login');
  baseSha = gitc(demo, 'rev-parse', 'feature/login~2');
  await h.app.evaluate(({ clipboard }) => {
    globalThis.copiedTexts = [];
    clipboard.writeText = (t) => void globalThis.copiedTexts.push(t);
  });
  // Pull request filters of the repository's own, to edit and move.
  const filters = [
    { id: 'all', name: 'All Pull Requests', query: '' },
    { id: 'mine', name: 'Mine', query: 'author:@me' },
    { id: 'bob', name: 'From Bob', query: 'author:bob' },
  ];
  await run(
    `await window.octa.setRepoSettings(${JSON.stringify(demo)}, { pullRequests: { filters: ${JSON.stringify(filters)} } })`,
  );
});

// --- GitHub --------------------------------------------------------------------
const gh = { writes: [], polls: 0, server: null };
async function startGitHub() {
  // A fork with a branch of its own, as a local bare repository.
  gitc(fixture, 'clone', '-q', '--bare', 'demo', 'fork.git');
  gitc(path.join(fixture, 'fork.git'), 'branch', 'fork-topic', 'experiment');
  const pr = (number, title, author, ref, repo, cloneUrl) => ({
    number,
    title,
    html_url: `https://github.com/ada/demo/pull/${number}`,
    user: { login: author },
    assignees: [],
    requested_reviewers: [],
    labels: [],
    draft: false,
    head: { ref, sha: expSha, repo: { full_name: repo, owner: { login: repo.split('/')[0] }, clone_url: cloneUrl } },
    base: { ref: main, sha: baseSha, repo: { full_name: 'ada/demo' } },
    created_at: '2026-01-01T00:00:00Z',
  });
  const pulls = [
    pr(1, 'Try the experiment', 'ada', 'pr-topic', 'ada/demo', 'https://github.com/ada/demo.git'),
    pr(3, 'Fork topic', 'bob', 'fork-topic', 'bob/demo', path.join(fixture, 'fork.git')),
  ];
  const issue = {
    number: 4,
    title: 'Login fails',
    html_url: 'https://github.com/ada/demo/issues/4',
    user: { login: 'bob' },
    assignees: [],
    labels: [],
    state: 'open',
    body: 'It fails',
    created_at: '2026-01-01T00:00:00Z',
  };
  gh.server = http.createServer(async (req, res) => {
    const body = await readBody(req);
    if (req.method !== 'GET') {
      gh.writes.push({ method: req.method, url: req.url, body });
      if (req.url === '/login/device/code')
        return json(res, 200, {
          device_code: 'octa-device',
          user_code: 'WDJB-MJHT',
          verification_uri: `http://127.0.0.1:${port(9473)}/login/device`,
          expires_in: 900,
          interval: 0.2,
        });
      // Never authorized: the sign-in waits until it's cancelled.
      if (req.url === '/login/oauth/access_token') {
        gh.polls++;
        return json(res, 200, { error: 'authorization_pending' });
      }
      return json(res, 200, {});
    }
    const url = req.url.split('?')[0];
    if (url === '/user') return json(res, 200, { login: 'ada', name: 'Ada Lovelace' });
    if (url === '/repos/ada/demo/pulls') return json(res, 200, pulls);
    if (url === '/repos/ada/demo/issues') return json(res, 200, [issue]);
    if (url === '/repos/ada/demo/pulls/1') return json(res, 200, { ...pulls[0], state: 'open', body: 'Tries it' });
    if (url === '/repos/ada/demo/issues/4') return json(res, 200, issue);
    if (/\/(reviews|comments|files|labels|assignees)$/.test(url)) return json(res, 200, []);
    if (url.endsWith('/check-runs')) return json(res, 200, { check_runs: [] });
    if (url.endsWith('/status')) return json(res, 200, { statuses: [] });
    if (url === '/repos/ada/demo')
      return json(res, 200, { default_branch: main, permissions: { push: true }, allow_merge_commit: true });
    json(res, 404, { message: 'Not Found' });
  });
  await listen(gh.server, 9473);
}

test('GitHub: the pull request menu opens it in the browser, copies its link, finds its head in the graph and checks it out, from the repository and from a fork', async () => {
  await startGitHub();
  gitc(demo, 'remote', 'add', 'origin', 'https://github.com/ada/demo.git');
  gitc(demo, 'update-ref', 'refs/remotes/origin/pr-topic', expSha);
  await waitFor(
    `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '2'`,
    'pull requests',
  );
  await openSection('Pull Requests');
  await openSection('GitHub Issues');
  await waitFor(`$t('.side-item', '#1 Try the experiment') && $t('.side-item', '#4 Login fails')`, 'rows');

  await run(`$ctx($t('.side-item', '#1 Try the experiment'))`);
  await h.clickMenu('View pull request #1 on GitHub');
  await opened('https://github.com/ada/demo/pull/1');
  await run(`$ctx($t('.side-item', '#1 Try the experiment'))`);
  await h.clickMenu('Copy link for pull request #1');
  await waitFor(`$t('.toast, .sb-note', 'Copied to clipboard')`, 'copied toast');
  assert((await copied()).at(-1) === 'https://github.com/ada/demo/pull/1', 'link copied: ' + (await copied()));
  await run(`$ctx($t('.side-item', '#1 Try the experiment'))`);
  await h.clickMenu('Go to pr-topic in graph');
  await waitFor(
    `document.querySelector('.graph-row.selected .msg-text')?.textContent === 'Experiment'`,
    'head selected',
  );

  // Checkout: the branch from the remote it is on (origin), with no remote to add.
  await run(`$ctx($t('.side-item', '#1 Try the experiment'))`);
  await h.clickMenu('Checkout pr-topic');
  await waitFor(`$t('.toast, .sb-note', 'Created pr-topic tracking origin/pr-topic')`, 'pull request checked out');
  assert(gitc(demo, 'branch', '--show-current') === 'pr-topic', 'on pr-topic');
  assert(gitc(demo, 'remote') === 'origin', 'no remote added for the repository itself: ' + gitc(demo, 'remote'));
  assert(
    gitc(demo, 'rev-parse', '--abbrev-ref', 'pr-topic@{upstream}') === 'origin/pr-topic',
    'pr-topic tracks origin',
  );

  // From a fork: its repository is added as a remote named after its owner, fetched, then checked out.
  await run(`$ctx($t('.side-item', '#3 Fork topic'))`);
  await h.clickMenu('Add remote and checkout fork-topic');
  await waitFor(`$t('.toast, .sb-note', 'Created fork-topic tracking bob/fork-topic')`, 'fork checked out', 20000);
  assert(gitc(demo, 'branch', '--show-current') === 'fork-topic', 'on fork-topic');
  assert(gitc(demo, 'remote', 'get-url', 'bob') === path.join(fixture, 'fork.git'), 'fork added as remote bob');

  gitc(demo, 'switch', '-q', main);
  gitc(demo, 'branch', '-q', '-D', 'pr-topic', 'fork-topic');
  gitc(demo, 'remote', 'remove', 'bob');
  await h.refreshNow();
});

test('GitHub: the issue menu and the panels open the browser and copy links', async () => {
  await key('Escape');
  await run(`$ctx($t('.side-item', '#4 Login fails'))`);
  assert(
    JSON.stringify(await menuItems()) ===
      JSON.stringify(['View issue #4 in browser', 'Copy issue link', 'Start a Branch for This Issue']),
    'issue menu: ' + (await menuItems()),
  );
  await h.clickMenu('View issue #4 in browser');
  await opened('https://github.com/ada/demo/issues/4');
  await run(`$ctx($t('.side-item', '#4 Login fails'))`);
  await h.clickMenu('Copy issue link');
  await until(async () => (await copied()).at(-1) === 'https://github.com/ada/demo/issues/4', 'issue link copied');

  // The issue panel's own buttons.
  await run(`$t('.side-item', '#4 Login fails').click()`);
  await waitFor(`$t('[data-test=issue-panel]', 'Created by bob')`, 'issue view');
  await h.app.evaluate(() => (globalThis.openedLinks.length = 0));
  await panelButton('issue-panel', 'Open in browser');
  await opened('https://github.com/ada/demo/issues/4');
  await h.app.evaluate(() => (globalThis.copiedTexts.length = 0));
  await panelButton('issue-panel', 'Copy link');
  await until(async () => (await copied())[0] === 'https://github.com/ada/demo/issues/4', 'issue panel link copied');
  await panelButton('issue-panel', 'Close');
  await waitFor(`!${issuePanel}`, 'issue panel closed');

  // The pull request panel's.
  await run(`$t('.side-item', '#1 Try the experiment').click()`);
  await waitFor(`${prPanel}?.textContent.includes('ada wants to merge pr-topic into ${main}')`, 'pull request view');
  await h.app.evaluate(() => (globalThis.openedLinks.length = 0));
  await panelButton('pr-panel', 'Open in browser');
  await opened('https://github.com/ada/demo/pull/1');
  await h.app.evaluate(() => (globalThis.copiedTexts.length = 0));
  await panelButton('pr-panel', 'Copy link');
  await until(
    async () => (await copied())[0] === 'https://github.com/ada/demo/pull/1',
    'pull request panel link copied',
  );
  await panelButton('pr-panel', 'Close');
  await waitFor(`!${prPanel}`, 'pull request panel closed');
});

test('GitHub: a comment or state change the host refuses says so; an issue lists its branches and makes one', async () => {
  const toast = (text) => waitFor(`$t('.toast, .sb-note', ${JSON.stringify(text)})`, text);
  const comment = async (panel, text) => {
    await run(`$type('[data-test=${panel}] .gh-add-comment textarea', ${JSON.stringify(text)})`);
    await run(`document.querySelector('[data-test=${panel}] .gh-add-comment button').click()`);
  };
  // A branch named after the issue, as Start a Branch for This Issue names it.
  gitc(demo, 'branch', '4-login-fails', 'experiment');
  await h.refreshNow();
  await run(`$t('.side-item', '#4 Login fails').click()`);
  await waitFor(`$t('[data-test=issue-panel]', 'Created by bob')`, 'issue view');
  await h.failMain('./hosting/github', 'actions.comment', 'Comment refused');
  await comment('issue-panel', 'Me too');
  await toast('Comment refused');
  await h.failMain('./hosting/github', 'actions.setState', 'Closing refused');
  await run(`$click('[data-test=issue-panel] button', 'Close issue')`);
  await toast('Closing refused');
  // Its branches: a click shows the commit, a double-click checks it out.
  const linked = `$t('[data-test=issue-panel] .gh-check.link', '4-login-fails')`;
  await waitFor(linked, 'the issue lists its branch');
  await run(`${linked}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await until(() => gitc(demo, 'branch', '--show-current') === '4-login-fails', 'checked out');
  gitc(demo, 'switch', '-q', main);
  await h.refreshNow();
  const openIssue = async () => {
    if (!(await run(`return !!document.querySelector('[data-test=issue-panel]')`)))
      await run(`$t('.side-item', '#4 Login fails').click()`);
    await waitFor(linked, 'the issue lists its branch');
  };
  await openIssue();
  await run(`${linked}.click()`);
  await waitFor(`!document.querySelector('[data-test=issue-panel]')`, 'its commit shown instead');
  await openIssue();
  await run(`$type($t('[data-test=issue-panel] .gh-block', 'Branch name').querySelector('input'), '4-another-try')`);
  await run(`$click('[data-test=issue-panel] button', 'Create branch')`);
  await until(() => gitc(demo, 'branch', '--list', '4-another-try') !== '', 'branch created');

  await run(`$t('.side-item', '#1 Try the experiment').click()`);
  await waitFor(`${prPanel}?.textContent.includes('ada wants to merge')`, 'pull request view');
  await h.failMain('./hosting/github', 'actions.comment', 'PR comment refused');
  await comment('pr-panel', 'Looks good');
  await toast('PR comment refused');
  await h.failMain('./hosting/github', 'actions.setState', 'PR closing refused');
  await run(`$click('[data-test=pr-panel] button', 'Close pull request')`);
  await toast('PR closing refused');
  await panelButton('pr-panel', 'Close');
});

test("GitHub: a merge or review the host refuses, the head branch chip and Checkout, and a pull request that can't be created", async () => {
  const toast = (text) => waitFor(`$t('.toast, .sb-note', ${JSON.stringify(text)})`, text);
  await run(`$all('.toast').forEach((t) => t.click())`);
  if (!(await run(`return !!${prPanel}`))) await run(`$t('.side-item', '#1 Try the experiment').click()`);
  await waitFor(`${prPanel}?.textContent.includes('Merge Pull Request')`, 'merge form');
  await run(`$type('[data-test=pr-panel] input[placeholder="Merge commit summary"]', 'Merge it')`);
  await run(`$type('[data-test=pr-panel] textarea[placeholder="Extra details (optional)"]', 'Details')`);
  await h.failMain('./hosting/github', 'actions.merge', 'Merging is blocked');
  await run(
    `$all('[data-test=pr-panel] .gh-block button.green').find((b) => /Merge|Squash|Rebase/.test(b.textContent)).click()`,
  );
  await toast('Merging is blocked');
  await run(`$type($t('[data-test=pr-panel] .gh-block', 'Submit a Review').querySelector('textarea'), 'Needs work')`);
  await h.failMain('./hosting/github', 'actions.review', 'Reviews are closed');
  await run(`$click('[data-test=pr-panel] button', 'Submit Review')`);
  await toast('Reviews are closed');
  // The head branch: a click shows its commit (when in the graph), a double-click checks it out.
  await run(`document.querySelector('[data-test=pr-panel] .ref-chip').click()`);
  await run(`$t('.side-item', '#1 Try the experiment').click()`);
  await waitFor(`${prPanel}`, 'pull request again');
  await run(
    `document.querySelector('[data-test=pr-panel] .ref-chip').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`,
  );
  await until(() => gitc(demo, 'branch', '--show-current') === 'pr-topic', 'checked out from the chip');
  gitc(demo, 'switch', '-q', main);
  await h.refreshNow();
  if (!(await run(`return !!${prPanel}`))) await run(`$t('.side-item', '#1 Try the experiment').click()`);
  await waitFor(`$t('[data-test=pr-panel] button', 'Checkout pr-topic')`, 'Checkout button');
  await run(`$click('[data-test=pr-panel] button', 'Checkout pr-topic')`);
  await until(() => gitc(demo, 'branch', '--show-current') === 'pr-topic', 'checked out from the button');
  gitc(demo, 'switch', '-q', main);
  await h.refreshNow();
  await panelButton('pr-panel', 'Close');

  // A new pull request: its fields, Escape, and a create the host refuses.
  await openSection('Pull Requests');
  await run(`${section('Pull Requests')}.querySelector('.side-head button[title="Create Pull Request"]').click()`);
  await waitFor(`document.querySelector('[data-test=pr-title]')`, 'new pull request panel');
  await h.key('Escape');
  await waitFor(`!document.querySelector('[data-test=pr-title]')`, 'Escape closes it');
  await run(`${section('Pull Requests')}.querySelector('.side-head button[title="Create Pull Request"]').click()`);
  await waitFor(`document.querySelector('[data-test=pr-title]')`, 'new pull request panel again');
  await run(`$select('[data-test=pr-from-branch]', 'pr-topic')`);
  await run(`$type('[data-test=pr-title]', 'Try it')`);
  await run(`$type($all('textarea').at(-1), 'Body')`);
  await h.failMain('./hosting/github', 'actions.createPullRequest', 'Pull requests are disabled');
  const create = `$all('button.green').find((b) => b.textContent.includes('Create Pull Request'))`;
  await waitFor(`!${create}.disabled`, 'ready to create');
  await run(`${create}.click()`);
  await toast('Pull requests are disabled');
  await run(`$all('button').find((b) => b.textContent.trim() === 'Cancel').click()`);
});

test('Saved filters: Edit renames and changes the query, a taken name is refused, Move up and Move down reorder them', async () => {
  const filterRow = (name) =>
    `$all('.side-item.group').find((g) => g.querySelector('.item-name')?.textContent === ${JSON.stringify(name)})`;
  const filterMenu = async (name) => {
    await run(`$ctx(${filterRow(name)})`);
    await waitFor(`$t('.context-menu .menu-item', 'Edit this filter')`, `menu of ${name}`);
  };
  const disabled = (label) =>
    run(`return $all('.context-menu .menu-item').find((b) => b.textContent === ${JSON.stringify(label)})?.disabled`);
  assert(
    JSON.stringify(await groups('Pull Requests')) === JSON.stringify(['All Pull Requests 2', 'Mine 1', 'From Bob 1']),
    'filters: ' + (await groups('Pull Requests')),
  );
  // The first can't move up, the last can't move down.
  await filterMenu('All Pull Requests');
  assert((await disabled('Move up')) && !(await disabled('Move down')), 'first filter: only Move down');
  await key('Escape');
  await filterMenu('From Bob');
  assert(!(await disabled('Move up')) && (await disabled('Move down')), 'last filter: only Move up');
  await key('Escape');

  // Edit: the form starts with the filter's name and query.
  await filterMenu('Mine');
  await h.clickMenu('Edit this filter');
  await waitFor(`$t('.modal h3', 'Edit Pull Request Filter')`, 'edit dialog');
  assert(
    JSON.stringify(await run(`return $all('.modal .field input').map((i) => i.value)`)) ===
      JSON.stringify(['Mine', 'author:@me']),
    'edit form filled in',
  );
  // A name another filter has is refused.
  await h.prompt(['From Bob', null]);
  await waitFor(`$t('.toast', 'A filter with this name already exists')`, 'taken name refused');
  assert(settings().pullRequests.filters[1].name === 'Mine', 'nothing saved');
  await filterMenu('Mine');
  await h.clickMenu('Edit this filter');
  await h.prompt(['Mine on main', 'author:@me base:main']);
  await waitFor(`${filterRow('Mine on main')}`, 'renamed filter');
  await until(() => settings().pullRequests.filters[1].name === 'Mine on main', 'edited filter saved');
  const edited = settings().pullRequests.filters[1];
  assert(edited.id === 'mine' && edited.query === 'author:@me base:main', 'edited filter: ' + JSON.stringify(edited));

  // Move up, then Move down.
  await filterMenu('Mine on main');
  await h.clickMenu('Move up');
  await waitFor(
    `${section('Pull Requests')}.querySelector('.side-item.group .item-name').textContent === 'Mine on main'`,
    'moved up',
  );
  await until(
    () =>
      settings()
        .pullRequests.filters.map((f) => f.id)
        .join() === 'mine,all,bob',
    'order saved after Move up',
  );
  await filterMenu('All Pull Requests');
  await h.clickMenu('Move down');
  await until(
    () =>
      settings()
        .pullRequests.filters.map((f) => f.id)
        .join() === 'mine,bob,all',
    'order saved after Move down',
  );
  assert(
    JSON.stringify(await groups('Pull Requests')) ===
      JSON.stringify(['Mine on main 1', 'From Bob 1', 'All Pull Requests 2']),
    'filters after moving: ' + (await groups('Pull Requests')),
  );
});

test('GitHub: Connect shows a device code, Copy code and open GitHub, then Cancel stops waiting and keeps the current login', async () => {
  await openIntegration('github');
  await waitFor(
    `$t('[data-test=github-status]', 'From the GITHUB_TOKEN / GH_TOKEN environment variable')`,
    'env login',
  );
  await run(`$click('[data-test=github-connect]')`);
  await waitFor(`$t('[data-test=github-code]', 'WDJB-MJHT')`, 'device code shown');
  await run(`$click('[data-test=github-device] button', 'Copy code and open GitHub')`);
  await opened(`http://127.0.0.1:${port(9473)}/login/device`);
  await until(async () => (await copied()).at(-1) === 'WDJB-MJHT', 'code copied');
  await until(() => gh.polls >= 1, 'waiting for GitHub');
  await run(`$click('[data-test=github-device] button', 'Cancel')`);
  await waitFor(
    `!document.querySelector('[data-test=github-device]') && !document.querySelector('[data-test=github-connect]').disabled`,
    'sign-in cancelled',
  );
  // No more polling, no sign-in, and the environment's token still in use.
  const polls = gh.polls;
  await never(() => gh.polls > polls + 1, 'polling after Cancel', 1500);
  assert(
    (await run(`return !$t('.toast, .sb-note', 'Connected to GitHub')`)) &&
      (await run(`return !!$t('[data-test=github-status]', 'From the GITHUB_TOKEN / GH_TOKEN environment variable')`)),
    'still the environment login',
  );
  await run(`$click('.pref-exit')`);
  gitc(demo, 'remote', 'remove', 'origin');
  await waitFor(`!${section('Pull Requests')}`, 'sections gone');
  gh.server.close();
});

// --- GitLab Self-Managed ---------------------------------------------------------
test('GitLab: an issue opens with its comments; comment on it, close it and reopen it', async () => {
  const P = '/gitlab/api/v4/projects/team%2Fdemo';
  const person = (username, id) => ({ id, username, name: username === 'ada' ? 'Ada Lovelace' : 'Bob' });
  const writes = [];
  const notes = [
    { id: 1, body: 'Same here', author: person('ada', 1), created_at: '2026-01-02T00:00:00Z', system: false },
    {
      id: 2,
      body: 'changed the description',
      author: person('bob', 2),
      created_at: '2026-01-02T01:00:00Z',
      system: true,
    },
  ];
  let open = true;
  const issue = () => ({
    iid: 9,
    title: 'Login is slow',
    description: 'Takes ages',
    state: open ? 'opened' : 'closed',
    web_url: `http://127.0.0.1:${port(9476)}/gitlab/team/demo/-/issues/9`,
    author: person('bob', 2),
    assignees: [person('ada', 1)],
    labels: ['perf'],
    user_notes_count: notes.length,
    created_at: '2026-01-01T00:00:00Z',
  });
  const server = http.createServer(async (req, res) => {
    const body = await readBody(req);
    if (req.headers.authorization !== 'Bearer gl-test-token') return json(res, 401, { message: '401 Unauthorized' });
    const url = req.url.split('?')[0];
    if (req.method !== 'GET') writes.push({ method: req.method, url, body });
    if (url === '/gitlab/api/v4/user') return json(res, 200, person('ada', 1));
    if (url === `${P}/merge_requests`) return json(res, 200, []);
    if (url === `${P}/issues`) return json(res, 200, open ? [issue()] : []);
    if (url === `${P}/issues/9` && req.method === 'PUT') {
      open = body.state_event === 'reopen';
      return json(res, 200, issue());
    }
    if (url === `${P}/issues/9`) return json(res, 200, issue());
    if (url === `${P}/issues/9/notes` && req.method === 'POST') {
      const n = {
        id: 10 + notes.length,
        body: body.body,
        author: person('ada', 1),
        created_at: '2026-01-03T00:00:00Z',
      };
      notes.push(n);
      return json(res, 201, n);
    }
    if (url === `${P}/issues/9/notes`) return json(res, 200, notes);
    json(res, 404, { message: '404 Not Found' });
  });
  await listen(server, 9476);

  await openIntegration('gitlab-sm');
  await run(
    `$type('[data-test=gitlab-sm-url]', 'http://127.0.0.1:${port(9476)}/gitlab/'); $type('[data-test=gitlab-sm-token]', 'gl-test-token')`,
  );
  await run(
    `document.querySelector('[data-test=gitlab-sm-token]').closest('.input-row').querySelector('button').click()`,
  );
  await waitFor(`$t('[data-test=gitlab-sm-status]', '@ada (Ada Lovelace)')`, 'gitlab connected');
  await run(`$click('.pref-exit')`);

  gitc(demo, 'remote', 'add', 'origin', `http://127.0.0.1:${port(9476)}/gitlab/team/demo.git`);
  await waitFor(
    `${section('GitLab Issues')}?.querySelector('.side-head .count')?.textContent === '1'`,
    'gitlab issues',
  );
  await openSection('GitLab Issues');
  await run(`$ctx($t('.side-item', '#9 Login is slow'))`);
  await h.clickMenu('View issue #9 in browser');
  await opened(`http://127.0.0.1:${port(9476)}/gitlab/team/demo/-/issues/9`);

  await run(`$t('.side-item', '#9 Login is slow').click()`);
  await waitFor(
    `$t('[data-test=issue-panel]', 'Created by bob') && $t('[data-test=issue-panel] .md', 'Takes ages') && $t('[data-test=issue-panel] .gh-comment', 'Same here')`,
    'gitlab issue view',
  );
  const view = await run(`return {
    assignee: !!$t('[data-test=issue-panel] .gh-block', 'ada'),
    label: !!$t('[data-test=issue-panel] .gh-label, [data-test=issue-panel] .gh-block', 'perf'),
    noSystemNotes: !$t('[data-test=issue-panel] .gh-comment', 'changed the description'),
  }`);
  assert(Object.values(view).every(Boolean), 'gitlab issue view: ' + JSON.stringify(view));

  await run(`$type(${issuePanel}.querySelector('.gh-add-comment textarea'), 'On it')`);
  await run(`$click('[data-test=issue-panel] .gh-add-comment button', 'Add Comment')`);
  await waitFor(`$t('[data-test=issue-panel] .gh-comment', 'On it')`, 'gitlab issue comment shown');
  assert(
    JSON.stringify(writes.find((w) => w.url === `${P}/issues/9/notes`)?.body) === JSON.stringify({ body: 'On it' }),
    'gitlab note posted: ' + JSON.stringify(writes),
  );

  await run(`$click('[data-test=issue-panel] button', 'Close issue')`);
  await waitFor(`$t('[data-test=issue-panel] button', 'Reopen issue')`, 'gitlab issue closed');
  await waitFor(`!$t('.side-item', '#9 Login is slow')`, 'closed issue leaves the list');
  await run(`$click('[data-test=issue-panel] button', 'Reopen issue')`);
  await waitFor(
    `$t('[data-test=issue-panel] button', 'Close issue') && $t('.side-item', '#9 Login is slow')`,
    'gitlab issue reopened',
  );
  const states = writes.filter((w) => w.method === 'PUT' && w.url === `${P}/issues/9`).map((w) => w.body);
  assert(
    JSON.stringify(states) === JSON.stringify([{ state_event: 'close' }, { state_event: 'reopen' }]),
    'gitlab issue states: ' + JSON.stringify(states),
  );
  await panelButton('issue-panel', 'Close');

  await openIntegration('gitlab-sm');
  await run(`$click('[data-test=gitlab-sm-disconnect]')`);
  await waitFor(`$t('[data-test=gitlab-sm-status]', 'Not set up')`, 'gitlab forgotten');
  await run(`$click('.pref-exit')`);
  gitc(demo, 'remote', 'remove', 'origin');
  await waitFor(`!${section('Pull Requests')}`, 'sections gone');
  server.close();
});

// --- Bitbucket Cloud ----------------------------------------------------------------
test('Bitbucket Cloud: comment on a pull request and decline it, which it can’t reopen; there are no issues to open', async () => {
  const auth = 'Basic ' + Buffer.from('ada@example.com:bb-test-token').toString('base64');
  const person = (name) => ({
    nickname: name,
    display_name: name === 'ada' ? 'Ada Lovelace' : 'Bob',
    uuid: `{${name}}`,
  });
  const writes = [];
  const comments = [];
  let declined = false;
  const pr = () => ({
    id: 2,
    title: 'Fix crash',
    state: declined ? 'DECLINED' : 'OPEN',
    author: person('bob'),
    links: { html: { href: 'https://bitbucket.org/ada/demo/pull-requests/2' } },
    source: { branch: { name: 'crash' }, commit: { hash: 'b'.repeat(12) }, repository: { full_name: 'ada/demo' } },
    destination: {
      branch: { name: main, merge_strategies: ['merge_commit'] },
      commit: { hash: baseSha.slice(0, 12) },
      repository: { full_name: 'ada/demo' },
    },
    reviewers: [],
    participants: [],
    created_on: '2026-01-01T00:00:00Z',
  });
  const reads = [];
  const server = http.createServer(async (req, res) => {
    const body = await readBody(req);
    if (req.headers.authorization !== auth) return json(res, 401, { error: { message: 'Unauthorized' } });
    const url = req.url.split('?')[0];
    if (req.method === 'GET') reads.push(url);
    else writes.push({ method: req.method, url, body });
    const P = '/2.0/repositories/ada/demo/pullrequests/2';
    if (url === `${P}/comments` && req.method === 'POST') {
      const c = {
        id: 50,
        user: person('ada'),
        content: { raw: body.content.raw, html: `<p>${body.content.raw}</p>` },
        created_on: '2026-01-03T00:00:00Z',
      };
      comments.push(c);
      return json(res, 201, c);
    }
    if (url === `${P}/decline`) {
      declined = true;
      return json(res, 200, pr());
    }
    if (url === '/2.0/user') return json(res, 200, person('ada'));
    if (url === '/2.0/user/workspaces')
      return json(res, 200, { values: [{ workspace: { slug: 'ada', name: 'Ada' } }] });
    if (url === '/2.0/repositories/ada/demo/pullrequests') return json(res, 200, { values: declined ? [] : [pr()] });
    if (url === P) return json(res, 200, pr());
    if (url === `${P}/comments`) return json(res, 200, { values: comments });
    if (/^\/2\.0\/repositories\/ada\/demo\/pullrequests\/2\/\w+$/.test(url)) return json(res, 200, { values: [] });
    if (url === '/2.0/repositories/ada/demo') return json(res, 200, { mainbranch: { name: main } });
    if (url === '/2.0/user/workspaces/ada/permissions/repositories')
      return json(res, 200, { values: [{ permission: 'write' }] });
    if (url === '/2.0/workspaces/ada/members')
      return json(res, 200, { values: [{ user: person('ada') }, { user: person('bob') }] });
    json(res, 404, { error: { message: 'Not Found' } });
  });
  await listen(server, 9474);

  await openIntegration('bitbucket');
  await run(
    `$type('[data-test=bitbucket-email]', 'ada@example.com'); $type('[data-test=bitbucket-token]', 'bb-test-token')`,
  );
  await run(
    `document.querySelector('[data-test=bitbucket-token]').closest('.input-row').querySelector('button').click()`,
  );
  await waitFor(`$t('[data-test=bitbucket-status]', 'ada (Ada Lovelace)')`, 'bitbucket connected');
  await run(`$click('.pref-exit')`);

  gitc(demo, 'remote', 'add', 'origin', 'https://bitbucket.org/ada/demo.git');
  await waitFor(
    `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '1'`,
    'bitbucket pull requests',
  );
  assert(
    (await run(`return !$all('.side-title').some((t) => /Issues$/.test(t.textContent))`)) &&
      !reads.some((u) => u.includes('/issues')),
    'no issues on Bitbucket Cloud, and none asked for',
  );
  await openSection('Pull Requests');
  await run(`$t('.side-item', '#2 Fix crash').click()`);
  await waitFor(
    `${prPanel}?.textContent.includes('bob wants to merge crash into ${main}')`,
    'bitbucket pull request view',
  );
  await run(`$type(${prPanel}.querySelector('.gh-add-comment textarea'), 'Needs a test')`);
  await run(`$click('[data-test=pr-panel] .gh-add-comment button', 'Add Comment')`);
  await waitFor(`$t('[data-test=pr-panel] .gh-comment', 'Needs a test')`, 'bitbucket comment shown');
  assert(
    JSON.stringify(writes.find((w) => w.url === '/2.0/repositories/ada/demo/pullrequests/2/comments')?.body) ===
      JSON.stringify({ content: { raw: 'Needs a test' } }),
    'bitbucket comment posted',
  );
  await run(`$click('[data-test=pr-panel] button', 'Decline pull request')`);
  await waitFor(`$t('[data-test=pr-panel] .gh-title', 'Closed')`, 'bitbucket pull request declined');
  await waitFor(`!$t('.side-item', '#2 Fix crash')`, 'declined pull request leaves the list');
  assert(
    writes.some((w) => w.method === 'POST' && w.url === '/2.0/repositories/ada/demo/pullrequests/2/decline'),
    'decline posted',
  );
  assert(
    !(await run(`return !!$t('[data-test=pr-panel] button', 'Reopen pull request')`)),
    'no Reopen on Bitbucket Cloud',
  );
  await panelButton('pr-panel', 'Close');

  await openIntegration('bitbucket');
  await run(`$click('[data-test=bitbucket-disconnect]')`);
  await waitFor(`$t('[data-test=bitbucket-status]', 'Not connected')`, 'bitbucket disconnected');
  await run(`$click('.pref-exit')`);
  gitc(demo, 'remote', 'remove', 'origin');
  await waitFor(`!${section('Pull Requests')}`, 'sections gone');
  server.close();
});

// --- Bitbucket Data Center ---------------------------------------------------------
test('Bitbucket Data Center: a refused token replaced in Preferences, then comment on a pull request, decline and reopen it', async () => {
  let token = 'dc-test-token';
  const writes = [];
  const comments = [];
  let state = 'OPEN';
  let version = 3;
  const repo = { slug: 'demo', project: { key: 'ADA' } };
  const pr = () => ({
    id: 5,
    version,
    title: 'Add login page',
    state,
    author: { user: { name: 'bob', displayName: 'Bob' } },
    reviewers: [],
    fromRef: { id: 'refs/heads/feature/login', displayId: 'feature/login', latestCommit: loginSha, repository: repo },
    toRef: { id: `refs/heads/${main}`, displayId: main, latestCommit: baseSha, repository: repo },
    links: { self: [{ href: `http://127.0.0.1:${port(9475)}/projects/ADA/repos/demo/pull-requests/5` }] },
    createdDate: Date.parse('2026-01-01T00:00:00Z'),
  });
  const page = (values) => ({ values, isLastPage: true });
  const R = '/rest/api/1.0/projects/ADA/repos/demo';
  const seen = [];
  const server = http.createServer(async (req, res) => {
    const body = await readBody(req);
    seen.push(req.headers.authorization);
    if (req.headers.authorization !== `Bearer ${token}`)
      return json(res, 401, { errors: [{ message: 'Unauthorized' }] });
    const url = req.url.split('?')[0];
    if (req.method !== 'GET') writes.push({ method: req.method, url: req.url, body });
    if (url === `${R}/pull-requests/5/comments`) {
      const c = {
        id: 20 + comments.length,
        text: body.text,
        author: { name: 'ada' },
        createdDate: Date.parse('2026-01-03T00:00:00Z'),
      };
      comments.push(c);
      return json(res, 201, c);
    }
    if (url === `${R}/pull-requests/5/decline` || url === `${R}/pull-requests/5/reopen`) {
      state = url.endsWith('decline') ? 'DECLINED' : 'OPEN';
      version++;
      return json(res, 200, pr());
    }
    if (url === '/rest/api/1.0/users/ada')
      return json(res, 200, { name: 'ada', slug: 'ada', displayName: 'Ada Lovelace' });
    if (url === '/rest/api/1.0/users') return json(res, 200, page([{ name: 'ada' }, { name: 'bob' }]));
    if (url === `${R}/pull-requests`) return json(res, 200, page(state === 'OPEN' ? [pr()] : []));
    if (url === `${R}/pull-requests/5`) return json(res, 200, pr());
    if (url === `${R}/pull-requests/5/activities`)
      return json(
        res,
        200,
        page(
          comments.map((c) => ({
            id: c.id,
            action: 'COMMENTED',
            commentAction: 'ADDED',
            createdDate: c.createdDate,
            user: { name: 'ada' },
            comment: c,
          })),
        ),
      );
    if (url === `${R}/pull-requests/5/merge`) return json(res, 200, { canMerge: true, vetoes: [] });
    if (url === `${R}/settings/pull-requests`)
      return json(res, 200, { mergeConfig: { strategies: [{ id: 'no-ff', enabled: true }] } });
    if (url === `${R}/default-branch`) return json(res, 200, { displayId: main });
    if (url === R) return json(res, 200, repo);
    if (url.startsWith(`${R}/pull-requests/5/`) || url.startsWith('/rest/build-status/'))
      return json(res, 200, page([]));
    json(res, 404, { errors: [{ message: 'Not Found' }] });
  });
  await listen(server, 9475);
  const connect = async (t) => {
    await run(
      `$type('[data-test=bbdc-url]', 'http://127.0.0.1:${port(9475)}/'); $type('[data-test=bbdc-username]', 'ada'); $type('[data-test=bbdc-token]', ${JSON.stringify(t)})`,
    );
    await run(`document.querySelector('[data-test=bbdc-token]').closest('.input-row').querySelector('button').click()`);
  };

  await openIntegration('bitbucket-dc');
  await connect('dc-test-token');
  await waitFor(`$t('[data-test=bbdc-status]', 'ada (Ada Lovelace)')`, 'data center connected');
  await run(`$click('.pref-exit')`);
  gitc(demo, 'remote', 'add', 'origin', `http://127.0.0.1:${port(9475)}/scm/ada/demo.git`);
  await waitFor(
    `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '1'`,
    'data center pull requests',
  );

  // The token is revoked on the server: Preferences says so, and a new one replaces it.
  token = 'dc-new-token';
  await openIntegration('bitbucket-dc');
  await waitFor(
    `$t('[data-test=bbdc-status]', 'Bitbucket Data Center rejected the token. Update it in Preferences > Integrations.')`,
    'refused token shown',
  );
  assert(
    await run(
      `return document.querySelector('[data-test=bbdc-token]').placeholder === 'Connected. Enter a token to replace it'`,
    ),
    'asks for a replacement token',
  );
  const before = seen.length;
  await connect('dc-new-token');
  await waitFor(
    `$t('[data-test=bbdc-status]', 'ada (Ada Lovelace)') && $t('.toast, .sb-note', 'Bitbucket Data Center saved')`,
    'new token saved',
  );
  await run(`$click('.pref-exit')`);
  await openSection('Pull Requests');
  await run(`$t('.side-item', '#5 Add login page').click()`);
  await waitFor(
    `${prPanel}?.textContent.includes('bob wants to merge feature/login into ${main}')`,
    'data center pull request view',
  );
  assert(
    seen.slice(before).every((a) => a === 'Bearer dc-new-token'),
    'every request after the replacement sends the new token',
  );

  await run(`$type(${prPanel}.querySelector('.gh-add-comment textarea'), 'Rebased')`);
  await run(`$click('[data-test=pr-panel] .gh-add-comment button', 'Add Comment')`);
  await waitFor(`$t('[data-test=pr-panel] .gh-comment', 'Rebased')`, 'data center comment shown');
  assert(
    JSON.stringify(writes.find((w) => w.url === `${R}/pull-requests/5/comments`)?.body) ===
      JSON.stringify({ text: 'Rebased' }),
    'data center comment posted',
  );
  await run(`$click('[data-test=pr-panel] button', 'Decline pull request')`);
  await waitFor(`$t('[data-test=pr-panel] button', 'Reopen pull request')`, 'data center declined');
  await waitFor(`!$t('.side-item', '#5 Add login page')`, 'declined pull request leaves the list');
  await run(`$click('[data-test=pr-panel] button', 'Reopen pull request')`);
  await waitFor(
    `$t('[data-test=pr-panel] button', 'Decline pull request') && $t('.side-item', '#5 Add login page')`,
    'data center reopened',
  );
  const states = writes
    .filter((w) => /\/(decline|reopen)\?/.test(w.url))
    .map((w) => `${w.url.split('/').pop()} ${JSON.stringify(w.body)}`);
  assert(
    JSON.stringify(states) === JSON.stringify(['decline?version=3 {"version":3}', 'reopen?version=4 {"version":4}']),
    'data center state changes carry the version: ' + JSON.stringify(states),
  );
  await panelButton('pr-panel', 'Close');

  await openIntegration('bitbucket-dc');
  await run(`$click('[data-test=bbdc-disconnect]')`);
  await waitFor(`$t('[data-test=bbdc-status]', 'Not set up')`, 'data center forgotten');
  await run(`$click('.pref-exit')`);
  gitc(demo, 'remote', 'remove', 'origin');
  await waitFor(`!${section('Pull Requests')}`, 'sections gone');
  server.close();
});
