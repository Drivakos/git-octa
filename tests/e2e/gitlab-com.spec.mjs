// Preferences ▸ Integrations ▸ GitLab (gitlab.com, here a local mock): a
// personal access token, then signing in through the browser, cancelled
// once and finished once, and disconnecting.
import http from 'node:http';
import { test } from '@playwright/test';
import { useApp } from './harness.mjs';
import { port } from './fixture.mjs';

const GL = `http://127.0.0.1:${port(9479)}/gitlab`;
const CALLBACK = port(9480);
const h = useApp({
  setup: () => ({
    env: {
      GITOCTA_GITLAB_WEB: GL,
      GITOCTA_GITLAB_CLIENT_ID: 'octa-gl',
      GITOCTA_GITLAB_CALLBACK_PORT: String(CALLBACK),
    },
  }),
});
const { run, waitFor } = h;
const status = (text) => `$t('[data-test=gitlab-status]', ${JSON.stringify(text)})`;
let server;

test.beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    req.resume();
    await new Promise((r) => req.on('end', r));
    const json = (code, b) => {
      res.writeHead(code, { 'content-type': 'application/json', connection: 'close' });
      res.end(JSON.stringify(b));
    };
    const path = req.url.split('?')[0];
    if (path === '/gitlab/oauth/token')
      return json(200, { access_token: 'gl-oauth', refresh_token: 'gl-refresh', expires_in: 7200 });
    const auth = req.headers.authorization;
    if (path === '/gitlab/api/v4/user' && (auth === 'Bearer gl-pat' || auth === 'Bearer gl-oauth'))
      return json(200, { id: 1, username: 'ada', name: 'Ada Lovelace', avatar_url: null });
    json(401, { message: '401 Unauthorized' });
  });
  await new Promise((r) => server.listen(port(9479), '127.0.0.1', r));
});
test.afterAll(() => server?.close());

test('gitlab.com: a token, then browser sign-in cancelled and finished, then disconnected', async () => {
  await h.openIntegration('gitlab');
  await waitFor(`$t('.pref-intro', 'gitlab.com projects')`, 'GitLab page');
  await waitFor(
    `document.querySelector('[data-test=gitlab-connect]') && !document.querySelector('[data-test=gitlab-connect]').disabled`,
    'sign-in offered',
  );

  // A personal access token.
  await run(`$type('[data-test=gitlab-token]', 'gl-pat')`);
  await run(`document.querySelector('[data-test=gitlab-token]').closest('.input-row').querySelector('button').click()`);
  await waitFor(`${status('@ada')} && ${status('With a personal access token')}`, 'connected with a token');
  await run(`document.querySelector('[data-test=gitlab-disconnect]').click()`);
  await waitFor(`document.querySelector('[data-test=gitlab-connect]')`, 'disconnected');

  // Signing in through the browser: cancelled, then finished.
  await run(`document.querySelector('[data-test=gitlab-connect]').click()`);
  await waitFor(`document.querySelector('[data-test=gitlab-browser]')`, 'waiting for the browser');
  await run(`$click('[data-test=gitlab-browser] button', 'Open GitLab again')`);
  await run(`$click('[data-test=gitlab-browser] button', 'Cancel')`);
  await waitFor(`!document.querySelector('[data-test=gitlab-browser]')`, 'sign-in cancelled');

  await run(`document.querySelector('[data-test=gitlab-connect]').click()`);
  await waitFor(`document.querySelector('[data-test=gitlab-browser]')`, 'waiting for the browser again');
  const authorize = new URL((await h.opened()).filter((u) => u.includes('/oauth/authorize')).at(-1));
  await fetch(`http://127.0.0.1:${CALLBACK}/callback?code=c&state=${authorize.searchParams.get('state')}`);
  await waitFor(`${status('@ada')} && ${status('Signed in through GitLab')}`, 'signed in');
  await waitFor(`$t('.account-help', 'your authorized applications')`, 'how to revoke it');
  await run(`document.querySelector('[data-test=gitlab-disconnect]').click()`);
  await waitFor(`document.querySelector('[data-test=gitlab-connect]')`, 'disconnected again');
});
