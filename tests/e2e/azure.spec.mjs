// Azure DevOps, end to end, from a mock server (GITOCTA_AZURE_API): connecting
// with an organization and a token, the Pull Requests section, a pull request
// (details, comments, the team's members, review, completion, abandon and
// reopen), Create Pull Request, the links the app opens, Disconnect.
import http from 'node:http';
import { test } from '@playwright/test';
import { useApp, gitc, port } from './harness.mjs';

// Read when the app starts (fixture.mjs copies process.env into the app's environment).
const AZURE = `http://127.0.0.1:${port(9478)}/azure`;
process.env.GITOCTA_AZURE_API = AZURE;

const h = useApp();
const { run, until, waitFor, key, openIntegration } = h;
let demo, main;

const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const section = (title) =>
  `$all('.side-section').find((s) => s.querySelector('.side-title')?.textContent === '${title}')`;
const prPanel = `document.querySelector('[data-test=pr-panel]')`;
const closePanel = () => run(`document.querySelector('[data-test=pr-panel] .gh-head button[title=Close]')?.click()`);

// --- The mock Azure DevOps ----------------------------------------------------
const TOKEN = 'az-test-token';
const auth = (token) => 'Basic ' + Buffer.from(`:${token}`).toString('base64');
const REPO = '/azure/ada/Demo/_apis/git/repositories/demo';
const WEB = `${AZURE}/ada/Demo/_git/demo`;
const ada = { id: 'ada-id', uniqueName: 'ada@example.com', displayName: 'Ada Lovelace' };
const bob = { id: 'bob-id', uniqueName: 'bob@example.com', displayName: 'Bob' };
const writes = [];
const reads = [];
const threads = [];
const state = { completing: false, completed: false, polls: 0, abandoned: false };
let loginSha, baseSha, server;

const pullRequest = (id, extra = {}) => ({
  pullRequestId: id,
  title: 'Add login page',
  status: 'active',
  createdBy: bob,
  creationDate: '2026-01-01T00:00:00Z',
  sourceRefName: 'refs/heads/feature/login',
  targetRefName: `refs/heads/${main}`,
  lastMergeSourceCommit: { commitId: loginSha },
  lastMergeTargetCommit: { commitId: baseSha },
  reviewers: [{ ...ada, vote: 0 }],
  labels: [{ name: 'ui', active: true }],
  isDraft: false,
  mergeStatus: 'succeeded',
  ...extra,
});
const first = () =>
  state.completed
    ? pullRequest(1, { status: 'completed', closedBy: ada })
    : pullRequest(1, { description: 'Adds the **login** page' });
const crash = () =>
  pullRequest(2, {
    title: 'Fix crash',
    createdBy: ada,
    sourceRefName: 'refs/heads/crash',
    lastMergeSourceCommit: { commitId: 'c'.repeat(40) },
    reviewers: [],
    labels: [],
    status: state.abandoned ? 'abandoned' : 'active',
  });

