// Cloning a private repository, pushing, rejected pushes, actions across tabs.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc, port } from './harness.mjs';

const h = useApp();
const { run, until, waitFor, shot } = h;
const gitPort = `${port(9471)}`;
let fixture, demo;
test.beforeAll(() => ({ fixture, demo } = h));
let clone, privateBare, otherPusher, rejected, focusedChoice, remoteLog, backOnDemo;

test('private repo cloned through in-app login and opened in a second tab', async () => {
  // --- private clone opens in a new tab ---
  await run(`$all('.tb-picker')[0].click()`);
  await run(`$click('.context-menu button', 'Clone repository')`);
  await waitFor(`$t('.modal h3', 'Clone a repository')`, 'clone dialog');
  await run(
    `const i = $all('.modal input'); $type(i[0], 'http://127.0.0.1:${gitPort}/private.git'); $type(i[1], ${JSON.stringify(fixture)}); $type(i[2], 'private-clone');`,
  );
  await shot('09-clone-dialog');
  await run(`$click('.modal button[type=submit]')`);
  for (const [label, value] of [
    ['Username', 'alice'],
    ['Password', 's3cret'],
  ]) {
    await waitFor(`$t('.modal .dialog-msg', '${label}')`, `askpass ${label}`);
    if (label === 'Password') await shot('10-askpass');
    await run(`$type('.modal input', '${value}'); $click('.modal button[type=submit]')`);
  }
  await waitFor(
    `$all('.tab').length === 2 && document.querySelector('.tab.active .tab-name')?.textContent === 'private-clone'`,
    'clone in new tab',
    30000,
  );
  await waitFor(`$all('.graph-scroll .graph-row').length >= 8`, 'cloned graph');
});

test('Clone dialog: the last "Clone into" folder is filled in, and recent folders can be picked from a dropdown', async () => {
  // --- the Clone dialog remembers the "Clone into" folder ---
  {
    const parentField = `$t('.modal .field', 'Clone into').querySelector('input')`;
    await run(`$all('.tb-picker')[0].click()`);
    await run(`$click('.context-menu button', 'Clone repository')`);
    await waitFor(`${parentField}.value === ${JSON.stringify(fixture)}`, 'last clone folder filled in');
    await run(`$type(${parentField}, '/somewhere/else')`);
    await run(`$click('[data-test=clone-recent-parents]')`);
    await waitFor(`$t('.context-menu .menu-item', ${JSON.stringify(fixture)})`, 'recent folders listed');
    await shot('10b-clone-recent-folders');
    await run(`$click('.context-menu .menu-item', ${JSON.stringify(fixture)})`);
    await waitFor(
      `${parentField}.value === ${JSON.stringify(fixture)} && !document.querySelector('.context-menu')`,
      'recent folder picked',
    );
    await run(`$click('.modal button', 'Cancel')`);
    await waitFor(`!document.querySelector('.modal')`, 'clone dialog closed');
  }
});

test('"Commit Changes to 1 File and Push" committed and pushed (with login) to the private remote', async () => {
  clone = path.join(fixture, 'private-clone');
  fs.writeFileSync(path.join(clone, 'pushed.txt'), 'hello\n');
  await waitFor(`$t('.group-head', 'Unstaged (1)')`, 'new file detected', 10000);
  await run(`$click('.btn-outline', 'Stage All Changes')`);
  await waitFor(`$t('.group-head', 'Staged (1)')`, 'staged');
  await run(`$type('.summary', 'Push over authenticated HTTP')`);
  await waitFor(`$commitOptions() && $t('.commit-options label', 'Push after committing')`, 'commit options open');
  await run(`$t('.commit-options label', 'Push after committing').querySelector('input').click()`);
  await waitFor(
    `document.querySelector('.commit-btn').textContent.includes('Commit Changes to 1 File and Push')`,
    'and Push label',
  );
  await shot('10b-commit-and-push');
  await run(`$click('.commit-btn')`);
  for (const value of ['alice', 's3cret']) {
    await waitFor(`document.querySelector('.modal input')`, 'push credentials');
    await run(`$type('.modal input', '${value}'); $click('.modal button[type=submit]')`);
  }
  await waitFor(`$t('.toast, .sb-note', 'Push complete')`, 'push complete', 30000);
  if (gitc(path.join(fixture, 'private.git'), 'log', '-1', '--format=%s', 'main') !== 'Push over authenticated HTTP')
    throw new Error('push missing on remote');
  await shot('11-private-tab');
});

