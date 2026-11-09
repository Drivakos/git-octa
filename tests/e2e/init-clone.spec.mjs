// Init on GitHub (mock) and clone options.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { test } from '@playwright/test';
import { useApp, gitc, port } from './harness.mjs';

const h = useApp();
const { run, waitFor, shot } = h;
const gitPort = `${port(9471)}`;
let fixture, demo;
test.beforeAll(() => ({ fixture, demo } = h));

test('Init on GitHub: account and organizations, private repository created, cloned, first commit pushed with its upstream', async () => {
  // --- T51: the Init form, locally and on GitHub ---
  {
    const created = [];
    const gh = http.createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const json = (status, body) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (req.method === 'POST' && req.url === '/user/repos') {
        const body = JSON.parse(raw);
        created.push(body);
        gitc(fixture, 'init', '-q', '--bare', `${body.name}.git`);
        return json(201, {
          html_url: `https://github.com/ada/${body.name}`,
          clone_url: `http://127.0.0.1:${gitPort}/${body.name}.git`,
          full_name: `ada/${body.name}`,
        });
      }
      if (req.url === '/gitignore/templates') return json(200, ['Node', 'Python']);
      if (req.url === '/gitignore/templates/Node') return json(200, { name: 'Node', source: 'node_modules/\n' });
      if (req.url.startsWith('/licenses?'))
        return json(200, [
          { key: 'mit', name: 'MIT License' },
          { key: 'apache-2.0', name: 'Apache License 2.0' },
        ]);
      if (req.url === '/licenses/mit')
        return json(200, { key: 'mit', body: 'MIT License\n\nCopyright (c) [year] [fullname]\n' });
      if (req.url === '/user') return json(200, { login: 'ada' });
      if (req.url.startsWith('/user/orgs')) return json(200, [{ login: 'octa-org' }]);
      json(404, { message: 'Not Found' });
    });
    await new Promise((r) => gh.listen(port(9473), '127.0.0.1', r));
    const openInit = async () => {
      await run(`$all('.tb-picker')[0].click()`);
      await run(`$click('.context-menu button', 'Init repository')`);
      await waitFor(
        `$t('.modal h3', 'Initialize a repository') && document.querySelector('[data-test=init-gitignore] option[value=Node]')`,
        'init dialog with templates',
      );
    };
    await openInit();
    await run(`
      $type('[data-test=init-name]', 'fresh');
      $type($t('.modal .field', 'Initialize in').querySelector('input'), ${JSON.stringify(fixture)});
      $type('[data-test=init-branch]', 'trunk');
      $select('[data-test=init-gitignore]', 'Node');
      $select('[data-test=init-license]', 'mit');
    `);
    await shot('b12-init-dialog');
    await run(`$click('[data-test=init-create]')`);
    const fresh = path.join(fixture, 'fresh');
    await waitFor(
      `$t('.tab.active .tab-name', 'fresh') && $t('.graph-row .msg-text', 'Initial commit')`,
      'new repository open',
    );
    if (gitc(fresh, 'branch', '--show-current') !== 'trunk') throw new Error('default branch');
    if (gitc(fresh, 'ls-files') !== '.gitignore\nLICENSE.md\nREADME.md') throw new Error('initial files');
    if (
      fs.readFileSync(path.join(fresh, 'LICENSE.md'), 'utf8') !==
      `MIT License\n\nCopyright (c) ${new Date().getFullYear()} Ada Lovelace\n`
    )
      throw new Error('license filled in');

    // On GitHub: created there, cloned here, first commit pushed (the saved
    // token answers the HTTPS login).
    await run(`await window.octa.hostingSetToken('github', 'gho_octatest')`);
    await openInit();
    await run(`document.querySelector('[data-test=init-github]').click()`);
    await waitFor(
      `document.querySelector('[data-test=init-owner] option[value=octa-org]') && document.querySelector('[data-test=init-owner]').value === 'ada'`,
      'GitHub accounts',
    );
    await run(`
      $type('[data-test=init-name]', 'made-on-github');
      $type($t('.modal .field', 'Clone into').querySelector('input'), ${JSON.stringify(fixture)});
    `);
    await waitFor(
      `$t('[data-test=init-create]', 'Create and Clone') && !document.querySelector('[data-test=init-create]').disabled`,
      'create and clone',
    );
    await run(`$click('[data-test=init-create]')`);
    await waitFor(
      `$t('.tab.active .tab-name', 'made-on-github') && $t('.graph-row .msg-text', 'Initial commit')`,
      'GitHub repository cloned',
    );
    await waitFor(`$t('.toast, .sb-note', 'Created ada/made-on-github on GitHub')`, 'created toast');
    if (created.length !== 1 || created[0].private !== true || created[0].name !== 'made-on-github')
      throw new Error(`create request: ${JSON.stringify(created)}`);
    if (gitc(path.join(fixture, 'made-on-github.git'), 'log', '--format=%s', 'main') !== 'Initial commit')
      throw new Error('first commit pushed to main');
    if (gitc(path.join(fixture, 'made-on-github'), 'rev-parse', '--abbrev-ref', '@{upstream}') !== 'origin/main')
      throw new Error('upstream set');

    // Created and cloned, but the first push fails: said, with the repository open.
    await h.failGit('push', 'fatal: unable to access the remote');
    await openInit();
    await run(`document.querySelector('[data-test=init-github]').click()`);
    await waitFor(`document.querySelector('[data-test=init-owner]')?.value === 'ada'`, 'GitHub accounts again');
    await run(`
      $type('[data-test=init-name]', 'push-fails');
      $type($t('.modal .field', 'Clone into').querySelector('input'), ${JSON.stringify(fixture)});
    `);
    await waitFor(`!document.querySelector('[data-test=init-create]').disabled`, 'create and clone again');
    await run(`$click('[data-test=init-create]')`);
    await waitFor(
      `$t('.toast, .sb-note', 'Created ada/push-fails, but pushing the first commit failed: fatal: unable to access the remote')`,
      'push failure said',
    );
    await waitFor(`$t('.tab.active .tab-name', 'push-fails')`, 'the repository is open anyway');

    await run(`await window.octa.hostingSetToken('github', '')`);
    gh.close();
    await run(`$all('.tab').find((t) => t.querySelector('.tab-name').textContent === 'demo').click()`);
    await waitFor(
      `$t('.tab.active .tab-name', 'demo') && document.querySelector('.graph-row .ref-label.current')`,
      'back on demo',
    );
  }
});

