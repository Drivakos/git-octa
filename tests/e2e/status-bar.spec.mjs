// Auto-fetch failures, the Activity Log and the status bar path.
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, shot } = h;
const { keyX, menuItem, closeMenu, refreshNow } = h;
let fixture, demo;
test.beforeAll(() => ({ fixture, demo } = h));
let setAutoFetch, warning, idle, crumbs, outside;

test('auto-fetch failure: red warning with tooltip on the Remote section and no toast; Fetch All reports it, a successful fetch or removing the remote clears it', async () => {
  // --- a failed auto-fetch marks the Remote section ---
  // Auto-fetch runs every N minutes; minutes become a second here.
  await run(
    `window.__setInterval ??= window.setInterval; window.setInterval = (f, ms, ...a) => window.__setInterval(f, ms === 60000 ? 1000 : ms, ...a)`,
  );
  setAutoFetch = async (n) => {
    await run(`$prefs()`);
    await waitFor(`$all('.pref-nav').find((b) => b.textContent.trim() === 'General')`, 'preferences');
    await run(`$all('.pref-nav').find((b) => b.textContent.trim() === 'General').click()`);
    await waitFor(`$t('.pref-row', 'Background fetch (minutes)')`, 'general preferences');
    const was = await run(`return $t('.pref-row', 'Background fetch (minutes)').querySelector('input').value`);
    await run(`$type($t('.pref-row', 'Background fetch (minutes)').querySelector('input'), '${n}')`);
    await run(`$click('.pref-exit')`);
    await waitFor(`!document.querySelector('.prefs')`, 'preferences closed');
    return was;
  };
  warning = `document.querySelector('[data-test=remote-warning]')`;
  // Background fetch off: a fetch it started may still be running; wait for
  // it (the Activity Log lists running commands), so it can't answer for the
  // manual fetch that follows.
  idle = () =>
    waitFor(`(await window.octa.activityList()).data.every((e) => e.state !== 'running')`, 'background fetch finished');
  gitc(demo, 'remote', 'add', 'broken', path.join(fixture, 'missing.git'));
  await refreshNow();
  await waitFor(`$t('.side-item.group', 'broken')`, 'broken remote listed');
  if (await run(`return !!${warning}`)) throw new Error('no warning before an auto-fetch');
  // On by default: every 10 minutes.
  if ((await setAutoFetch(1)) !== '10') throw new Error('background fetch should default to 10 minutes');
  await waitFor(warning, 'warning after a failed auto-fetch');
  if ((await run(`return ${warning}.title`)) !== 'Background fetch failed. Run Fetch to see the error.')
    throw new Error('warning tooltip');
  if (await run(`return !!$t('.toast, .sb-note', 'broken')`)) throw new Error('auto-fetch should not toast');
  await shot('b06-autofetch-failed');
  await setAutoFetch(0);
  await idle();
  await keyX('l', { ctrl: true });
  await waitFor(`$t('.toast, .sb-note', "Fetch failed for 'broken'")`, 'manual fetch reports the error');
  if (!(await run(`return !!${warning}`))) throw new Error('a failed manual fetch keeps the warning');
  gitc(demo, 'remote', 'set-url', 'broken', path.join(fixture, 'private.git'));
  await keyX('l', { ctrl: true });
  await waitFor(
    `$t('.toast, .sb-note', 'Fetched all remotes') && !${warning}`,
    'a successful fetch clears the warning',
  );
  gitc(demo, 'remote', 'set-url', 'broken', path.join(fixture, 'missing.git'));
  await setAutoFetch(1);
  await waitFor(warning, 'warning again');
  await setAutoFetch(0);
  await idle();
  gitc(demo, 'remote', 'remove', 'broken');
  await refreshNow();
  await waitFor(`!$t('.side-item.group', 'broken') && !${warning}`, 'removing the remote clears the warning');
  await run(`window.setInterval = window.__setInterval`);
});

test('status bar: Activity Log (repository commands with errors, reads on request, Application tab) and Keyboard Shortcuts', async () => {
  // Status bar > Activity Log: the failed fetch above is in the repository's
  // log with git's error; read-only commands only when asked.
  await run(`$click('.statusbar .sb-btn[aria-label="Activity Log"]')`);
  await waitFor(
    `$all('.activity-row.failed').some((r) => r.textContent.includes('git fetch') && r.textContent.includes('missing.git'))`,
    'the failed fetch logged with its error',
  );
  await shot('b07-activity-log');
  if (await run(`return $all('.activity-text').some((r) => r.textContent.startsWith('git status '))`))
    throw new Error('read-only commands are hidden by default');
  await run(`$click('.activity-reads input')`);
  await waitFor(
    `$all('.activity-text').some((r) => r.textContent.startsWith('git status '))`,
    'read-only commands shown',
  );
  await run(`$click('.activity-reads input')`);
  await run(`$click('.activity .seg button', 'Application')`);
  await waitFor(
    `$t('.activity .seg button.on', 'Application') && !$t('.activity-row', 'missing.git')`,
    'Application tab',
  );
  await run(`$click('.activity .dialog-actions button', 'Close')`);
  await waitFor(`!document.querySelector('.activity')`, 'activity log closed');
  await run(`$click('.statusbar .sb-btn[aria-label="Keyboard Shortcuts"]')`);
  await waitFor(`$t('.modal h3', 'Keyboard shortcuts')`, 'shortcuts from the status bar');
  await run(`$click('.modal .dialog-actions button', 'Close')`);
});

test('status bar path: each folder opens or copies from its menu; only the repository or a folder above it opens', async () => {
  // Status bar path: one button per folder up to the repository, a menu to open
  // or copy each, and only folders that contain the repository open.
  await waitFor(`document.querySelector('[data-test=sb-path] .sb-crumb')`, 'repository path in the status bar');
  crumbs = await run(`return $all('[data-test=sb-path] .sb-crumb').map((b) => b.title)`);
  if (crumbs.at(-1) !== `Open ${demo}` || crumbs.length !== demo.split(path.sep).filter(Boolean).length)
    throw new Error(`status bar path: ${JSON.stringify(crumbs)}`);
  await run(`$ctx($all('[data-test=sb-path] .sb-crumb').at(-2))`);
  await waitFor(`${menuItem('Open folder')} && ${menuItem('Copy path')}`, 'folder menu on the path');
  await closeMenu();
  await waitFor(`document.querySelector('[data-test=sb-path] [aria-label="Copy path"]')`, 'copy path button');
  outside = await run(
    `return window.octa.openAncestor(${JSON.stringify(demo)}, ${JSON.stringify(path.join(demo, 'src'))})`,
  );
  if (outside.ok) throw new Error('opened a folder inside the repository from the status bar path');
});
