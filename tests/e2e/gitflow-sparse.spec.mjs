// Gitflow and sparse checkout.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, shot } = h;
let demo, main;
test.beforeAll(() => ({ demo, main } = h));
let flowDefaults, flowMenu;

test('Gitflow: Initialize Gitflow (creates develop), Start Feature from the Gitflow section, "Gitflow: Finish feature" merges it into develop and deletes it, Start Support from the v1.0 tag', async () => {
  // Gitflow: initialize from the repository menu, start a feature, finish it
  await run(`$all('.tb-picker')[0].click()`);
  await run(`$click('.context-menu button', 'Initialize Gitflow')`);
  await waitFor(`$t('.modal h3', 'Initialize Gitflow')`, 'gitflow init dialog');
  flowDefaults = await run(`return $all('.modal input').map((i) => i.value)`);
  if (flowDefaults.join('|') !== `${main}|develop|feature/|release/|hotfix/|support/|`)
    throw new Error('gitflow defaults: ' + flowDefaults);
  await run(`$click('.modal button[type=submit]')`);
  await waitFor(`$t('.toast, .sb-note', 'Gitflow is set up') && $t('.side-title', 'Gitflow')`, 'gitflow section');
  if (gitc(demo, 'config', 'gitflow.branch.develop') !== 'develop' || !gitc(demo, 'branch', '--list', 'develop'))
    throw new Error('develop not created');
  await run(
    `$all('.side-section').find((s) => s.textContent.includes('Gitflow')).querySelector('.side-item.group button[title="Start Feature"]').click()`,
  );
  await waitFor(`$t('.modal h3', 'Start Feature')`, 'start feature dialog');
  await run(`$type('.modal input', 'search'); $click('.modal button[type=submit]')`);
  await waitFor(
    `$t('.toast, .sb-note', "Started feature: 'search'") && $all('.tb-big')[1]?.textContent === 'feature/search'`,
    'feature started',
  );
  fs.writeFileSync(path.join(demo, 'search.txt'), 'search\n');
  gitc(demo, 'add', 'search.txt');
  gitc(demo, 'commit', '-qm', 'Add search');
  await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'Add search'`, 'feature commit', 10000);
  await shot('17-gitflow');
  await run(
    `$ctx([...$all('.side-section').find((s) => s.textContent.includes('Gitflow')).querySelectorAll('.side-item.nested')].find((e) => e.textContent.trim() === 'search'))`,
  );
  await waitFor(`document.querySelector('.context-menu')`, 'gitflow branch menu');
  flowMenu = await run(`return $all('.context-menu .menu-item').map((b) => b.textContent)`);
  if (!flowMenu.includes('Gitflow: Finish feature search')) throw new Error('gitflow branch menu: ' + flowMenu);
  await run(`$click('.context-menu .menu-item', 'Gitflow: Finish feature search')`);
  await waitFor(`$t('.modal h3', 'Finish Feature')`, 'finish dialog');
  await run(`$click('.modal button[type=submit]')`);
  await waitFor(`$t('.toast, .sb-note', "Finished feature: 'search'")`, 'feature finished', 20000);
  if (
    gitc(demo, 'symbolic-ref', '--short', 'HEAD') !== 'develop' ||
    gitc(demo, 'branch', '--list', 'feature/search') ||
    gitc(demo, 'log', '-1', '--format=%s') !== "Merge branch 'feature/search' into develop"
  )
    throw new Error('finish feature result');
  await run(
    `$all('.side-section').find((s) => s.textContent.includes('Gitflow')).querySelector('.side-item.group button[title="Start Support"]').click()`,
  );
  await waitFor(`$t('.modal h3', 'Start Support')`, 'start support dialog');
  await run(
    `const i = $all('.modal input'); $type(i[0], '1.x'); $type(i[1], 'v1.0'); $click('.modal button[type=submit]')`,
  );
  await waitFor(
    `$t('.toast, .sb-note', "Started support: '1.x'") && $all('.tb-big')[1]?.textContent === 'support/1.x'`,
    'support started',
  );
  if (gitc(demo, 'rev-parse', 'HEAD') !== gitc(demo, 'rev-parse', 'v1.0^{commit}'))
    throw new Error('support branch not at v1.0');
  gitc(demo, 'stash', '-q', '-u');
  gitc(demo, 'switch', '-q', 'develop');
  gitc(demo, 'stash', 'pop', '-q');
});

test('sparse checkout: enable for one folder (other folders leave the working copy, root files stay), shown in the left panel, disable restores everything; file patterns (non-cone)', async () => {
  // sparse checkout: enable for one folder from the repository menu, then disable it from the left panel
  for (const f of ['sub/x.txt', 'other/y.txt']) {
    fs.mkdirSync(path.join(demo, path.dirname(f)), { recursive: true });
    fs.writeFileSync(path.join(demo, f), `${f}\n`);
  }
  gitc(demo, 'add', 'sub', 'other');
  gitc(demo, 'commit', '-qm', 'Add folders');
  await run(`$all('.tb-picker')[0].click()`);
  await run(`$click('.context-menu button', 'Enable sparse checkout')`);
  await waitFor(
    `$t('.modal h3', 'Enable sparse checkout') && document.querySelector('.modal textarea')`,
    'sparse dialog',
  );
  await run(`$type('.modal textarea', 'sub/'); $click('.modal button[type=submit]')`);
  await waitFor(
    `$t('.toast, .sb-note', 'Sparse checkout: 1 folder') && $t('.side-title', 'Sparse Checkout') && $t('.side-item', 'sub/')`,
    'sparse enabled',
  );
  if (
    fs.existsSync(path.join(demo, 'other', 'y.txt')) ||
    !fs.existsSync(path.join(demo, 'sub', 'x.txt')) ||
    !fs.existsSync(path.join(demo, 'README.md'))
  )
    throw new Error('sparse checkout files');
  await shot('18-sparse');
  await run(`$ctx($t('.side-item', 'sub/'))`);
  await run(`$click('.context-menu .menu-item', 'Disable sparse checkout')`);
  await run(`$click('.modal button', 'Disable')`);
  await waitFor(
    `$t('.toast, .sb-note', 'Sparse checkout disabled') && !$t('.side-title', 'Sparse Checkout')`,
    'sparse disabled',
  );
  if (!fs.existsSync(path.join(demo, 'other', 'y.txt'))) throw new Error('files not restored');
  await run(`$all('.tb-picker')[0].click()`);
  await run(`$click('.context-menu button', 'Enable sparse checkout')`);
  await waitFor(`document.querySelector('.modal textarea')`, 'sparse dialog again');
  await run(
    `$type('.modal textarea', '/*.md\\nother/y.txt'); $t('.modal .check', 'Use patterns').querySelector('input').click(); $click('.modal button[type=submit]')`,
  );
  await waitFor(
    `$t('.toast, .sb-note', 'Sparse checkout: 2 patterns') && $t('.side-title', 'Sparse Checkout (patterns)')`,
    'sparse patterns',
  );
  if (
    fs.existsSync(path.join(demo, 'sub', 'x.txt')) ||
    !fs.existsSync(path.join(demo, 'other', 'y.txt')) ||
    !fs.existsSync(path.join(demo, 'README.md'))
  )
    throw new Error('sparse pattern files');
  gitc(demo, 'sparse-checkout', 'disable');
});