test('clone: Shallow Clone with Branch to clone, Since date (invalid and future dates refused) and custom flags', async () => {
  // --- T52: Clone one branch, since a date, with custom flags ---
  await run(`$all('.tb-picker')[0].click()`);
  await run(`$click('.context-menu button', 'Clone repository')`);
  await waitFor(`$t('.modal h3', 'Clone a repository')`, 'clone dialog');
  await run(
    `const i = $all('.modal input'); $type(i[0], 'file://${demo}'); $type(i[1], ${JSON.stringify(fixture)}); $type(i[2], 'shallow-since');`,
  );
  await run(`document.querySelector('[data-test=clone-shallow]').click()`);
  await waitFor(`document.querySelector('[data-test=clone-branch]')`, 'shallow section');
  await run(
    `$type('[data-test=clone-branch]', 'experiment'); document.querySelector('[data-test=clone-by-since]').click()`,
  );
  await waitFor(`document.querySelector('[data-test=clone-since]')`, 'since date field');
  await run(`$type('[data-test=clone-since]', '2020-02-30')`);
  await waitFor(
    `$t('.modal .warn-text', 'YYYY-MM-DD') && $t('.modal button.primary', 'Clone').disabled`,
    'invalid date refused',
  );
  await run(`$type('[data-test=clone-since]', '2999-01-01')`);
  await waitFor(`$t('.modal .warn-text', 'future')`, 'future date refused');
  await run(`$type('[data-test=clone-since]', '2000-01-01'); $type('[data-test=clone-flags]', '--origin up')`);
  await shot('b13-clone-shallow');
  await run(`$click('.modal button.primary', 'Clone')`);
  await waitFor(
    `$t('.tab.active .tab-name', 'shallow-since') && document.querySelector('.graph-row .ref-label.current')`,
    'cloned repository open',
  );
  {
    const c = path.join(fixture, 'shallow-since');
    if (gitc(c, 'branch', '--show-current') !== 'experiment') throw new Error('cloned branch');
    if (gitc(c, 'for-each-ref', '--format=%(refname)', 'refs/remotes') !== 'refs/remotes/up/experiment')
      throw new Error('single branch from "up"');
  }
  await run(`$all('.tab').find((t) => t.querySelector('.tab-name').textContent === 'demo').click()`);
  await waitFor(
    `$t('.tab.active .tab-name', 'demo') && document.querySelector('.graph-row .ref-label.current')`,
    'back on demo',
  );
});