async function startServer() {
  server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const json = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    // Azure DevOps answers a token it doesn't accept with its sign-in page.
    if (req.headers.authorization !== auth(TOKEN)) {
      res.writeHead(203, { 'content-type': 'text/html' });
      return res.end('<html>Sign in</html>');
    }
    const [path, query = ''] = req.url.split('?');
    const body = raw ? JSON.parse(raw) : null;
    if (req.method === 'GET') reads.push(req.url);
    else writes.push({ method: req.method, path, query, body });
    if (path === '/azure/ada/_apis/connectionData')
      return json(200, {
        authenticatedUser: {
          id: 'ada-id',
          providerDisplayName: 'Ada Lovelace',
          properties: { Account: { $value: 'ada@example.com' } },
        },
      });
    if (path === `${REPO}/pullrequests` && req.method === 'GET')
      return json(200, { value: [...(state.completed ? [] : [first()]), ...(state.abandoned ? [] : [crash()])] });
    if (path === `${REPO}/pullrequests` && req.method === 'POST') return json(201, { pullRequestId: 7, ...body });
    if (path === `${REPO}/pullrequests/1` && req.method === 'PATCH') {
      state.completing = true;
      return json(200, { ...first(), mergeStatus: 'queued' });
    }
    if (path === `${REPO}/pullrequests/1`) {
      // The completion runs in the background: the first look after it still finds it queued.
      if (state.completing && !state.completed && ++state.polls > 1) state.completed = true;
      return json(200, state.completing && !state.completed ? { ...first(), mergeStatus: 'queued' } : first());
    }
    if (path === `${REPO}/pullrequests/1/threads` && req.method === 'POST') {
      const t = {
        id: 10 + threads.length,
        comments: [
          {
            id: 1,
            author: ada,
            content: body.comments[0].content,
            commentType: 'text',
            publishedDate: '2026-01-03T00:00:00Z',
          },
        ],
      };
      threads.push(t);
      return json(200, t);
    }
    if (path === `${REPO}/pullrequests/1/threads`)
      return json(200, {
        value: [
          {
            id: 1,
            comments: [
              { id: 1, author: bob, content: 'Looks good', commentType: 'text', publishedDate: '2026-01-02T00:00:00Z' },
            ],
          },
          // Azure DevOps' own notes ("Bob voted"), which aren't comments.
          {
            id: 2,
            comments: [
              {
                id: 1,
                author: bob,
                content: 'Bob voted 10',
                commentType: 'system',
                publishedDate: '2026-01-02T01:00:00Z',
              },
            ],
          },
          ...threads,
        ],
      });
    if (path === `${REPO}/pullrequests/1/iterations`) return json(200, { value: [{ id: 1 }, { id: 2 }] });
    if (path === `${REPO}/pullrequests/1/iterations/2/changes`)
      return json(200, {
        changeEntries: [
          { item: { path: '/login.txt' }, changeType: 'add' },
          { item: { path: '/docs', isFolder: true }, changeType: 'add' },
        ],
      });
    if (path === `${REPO}/pullrequests/1/commits`)
      return json(200, { value: [{ commitId: loginSha }, { commitId: gitc(demo, 'rev-parse', 'feature/login~1') }] });
    if (path === `${REPO}/pullrequests/1/statuses`)
      return json(200, {
        value: [
          { state: 'pending', context: { genre: 'ci', name: 'build' }, targetUrl: 'https://ci.example/azure/1' },
          { state: 'succeeded', context: { genre: 'ci', name: 'build' }, targetUrl: 'https://ci.example/azure/2' },
        ],
      });
    if (path === `${REPO}/pullrequests/1/reviewers/ada-id`) return json(200, { ...ada, vote: body.vote });
    if (path === `${REPO}/pullrequests/2` && req.method === 'PATCH') {
      state.abandoned = body.status === 'abandoned';
      return json(200, crash());
    }
    if (path === `${REPO}/pullrequests/2`) return json(200, crash());
    if (path === `${REPO}/pullrequests/7`)
      return json(
        200,
        pullRequest(7, { title: 'Polish login', createdBy: ada, isDraft: true, reviewers: [{ ...bob, vote: 0 }] }),
      );
    if (/^\/azure\/ada\/Demo\/_apis\/git\/repositories\/demo\/pullrequests\/\d+\/\w+$/.test(path))
      return json(200, { value: [] });
    if (path === `${REPO}/refs` && req.method === 'GET')
      return json(200, { value: [{ name: 'refs/heads/feature/login', objectId: loginSha }] });
    if (path === `${REPO}/refs`) return json(200, { value: [{ success: true }] });
    if (path === REPO) return json(200, { id: 'repo-id', name: 'demo', defaultBranch: `refs/heads/${main}` });
    if (path === '/azure/ada/_apis/projects/Demo')
      return json(200, { id: 'proj-id', name: 'Demo', defaultTeam: { id: 'team-id' } });
    if (path === '/azure/ada/_apis/projects/Demo/teams/team-id/members')
      return json(200, {
        value: [
          { identity: ada },
          { identity: bob },
          { identity: { id: 'g', displayName: 'Admins', isContainer: true } },
        ],
      });
    json(404, { message: `No ${path}` });
  });
  await new Promise((r) => server.listen(port(9478), '127.0.0.1', r));
}