test('a rejected push names who pushed ("…"), and force push replaces that commit', async () => {
  // rejected push: the dialog says who pushed what, and force push replaces exactly that
  privateBare = path.join(fixture, 'private.git');
  gitc(clone, 'remote', 'set-url', 'origin', privateBare);
  otherPusher = path.join(fixture, 'other-pusher');
  gitc(fixture, 'clone', '-q', privateBare, otherPusher);
  fs.writeFileSync(path.join(otherPusher, 'theirs.txt'), 'theirs\n');
  gitc(otherPusher, 'add', '.');
  gitc(otherPusher, 'commit', '-q', '--author=Bea <bea@example.com>', '-m', 'From Bea');
  gitc(otherPusher, 'push', '-q', 'origin', 'HEAD');
  gitc(clone, 'commit', '-q', '--allow-empty', '-m', 'Mine, pushed over Bea');
  await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'Mine, pushed over Bea'`, 'local commit shown');
  await waitFor(`!document.querySelector('.toast')`, 'earlier toasts gone', 15000);
  await run(`$tool('Push').querySelector('.tool-btn').click()`);
  await waitFor(`$t('.modal h3', 'Push rejected')`, 'push rejected dialog', 30000);
  rejected = await run(`return document.querySelector('.modal .dialog-msg').textContent`);
  if (!rejected.includes("origin/main has 1 commit by Bea that your branch doesn't have")) throw new Error(rejected);
  await run(`$click('.modal button', 'Force push')`);
  await waitFor(`$t('.toast, .sb-note', 'Force push complete')`, 'force push complete', 30000);
  if (gitc(privateBare, 'log', '-1', '--format=%s', 'main') !== 'Mine, pushed over Bea')
    throw new Error('force push missing on remote');
});

test('a rejected push focuses "Pull and push", which keeps the other commit and pushes ours', async () => {
  // Enter on a rejected push must never force: Pull and push has the focus, and keeps Bea's commit
  fs.writeFileSync(path.join(otherPusher, 'theirs2.txt'), 'theirs again\n');
  gitc(otherPusher, 'fetch', '-q');
  gitc(otherPusher, 'reset', '-q', '--hard', 'origin/main');
  gitc(otherPusher, 'add', '.');
  gitc(otherPusher, 'commit', '-q', '--author=Bea <bea@example.com>', '-m', 'From Bea again');
  gitc(otherPusher, 'push', '-q', 'origin', 'HEAD');
  gitc(clone, 'commit', '-q', '--allow-empty', '-m', 'Mine, after Bea again');
  await waitFor(
    `$all('.graph-scroll .msg-text')[0]?.textContent === 'Mine, after Bea again'`,
    'second local commit shown',
  );
  await waitFor(`!document.querySelector('.toast')`, 'force push toast gone', 15000);
  await run(`$tool('Push').querySelector('.tool-btn').click()`);
  await waitFor(`$t('.modal h3', 'Push rejected')`, 'second push rejected dialog', 30000);
  focusedChoice = await run(`return document.activeElement.textContent`);
  if (focusedChoice !== 'Pull and push') throw new Error(`focused: ${focusedChoice}`);
  await run(`$click('.modal button', 'Pull and push')`);
  await waitFor(`$t('.toast, .sb-note', 'Push complete')`, 'pull and push complete', 30000);
  remoteLog = gitc(privateBare, 'log', '--format=%s', 'main');
  if (!remoteLog.includes('From Bea again') || !remoteLog.includes('Mine, after Bea again')) throw new Error(remoteLog);
});

test('Commit and Push finishes in its own repository when the user switches tabs while it runs', async () => {
  // An action keeps to the repository it started in: Commit and Push here, then
  // switch to the demo tab while a slow hook holds up the commit. The push must
  // still go to this repository's remote, not run in demo.
  {
    const hook = path.join(clone, '.git', 'hooks', 'pre-commit');
    fs.writeFileSync(hook, '#!/bin/sh\nsleep 2\n', { mode: 0o755 });
    fs.writeFileSync(path.join(clone, 'raced.txt'), 'raced\n');
    await waitFor(`$t('.group-head', 'Unstaged (1)')`, 'raced file detected', 10000);
    await run(`$click('.btn-outline', 'Stage All Changes')`);
    await waitFor(`$t('.group-head', 'Staged (1)')`, 'raced file staged');
    await run(`$type('.summary', 'Pushed from the tab it started in')`);
    await waitFor(`$t('.commit-btn', 'and Push')`, 'push after committing still on');
    await run(`$click('.commit-btn'); $click('.tab', 'demo')`);
    await waitFor(`$all('.tb-big')[0]?.textContent === 'demo'`, 'on the demo tab while the commit runs');
    await until(
      () => gitc(privateBare, 'log', '-1', '--format=%s', 'main') === 'Pushed from the tab it started in',
      'the push to finish in its own repository after the tab changed',
      30000,
    );
    fs.rmSync(hook);
    await run(`$click('.tab', 'private-clone')`);
    await waitFor(
      `$all('.tb-big')[0]?.textContent === 'private-clone' && $all('.graph-scroll .msg-text')[0]?.textContent === 'Pushed from the tab it started in'`,
      'back on private-clone',
    );
  }
});

test('switching back to a tab shows its repository at once, then refreshes it with a spinner in the status bar', async () => {
  // Back on a tab seen before: its graph shows on the next frame, not a skeleton,
  // and the status bar shows a spinner while it refreshes.
  await run(`
    // A refresh may already be running (window focus, the file watcher).
    window.$sawUpdating = !!document.querySelector('[data-test=sb-updating]');
    window.$updatingObserver = new MutationObserver(() => {
      if (document.querySelector('[data-test=sb-updating]')) window.$sawUpdating = true;
    });
    window.$updatingObserver.observe(document.querySelector('.statusbar'), { childList: true, subtree: true });
  `);
  backOnDemo = await run(
    `$click('.tab', 'demo'); await new Promise(requestAnimationFrame); return { name: $all('.tb-big')[0]?.textContent, rows: $all('.graph-scroll .graph-row').length, loading: !!document.querySelector('[aria-label="Loading repository"], [aria-label="Loading the branch"]') }`,
  );
  if (backOnDemo.name !== 'demo' || !backOnDemo.rows || backOnDemo.loading)
    throw new Error(`tab switch: ${JSON.stringify(backOnDemo)}`);
  await waitFor(
    `$all('.tb-big')[0]?.textContent === 'demo' && $all('.graph-scroll .msg-text').some((e) => e.textContent.startsWith(${JSON.stringify(gitc(demo, 'log', '-1', '--format=%s'))}))`,
    'switch back to demo tab',
  );
  await waitFor(`$sawUpdating && !document.querySelector('[data-test=sb-updating]')`, 'updating spinner came and went');
  await run(`window.$updatingObserver.disconnect()`);
});
