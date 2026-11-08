// The dashboard: each item of a repository's menu, the bulk buttons, the
// side cards and the resource links.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp({ open: false });
const { run, waitFor, key, clickMenu } = h;
let fixture, demo, pclone, upstream, toolLog;
const toast = (text) => `$t('.toast, .sb-note', ${JSON.stringify(text)})`;
const rowOf = (p) => `document.querySelector(${JSON.stringify(`.dash-repo[data-path="${p}"]`)})`;
const copied = () => h.app.evaluate(() => globalThis.copied);
const logged = () => (fs.existsSync(toolLog) ? fs.readFileSync(toolLog, 'utf8') : '');
const tabNames = `$all('.tab .tab-name').map((e) => e.textContent).join(',')`;
// A commit on the shared remote, made from another clone.
const pushUpstream = (name) => {
  fs.writeFileSync(path.join(upstream, `${name}.txt`), name);
  gitc(upstream, 'add', '-A');
  gitc(upstream, 'commit', '-qm', name);
  gitc(upstream, 'push', '-q', 'origin', 'HEAD');
};
const menu = async (p, item) => {
  await run(`$ctx(${rowOf(p)})`);
  await clickMenu(item);
};
// Open (the native dialog picks `dir`), then back to the dashboard.
const openFolder = async (dir) => {
  await h.pickNextFile(dir);
  await run(`$click('.dash-actions .dash-btn', 'Open')`);
  await waitFor(
    `$t('.tab.active', ${JSON.stringify(path.basename(dir))}) && $all('.graph-scroll .graph-row').length > 0`,
    'picked folder opened',
  );
  await closeAll();
};
// Back to the dashboard: close every tab.
const closeAll = async () => {
  await run(`$ctx($all('.tab')[0]); return true`);
  await clickMenu('Close other tabs');
  await run(`$ctx($all('.tab')[0]); return true`);
  await clickMenu('Close tab');
  await waitFor(`${rowOf(demo)}`, 'dashboard');
};

test.beforeAll(async () => {
  ({ fixture, demo } = h);
  const remote = path.join(fixture, 'private.git');
  pclone = path.join(fixture, 'pclone');
  upstream = path.join(fixture, 'upstream');
  gitc(fixture, 'clone', '-q', remote, pclone);
  gitc(fixture, 'clone', '-q', remote, upstream);
  // Stand-in editor and terminal: they write down where and how they ran.
  toolLog = path.join(fixture, 'tools.log');
  for (const name of ['editor', 'terminal'])
    fs.writeFileSync(path.join(fixture, `fake-${name}`), `#!/bin/sh\necho "${name} $PWD $*" >> '${toolLog}'\n`, {
      mode: 0o755,
    });
  await waitFor(`${rowOf(demo)}`, 'dashboard');
  await run(
    `await window.octa.settingsUpdate({ tools: { editorId: 'custom', editorRepo: ${JSON.stringify(`${path.join(fixture, 'fake-editor')} %d`)}, terminalId: 'custom', terminal: ${JSON.stringify(`${path.join(fixture, 'fake-terminal')} %d`)} } })`,
  );
  await h.app.evaluate(({ clipboard }) => {
    globalThis.copied = [];
    clipboard.writeText = (t) => void globalThis.copied.push(t);
  });
  await openFolder(pclone);
  await waitFor(`${rowOf(pclone)}`, 'second repository listed');
});

test('repository menu: Fetch, Pull, Open in file manager / terminal / external editor, Copy repository path, Star and Unstar (also from More options)', async () => {
  pushUpstream('dash-1');
  await menu(pclone, 'Fetch repository');
  await waitFor(toast('Fetched 1 repository'), 'fetched');
  if (gitc(pclone, 'rev-parse', 'origin/main') !== gitc(upstream, 'rev-parse', 'HEAD')) throw new Error('not fetched');
  await menu(pclone, 'Pull repository');
  await waitFor(toast('Pulled 1 repository'), 'pulled');
  if (gitc(pclone, 'rev-parse', 'HEAD') !== gitc(upstream, 'rev-parse', 'HEAD')) throw new Error('not pulled');
  await menu(pclone, 'Open in file manager');
  await h.until(async () => (await h.opened()).includes(pclone), 'opened in the file manager');
  await menu(pclone, 'Open in external editor');
  await h.until(() => logged().includes(`editor ${pclone} ${pclone}`), 'opened in the editor');
  await menu(pclone, 'Open in terminal');
  await h.until(() => logged().includes(`terminal ${pclone} ${pclone}`), 'opened in the terminal');
  await menu(pclone, 'Copy repository path');
  await waitFor(toast('Copied to clipboard'), 'copied toast');
  if (!(await copied()).includes(pclone)) throw new Error('path not copied');
  // More options opens the same menu.
  await run(`${rowOf(pclone)}.querySelector('.dash-more').click()`);
  await clickMenu('Star this repository');
  await waitFor(
    `$all('.dash-group').find((g) => g.textContent.includes('Favorite'))?.querySelector(${JSON.stringify(`[data-path="${pclone}"]`)})`,
    'starred',
  );
  await menu(pclone, 'Unstar this repository');
  await waitFor(`!$all('.dash-group').some((g) => g.textContent.includes('Favorite'))`, 'unstarred');
});

