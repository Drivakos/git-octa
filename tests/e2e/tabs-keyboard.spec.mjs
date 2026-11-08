// Tabs and keyboard shortcuts.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, until, waitFor, key } = h;
const { keyX, menuItem, clickMenu, prompt, refreshNow } = h;
let demo;
test.beforeAll(() => ({ demo } = h));

test('tabs: Close other tabs / Close tabs to the right, Rename tab (repository alias), tabs list (Ctrl+Shift+A)', async () => {
  // --- tabs ------------------------------------------------------------------------
  await key('t', { ctrl: true });
  await waitFor(`$all('.tab').length === 2`, 'second tab');
  await run(`$ctx($all('.tab')[0])`);
  await waitFor(`${menuItem('Close tabs to the right')} && ${menuItem('Reopen Closed Tab')}`, 'tab menu');
  await clickMenu('Close other tabs');
  await waitFor(
    `$all('.tab').length === 1 && document.querySelector('.tab.active .tab-name')?.textContent === 'demo'`,
    'other tabs closed',
  );
  await run(`$ctx($all('.tab')[0])`);
  await clickMenu('Rename tab');
  await prompt(['Demo Alias']);
  await waitFor(`document.querySelector('.tab.active .tab-name')?.textContent === 'Demo Alias'`, 'tab renamed');
  await keyX('A', { ctrl: true, shift: true });
  await waitFor(
    `document.querySelector('.palette-input input')?.placeholder === 'Search Tabs' && $t('.palette-item', 'Demo Alias')`,
    'tabs list',
  );
  await run(
    `document.querySelector('.palette-input input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
  );
  await waitFor(`!document.querySelector('.palette')`, 'palette closed');
  await run(`$ctx($all('.tab')[0])`);
  await clickMenu('Rename tab');
  await prompt(['']);
  await waitFor(`document.querySelector('.tab.active .tab-name')?.textContent === 'demo'`, 'alias cleared');
});

test('keyboard: Ctrl+K details panel, Ctrl+Home / Ctrl+End, Shift+Up / Down along the line, S / U stage and unstage the open file, Ctrl+Shift+Enter stages all and commits', async () => {
  // --- keyboard ----------------------------------------------------------------------
  await run(`document.activeElement?.blur()`);
  await keyX('k', { ctrl: true });
  await waitFor(`document.querySelector('.main.no-details')`, 'details panel hidden');
  await keyX('k', { ctrl: true });
  await waitFor(`!document.querySelector('.main.no-details')`, 'details panel back');
  // Press again until it sticks: the first press right after the details panel
  // comes back can lose its selection (seen on macOS).
  await until(async () => {
    if (await run(`return !!$t('.commit-subject', 'Commit number 1')`)) return true;
    await keyX('End', { ctrl: true });
    return false;
  }, 'Ctrl+End selects the last commit');
  await keyX('ArrowUp', { shift: true });
  await waitFor(`$t('.commit-subject', 'Commit number 2')`, 'Shift+Up selects the child');
  await keyX('ArrowDown', { shift: true });
  await waitFor(`$t('.commit-subject', 'Commit number 1')`, 'Shift+Down selects the parent');
  await keyX('Home', { ctrl: true });
  await waitFor(
    `!document.querySelector('.commit-subject') && document.querySelector('.wip-panel')`,
    'Ctrl+Home selects the WIP row',
  );
  fs.writeFileSync(path.join(demo, 'skey.txt'), 's\n');
  await refreshNow();
  await waitFor(`$t('.file-row', 'skey.txt')`, 'skey listed');
  await h.clickUntil(`$click('.file-row', 'skey.txt')`, `document.querySelector('.diff-view')`, 'diff open');
  await run(`document.activeElement?.blur()`);
  await keyX('s');
  await waitFor(`$t('.group-head', 'Staged (1)')`, 'S stages the open file');
  await h.clickUntil(`$click('.file-row', 'skey.txt')`, `$t('.diff-view .pill', 'Staged')`, 'staged diff open');
  await run(`document.activeElement?.blur()`);
  await keyX('u');
  await waitFor(`$t('.group-head', 'Staged (0)')`, 'U unstages it');
  await run(`document.querySelector('.diff-view .icon-btn[title="Close (Esc)"]')?.click()`);
  await run(`$type('.summary', 'Commit everything at once')`);
  await run(
    `document.querySelector('.summary').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true, bubbles: true }))`,
  );
  await waitFor(
    `$all('.graph-scroll .msg-text')[0]?.textContent === 'Commit everything at once'`,
    'stage all and commit',
  );
  if (gitc(demo, 'status', '--porcelain'))
    throw new Error('everything should be committed: ' + gitc(demo, 'status', '--porcelain'));
});
