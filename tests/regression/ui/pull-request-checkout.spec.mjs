// Regression, fixed in 0.11.0: the menu of a pull request whose branch is in
// the repository itself offered "Add remote and checkout", as if it came from
// a fork. The menus never got the hosting state, so they couldn't tell.
import http from 'node:http';
import { test } from '@playwright/test';
import { useApp, gitc, port } from '../../e2e/harness.mjs';

const h = useApp();
let server;
test.afterAll(() => server?.close());

test('the menu of a pull request from the repository itself offers Checkout, not Add remote and checkout', async () => {
  const { demo, main, run, waitFor, key } = h;
  const head = gitc(demo, 'rev-parse', 'experiment');
  const pull = {
    number: 1,
    title: 'Try the experiment',
    html_url: 'https://github.com/ada/demo/pull/1',
    user: { login: 'ada' },
    assignees: [],
    requested_reviewers: [],
    labels: [],
    draft: false,
    head: {
      ref: 'pr-topic',
      sha: head,
      repo: { full_name: 'ada/demo', owner: { login: 'ada' }, clone_url: 'https://github.com/ada/demo.git' },
    },
    base: { ref: main, sha: head, repo: { full_name: 'ada/demo' } },
    created_at: '2026-01-01T00:00:00Z',
  };
  // A mock GitHub (GITOCTA_GITHUB_API) with this one pull request and no issues.
  server = http.createServer((req, res) => {
    const json = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const url = req.url.split('?')[0];
    if (url === '/user') return json(200, { login: 'ada', name: 'Ada Lovelace' });
    if (url === '/repos/ada/demo/pulls') return json(200, [pull]);
    if (url === '/repos/ada/demo/issues') return json(200, []);
    if (url === '/repos/ada/demo')
      return json(200, { default_branch: main, permissions: { push: true }, allow_merge_commit: true });
    json(404, { message: 'Not Found' });
  });
  await new Promise((r) => server.listen(port(9473), '127.0.0.1', r));

  // The pull request's branch is on origin, the repository itself.
  gitc(demo, 'remote', 'add', 'origin', 'https://github.com/ada/demo.git');
  gitc(demo, 'update-ref', 'refs/remotes/origin/pr-topic', head);
  const section = `$all('.side-section').find((s) => s.querySelector('.side-title')?.textContent === 'Pull Requests')`;
  await waitFor(`${section}?.querySelector('.side-head .count')?.textContent === '1'`, 'pull requests');
  await run(`const s = ${section}; if (!s.classList.contains('open')) s.querySelector('.side-head').click()`);
  await waitFor(`$t('.side-item', '#1 Try the experiment')`, 'pull request row');

  await run(`$ctx($t('.side-item', '#1 Try the experiment'))`);
  await waitFor(`$all('.context-menu .menu-item').length > 0`, 'menu');
  const items = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
  await key('Escape');
  if (!items.includes('Checkout pr-topic') || items.some((t) => /add remote/i.test(t)))
    throw new Error('pull request menu: ' + items.join(' | '));
});