test('repository menu: Open repository, Open in a new tab, Remove repository', async () => {
  await menu(pclone, 'Open repository');
  await waitFor(`$t('.tab.active', 'pclone') && $all('.graph-scroll .graph-row').length > 0`, 'opened');
  await key('t', { ctrl: true });
  await waitFor(`${rowOf(demo)}`, 'dashboard in a new tab');
  await menu(demo, 'Open in a new tab');
  // An empty tab takes the repository.
  await waitFor(`${tabNames} === 'pclone,demo' && $t('.tab.active', 'demo')`, 'demo in the new tab');
  await closeAll();
  await menu(pclone, 'Remove repository');
  await waitFor(`!${rowOf(pclone)} && ${rowOf(demo)}`, 'removed from the list');
  if (!fs.existsSync(pclone)) throw new Error('the folder must stay');
  await openFolder(pclone);
  await waitFor(`${rowOf(pclone)}`, 'listed again');
});

test('bulk: Select all, Open 2 repositories; Pull and Remove the checked one', async () => {
  await run(`$t('.dash-group', 'Recent').querySelector('.dash-group-head .dash-check').click()`);
  await waitFor(
    `$all('.dash-repo.checked').length === 2 && $t('.dash-group', 'Recent').querySelector('.dash-group-head .dash-check').title === 'Unselect all'`,
    'all checked',
  );
  await run(`$click('.dash-actions button', 'Open 2 repositories')`);
  await waitFor(`$all('.tab').length === 2 && $t('.tab', 'pclone') && $t('.tab', 'demo')`, 'both opened in tabs');
  await closeAll();
  await waitFor(`$all('.dash-repo.checked').length === 0`, 'nothing checked after reopening the dashboard');
  pushUpstream('dash-2');
  await run(`${rowOf(pclone)}.querySelector('.dash-check').click()`);
  await run(`$click('.dash-actions button', 'Pull 1 repository')`);
  await h.until(
    () => gitc(pclone, 'rev-parse', 'HEAD') === gitc(upstream, 'rev-parse', 'HEAD'),
    'pulled the checked one',
  );
  await waitFor(`!document.querySelector('.busy-line')`, 'pull finished');
  await waitFor(`$t('.dash-actions button', 'Remove 1 repository')`, 'still checked after the pull');
  await run(`$click('.dash-actions button', 'Remove 1 repository')`);
  await waitFor(`!${rowOf(pclone)} && !$t('.dash-actions button', 'Remove')`, 'removed');
  await openFolder(pclone);
  await waitFor(`${rowOf(pclone)}`, 'listed again after Open');
});

test('side cards open their Preferences pages; the resource links open in the browser or the mail app', async () => {
  const page = (title) => `document.querySelector('.prefs h2')?.textContent === ${JSON.stringify(title)}`;
  for (const [button, title] of [
    ['Set up AI', 'AI'],
    ['Set up coding agents', 'Coding Agents'],
    ['Preferences', 'General'],
  ]) {
    await run(`$click('.dash-side button', ${JSON.stringify(button)})`);
    await waitFor(page(title), `${title} preferences`);
    await run(`$click('.pref-exit')`);
    await waitFor(`${rowOf(demo)}`, 'dashboard again');
  }
  if (await run(`return !!document.querySelector('[data-test=identity-card]')`)) {
    await run(`$click('[data-test=identity-card] button', 'Set name and email')`);
    await waitFor(page('Profiles'), 'Profiles preferences');
    await run(`$click('.pref-exit')`);
  }
  await run(`$all('.dash-resources a').forEach((a) => a.click())`);
  await h.until(async () => {
    const opened = await h.opened();
    return [
      'https://gitocta.com/docs',
      'https://github.com/Drivakos/git-octa-releases/releases',
      'https://git-scm.com/doc',
      'mailto:help@gitocta.com',
    ].every((u) => opened.includes(u));
  }, 'every resource link opened');
});