test.beforeAll(async () => {
  ({ demo, main } = h);
  loginSha = gitc(demo, 'rev-parse', 'feature/login');
  baseSha = gitc(demo, 'rev-parse', 'feature/login~2');
  await startServer();
  // An SSH key, so Preferences shows where Azure DevOps keeps SSH keys.
  await run(`await window.octa.sshGenerate()`);
});
test.afterAll(() => server?.close());

test('Azure DevOps: a remote asks to connect; organization and token, a rejected token, the links on the page', async () => {
  gitc(demo, 'remote', 'add', 'origin', `${WEB}`);
  await waitFor(section('Pull Requests'), 'pull requests section');
  await run(
    `const s = ${section('Pull Requests')}; if (!s.classList.contains('open')) s.querySelector('.side-head').click()`,
  );
  await waitFor(
    `$t('.side-empty', 'origin: Set up Azure DevOps in Preferences > Integrations.') && $t('.side-empty', 'Connect Azure DevOps to see your pull requests')`,
    'connect row',
  );
  await run(`$click('.side-empty.link-row', 'Connect Azure DevOps')`);
  await waitFor(`document.querySelector('[data-integration=azure].on')`, 'azure page from the connect row');
  await waitFor(`$t('[data-test=azure-status]', 'Not set up')`, 'azure not set up');

  // A token Azure DevOps refuses: saved, and the page says why it doesn't work.
  await run(`$type('[data-test=azure-org]', 'https://dev.azure.com/ada/'); $type('[data-test=azure-token]', 'wrong')`);
  await run(`document.querySelector('[data-test=azure-token]').closest('.input-row').querySelector('button').click()`);
  await waitFor(
    `$t('[data-test=azure-status]', 'Azure DevOps rejected the token. Update it in Preferences > Integrations.')`,
    'rejected token',
  );
  // A new token replaces the refused one; the organization comes from the URL typed.
  await run(`$type('[data-test=azure-token]', ${JSON.stringify(TOKEN)})`);
  await run(`$enter(document.querySelector('[data-test=azure-token]'))`);
  await waitFor(
    `$t('[data-test=azure-status]', 'ada@example.com (Ada Lovelace)') && $t('[data-test=azure-status]', 'In the ada organization') && $t('[data-test=azure-status]', 'Connected')`,
    'azure connected',
  );
  await waitFor(`$t('.toast, .sb-note', 'Azure DevOps saved')`, 'saved toast');
  assert(
    !writes.length && reads.filter((u) => u.startsWith('/azure/ada/_apis/connectionData')).length >= 1,
    'only connectionData asked: ' + JSON.stringify(writes),
  );

  // Its links: where to create a token, and where SSH keys go (no API for them).
  await run(`$click('.prefs-page a', 'Create a token in ada')`);
  await run(`$click('.prefs-page a', 'User settings > SSH public keys')`);
  await until(async () => (await h.opened()).length >= 2, 'links opened');
  const links = await h.opened();
  assert(
    links.includes('https://dev.azure.com/ada/_usersSettings/tokens') &&
      links.includes('https://dev.azure.com/ada/_usersSettings/keys'),
    'azure settings links: ' + JSON.stringify(links),
  );
  assert(!(await run(`return !!document.querySelector('[data-test=azure-ssh-add]')`)), 'no Add public key button');
  await run(`$click('.pref-exit')`);
});

