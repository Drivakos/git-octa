// The graph's own keys and scrolling: the work-in-progress name box (Enter,
// Escape, Ctrl+Enter), the menu key on the selected commit, a branch's
// ahead/behind badge, and older commits loading as the graph scrolls to its end.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor } = h;
const x = actionHelpers(h);
let demo;
const keydown = (target, key, mods = '') =>
  run(`${target}.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, ${mods} }))`);

test.beforeAll(() => ({ demo } = h));

test('the work-in-progress name: Enter and Escape leave it, Ctrl+Enter asks to commit', async () => {
  const box = `document.querySelector('[data-test=wip-input]')`;
  await waitFor(box, 'name box');
  for (const key of ['Enter', 'Escape']) {
    await run(`${box}.focus()`);
    await keydown(box, key);
    await waitFor(`document.activeElement !== ${box}`, `${key} leaves the box`);
  }
  // Ctrl+Enter asks the commit box to commit, Ctrl+Shift+Enter to commit everything.
  await run(
    `window.__asked = []; for (const e of ['octa:commit', 'octa:commit-all']) window.addEventListener(e, () => window.__asked.push(e))`,
  );
  await run(`${box}.focus()`);
  await keydown(box, 'Enter', 'ctrlKey: true');
  await keydown(box, 'Enter', 'ctrlKey: true, shiftKey: true');
  await waitFor(`window.__asked.join() === 'octa:commit,octa:commit-all'`, 'commit asked for');
});

test('the menu key opens the selected commit’s menu', async () => {
  await x.hasRow('Commit number 2');
  await x.clickRow('Commit number 2');
  await keydown(`document.querySelector('.graph-scroll')`, 'ContextMenu');
  await waitFor(`document.querySelector('.context-menu')`, 'commit menu');
  await h.closeMenu();
  await keydown(`document.querySelector('.graph-scroll')`, 'F10', 'shiftKey: true');
  await waitFor(`document.querySelector('.context-menu')`, 'commit menu again');
  await h.closeMenu();
});

test('a branch behind its upstream: its badge pulls on double-click', async () => {
  const origin = x.addRemote('origin');
  gitc(demo, 'branch', '-u', `origin/${h.main}`);
  const other = path.join(h.fixture, 'other');
  gitc(h.fixture, 'clone', '-q', origin, other);
  fs.writeFileSync(path.join(other, 'remote.txt'), 'r\n');
  gitc(other, 'add', '.');
  gitc(other, 'commit', '-qm', 'From the remote');
  gitc(other, 'push', '-q', 'origin', `HEAD:${h.main}`);
  gitc(demo, 'fetch', '-q', 'origin');
  gitc(demo, 'stash', 'push', '-q', '-u');
  await h.refreshNow();
  const badge = `$all('.ref-track').find((t) => t.title.includes('behind'))`;
  await waitFor(badge, 'behind badge');
  await run(`${badge}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await h.until(() => x.subjects(1) === 'From the remote', 'pulled');
});

test('older commits load as the graph scrolls to its end', async () => {
  // 600 more commits, written at once: each continues the branch.
  const lines = [];
  for (let i = 0; i < 600; i++)
    lines.push(
      'commit refs/heads/long',
      `committer A <a@b.c> ${1_700_000_000 + i} +0000`,
      `data ${`Long ${i}`.length}`,
      `Long ${i}`,
      ...(i ? [] : [`from ${x.sha('HEAD')}`]),
      '',
    );
  execFileSync('git', ['fast-import', '--quiet'], { cwd: demo, input: lines.join('\n') });
  gitc(demo, 'switch', '-q', 'long');
  await h.openPrefs('General');
  const initial = `document.querySelector('[data-test=initial-commits]')`;
  await waitFor(initial, 'commit count setting');
  // The box saves when it loses focus (React's onBlur listens for focusout).
  await run(`const i = ${initial}; $type(i, '500'); i.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`);
  await run(`$click('.pref-exit')`);
  await waitFor(`!document.querySelector('.prefs')`, 'preferences closed');
  await h.refreshNow();
  // The graph is 30px a commit. Wait for the first 500 of the long branch, not
  // the graph from before the switch: scrolling only loads more once the limit
  // is reached.
  const height = `(document.querySelector('.graph-scroll > div')?.offsetHeight ?? 0)`;
  await waitFor(`${height} >= 500 * 30 && ${height} < 600 * 30`, 'the first 500 commits');
  // Scrolled to the end, older commits load. A scroll during a refresh is
  // ignored, so scroll again until they do.
  await h.clickUntil(
    `const g = document.querySelector('.graph-scroll'); g.scrollTop = g.scrollHeight; g.dispatchEvent(new Event('scroll'))`,
    `${height} >= 600 * 30`,
    'more commits loaded',
  );
});