test('Azure DevOps: Pull Requests section without an Issues section, the pull request menu and its links', async () => {
  await waitFor(
    `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '2'`,
    'azure pull requests',
  );
  // Work items stay in Azure Boards: no Issues section, and none asked for.
  assert(
    (await run(`return !$all('.side-title').some((t) => /Issues$/.test(t.textContent))`)) &&
      !reads.some((u) => /workitems|wit\//i.test(u)),
    'no issues section for Azure DevOps',
  );
  await run(
    `const s = ${section('Pull Requests')}; if (!s.classList.contains('open')) s.querySelector('.side-head').click()`,
  );
  assert(
    await run(`return !!${section('Pull Requests')}.querySelector('.remote-avatar.hosted svg')`),
    'azure mark on the remote',
  );
  await waitFor(`$t('.side-item', '#1 Add login page') && $t('.side-item', '#2 Fix crash')`, 'pull request rows');

  await run(`$ctx($t('.side-item', '#1 Add login page'))`);
  const menu = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
  // The last item should read "Checkout feature/login": hosting-actions.spec.mjs
  // has the expected failure for the menu's wording.
  assert(
    JSON.stringify(menu.slice(0, 3)) ===
      JSON.stringify([
        'View pull request #1 on Azure DevOps',
        'Copy link for pull request #1',
        'Go to feature/login in graph',
      ]) && menu[3]?.endsWith('heckout feature/login'),
    'azure pull request menu: ' + menu,
  );
  await h.clickMenu('View pull request #1 on Azure DevOps');
  await until(async () => (await h.opened()).includes(`${WEB}/pullrequest/1`), 'pull request opened in the browser');
});

test('Azure DevOps: pull request view (details, checks, files, comments, team members), comment, approve, complete with a merge commit, delete the branch', async () => {
  await run(`$t('.side-item', '#1 Add login page').click()`);
  await waitFor(
    `document.querySelector('.graph-row.selected .msg-text')?.textContent === 'Polish login'`,
    'azure pull request head selected in the graph',
  );
  await waitFor(
    `${prPanel}?.textContent.includes('Every check passed') && $t('[data-test=pr-panel] .gh-comment', 'Looks good')`,
    'azure pull request view',
  );
  const view = await run(`return {
    summary: ${prPanel}.textContent.includes('bob@example.com wants to merge feature/login into ${main}'),
    // Azure DevOps sends no HTML: the description shows as written.
    description: ${prPanel}.querySelector('.md.plain')?.textContent === 'Adds the **login** page',
    stats: ${prPanel}.textContent.includes('2 commits · 1 file changed') && !${prPanel}.querySelector('.gh-stats .add-text'),
    reviewer: !!$t('.gh-reviewer', 'ada@example.com')?.textContent.includes('pending'),
    check: !!$t('[data-test=pr-panel] .gh-check', 'ci/build'),
    noSystemNotes: !$t('[data-test=pr-panel] .gh-comment', 'voted'),
    noLabelsOrAssignees: !$t('[data-test=pr-panel] .gh-field-label', 'Labels') && !$t('[data-test=pr-panel] .gh-field-label', 'Assignees'),
    requestChanges: $all('[data-test=pr-panel] .gh-radio').some((l) => l.textContent.includes('Request Changes')),
  }`);
  assert(Object.values(view).every(Boolean), 'azure pull request view: ' + JSON.stringify(view));
  // Files open their diff from the repository.
  await h.clickUntil(
    `$click('[data-test=pr-panel] .file-row', 'login.txt')`,
    `$t('.diff-table', 'login')`,
    'azure pull request file diff',
  );
  await key('Escape');
  // A check opens its page.
  await run(`$click('[data-test=pr-panel] .gh-check', 'ci/build')`);
  await until(async () => (await h.opened()).includes('https://ci.example/azure/2'), 'check opened');
  // The panel's own links.
  await run(`$all('[data-test=pr-panel] .gh-head button').find((b) => b.title === 'Open in browser').click()`);
  await until(
    async () => (await h.opened()).filter((u) => u === `${WEB}/pullrequest/1`).length === 2,
    'pull request opened from its panel',
  );

  // A comment is a new thread.
  await run(`$type(${prPanel}.querySelector('.gh-add-comment textarea'), 'Ship it')`);
  await run(`$click('[data-test=pr-panel] .gh-add-comment button', 'Add Comment')`);
  await waitFor(`$t('[data-test=pr-panel] .gh-comment', 'Ship it')`, 'azure comment added');
  const thread = writes.find((w) => w.method === 'POST' && w.path === `${REPO}/pullrequests/1/threads`)?.body;
  assert(
    JSON.stringify(thread) ===
      JSON.stringify({ comments: [{ parentCommentId: 0, content: 'Ship it', commentType: 1 }], status: 1 }),
    'azure thread: ' + JSON.stringify(thread),
  );

  // Approve: the vote of the signed-in account.
  await run(
    `$all('[data-test=pr-panel] .gh-radio').find((l) => l.textContent.includes('Approve')).querySelector('input').click()`,
  );
  await run(`$click('[data-test=pr-panel] button', 'Submit Review')`);
  await waitFor(`$t('.toast, .sb-note', 'Review submitted')`, 'azure review submitted');
  const vote = writes.find((w) => w.method === 'PUT' && w.path === `${REPO}/pullrequests/1/reviewers/ada-id`);
  assert(JSON.stringify(vote?.body) === JSON.stringify({ vote: 10 }), 'azure vote: ' + JSON.stringify(vote));

  // Complete it: a merge commit with Azure DevOps' own message, then wait for the completion.
  const options = await run(`return [...${prPanel}.querySelector('.gh-block select').options].map((o) => o.value)`);
  assert(JSON.stringify(options) === JSON.stringify(['merge', 'squash', 'rebase']), 'azure merge methods: ' + options);
  await run(`$click('[data-test=pr-panel] button', 'Confirm Merge commit')`);
  await waitFor(`$t('[data-test=pr-panel]', 'Pull request merged')`, 'azure completed');
  const complete = writes.find((w) => w.method === 'PATCH' && w.path === `${REPO}/pullrequests/1`);
  assert(
    JSON.stringify(complete?.body) ===
      JSON.stringify({
        status: 'completed',
        lastMergeSourceCommit: { commitId: loginSha },
        completionOptions: {
          mergeStrategy: 'noFastForward',
          deleteSourceBranch: false,
          mergeCommitMessage: 'Merged PR 1: Add login page\n\nAdd login page',
        },
      }) && complete.query === 'api-version=7.1',
    'azure completion: ' + JSON.stringify(complete),
  );
  await run(`$click('[data-test=pr-panel] button', 'Delete branch')`);
  await waitFor(`$t('.toast, .sb-note', 'Deleted feature/login on Azure DevOps')`, 'branch deleted on Azure DevOps');
  const del = writes.find((w) => w.method === 'POST' && w.path === `${REPO}/refs`);
  assert(
    JSON.stringify(del?.body) ===
      JSON.stringify([{ name: 'refs/heads/feature/login', oldObjectId: loginSha, newObjectId: '0'.repeat(40) }]),
    'azure branch delete: ' + JSON.stringify(del),
  );
  await waitFor(
    `${section('Pull Requests')}?.querySelector('.side-head .count')?.textContent === '1'`,
    'completed pull request leaves the list',
  );
  await closePanel();
});

test('Azure DevOps: abandon a pull request and reopen it', async () => {
  await run(`$t('.side-item', '#2 Fix crash').click()`);
  await waitFor(`$t('[data-test=pr-panel] button', 'Abandon pull request')`, 'abandon offered');
  await run(`$click('[data-test=pr-panel] button', 'Abandon pull request')`);
  await waitFor(`$t('[data-test=pr-panel] button', 'Reopen pull request')`, 'reopen offered');
  await waitFor(`!$t('.side-item', '#2 Fix crash')`, 'abandoned pull request leaves the list');
  await run(`$click('[data-test=pr-panel] button', 'Reopen pull request')`);
  await waitFor(`$t('.side-item', '#2 Fix crash')`, 'reopened pull request back in the list');
  const states = writes.filter((w) => w.method === 'PATCH' && w.path === `${REPO}/pullrequests/2`).map((w) => w.body);
  assert(
    JSON.stringify(states) === JSON.stringify([{ status: 'abandoned' }, { status: 'active' }]),
    'azure state changes: ' + JSON.stringify(states),
  );
  await closePanel();
});

test('Azure DevOps: Create Pull Request with a reviewer from the team, draft, and its link to continue on Azure DevOps', async () => {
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
    `document.querySelector('[data-test=pr-title]')?.value === 'Polish login' && document.querySelector('[data-test=pr-to-branch]')?.value === '${main}'`,
    'create pull request panel',
  );
  const reviewers = `$all('[data-test=create-pr] .gh-pick').find((p) => p.textContent.startsWith('Reviewers')).querySelector('select')`;
  await waitFor(`[...${reviewers}.options].some((o) => o.value === 'bob@example.com')`, 'team members to pick');
  const people = await run(`return [...${reviewers}.options].map((o) => o.value).filter(Boolean)`);
  assert(
    JSON.stringify(people) === JSON.stringify(['bob@example.com']),
    'reviewers from the default team, without groups or the signed-in account: ' + JSON.stringify(people),
  );
  assert(
    await run(`return !$all('[data-test=create-pr] .gh-pick').some((p) => /^(Assignees|Labels)/.test(p.textContent))`),
    'no assignee or label pickers',
  );
  // Continue editing on Azure DevOps: its own page for a new pull request.
  await run(`$click('[data-test=create-pr] button', 'Continue editing on Azure DevOps')`);
  await until(
    async () => (await h.opened()).includes(`${WEB}/pullrequestcreate?sourceRef=feature/login&targetRef=${main}`),
    'compare page opened',
  );
  await run(`$select(${reviewers}, 'bob@example.com')`);
  await run(`$all('[data-test=create-pr] .gh-draft input')[0].click()`);
  await run(`$click('[data-test=create-pr] button', 'Create Pull Request')`);
  await waitFor(
    `$t('.toast, .sb-note', 'Pull request opened') && !document.querySelector('[data-test=create-pr]')`,
    'azure pull request created',
  );
  const created = writes.find((w) => w.method === 'POST' && w.path === `${REPO}/pullrequests`)?.body;
  assert(
    JSON.stringify(created) ===
      JSON.stringify({
        sourceRefName: 'refs/heads/feature/login',
        targetRefName: `refs/heads/${main}`,
        title: 'Polish login',
        description: '',
        isDraft: true,
        reviewers: [{ id: 'bob-id' }],
      }),
    'azure create request: ' + JSON.stringify(created),
  );
  // The new pull request opens in the right panel.
  await waitFor(
    `$t('[data-test=pr-panel] .gh-head', 'Pull Request #7') && $t('[data-test=pr-panel]', 'Polish login')`,
    'new pull request shown',
  );
  await key('Escape');
  await closePanel();
});

test('Azure DevOps: Disconnect forgets the token, and the section asks to connect again', async () => {
  await openIntegration('azure');
  await waitFor(`document.querySelector('[data-test=azure-disconnect]')`, 'azure account shown');
  await run(`$click('[data-test=azure-disconnect]')`);
  await waitFor(`$t('[data-test=azure-status]', 'Not set up')`, 'azure forgotten');
  await waitFor(`$t('.toast, .sb-note', 'Disconnected from Azure DevOps')`, 'disconnect toast');
  await run(`$click('.pref-exit')`);
  await h.refreshNow();
  await waitFor(`$t('.side-empty', 'Connect Azure DevOps to see your pull requests')`, 'connect row again');
  gitc(demo, 'remote', 'remove', 'origin');
  await waitFor(`!${section('Pull Requests')}`, 'sections gone without a hosted remote');
});
