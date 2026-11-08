// The dashboard: row menus, bulk actions, groups and search.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from '@playwright/test';
import { useApp } from './harness.mjs';

const h = useApp({ open: false });
const { run, waitFor, key, shot } = h;
const { keyX, menuItem, closeMenu, rowOf } = h;
let fixture, demo;
test.beforeAll(() => ({ fixture, demo } = h));
let demo2, demoRow, favKey, searchKeyDown, activeRepo;

test('dashboard: row menu, check boxes with bulk actions, WIP summary toggle, collapsible groups, Ctrl+Alt+1 opens favorite 1', async () => {
  // Everyday basics: tags, remotes, files, folders, search and more.
  // Run: node tests/run-ui.mjs basics.e2e.mjs

  // --- dashboard ---------------------------------------------------------------
  // A second repository in Recent, for the search below (the list is reloaded
  // once a repository is opened).
  demo2 = path.join(fixture, 'demo-two');
  // By its path: "demo" is also part of "demo-two".
  demoRow = `document.querySelector(${JSON.stringify(`.dash-repo[data-path="${demo}"]`)})`;
  execFileSync('git', ['init', '-q', '-b', 'main', demo2]);
  await run(`await window.octa.openRepo(${JSON.stringify(demo2)})`);
  await waitFor(`${demoRow}?.querySelector('.dash-chip.wip')`, 'dashboard with WIP summary');
  await run(`$ctx(${demoRow})`);
  await waitFor(
    `${menuItem('Open in a new tab')} && ${menuItem('Fetch repository')} && ${menuItem('Open in terminal')} && ${menuItem('Remove repository')}`,
    'repository row menu',
  );
  await closeMenu();
  await run(`${demoRow}.querySelector('.dash-check').click()`);
  await waitFor(
    `$t('.dash-actions button', 'Fetch 1 repository') && $t('.dash-actions button', 'Open 1 repository')`,
    'bulk actions for the checked repository',
  );
  await run(`${demoRow}.querySelector('.dash-check').click()`);
  await run(`$t('.dash-options label', 'Change counts').querySelector('input').click()`);
  await waitFor(`!${demoRow}.querySelector('.dash-chip.wip')`, 'WIP summary off');
  await run(`$t('.dash-options label', 'Change counts').querySelector('input').click()`);
  await run(`${demoRow}.querySelector('.star').click()`);
  // macOS shows its own symbols (⌥⌘), the others Ctrl+Alt.
  favKey = process.platform === 'darwin' ? '⌥⌘1' : 'Ctrl+Alt+1';
  await waitFor(`${demoRow}?.querySelector('.dash-fav-key')?.textContent === '${favKey}'`, 'favorite shortcut shown');
  await run(`$t('.dash-group h3', 'Favorite').click()`);
  await waitFor(`!${demoRow}`, 'group collapsed');
  await run(`$t('.dash-group h3', 'Favorite').click()`);
  await shot('b01-dashboard');
  await keyX('1', { ctrl: true, alt: true, code: 'Digit1' });
  await waitFor(
    `$all('.graph-scroll .graph-row').length >= 9 && document.querySelector('.tab.active .tab-name')?.textContent === 'demo'`,
    'Ctrl+Alt+1 opens the favorite',
  );
});

test('dashboard search: always shown and focused, ↑/↓ move through the results (wrapping), Enter opens the picked repository', async () => {
  // The search box is always shown; ↑/↓ move through the results, Enter opens one.
  searchKeyDown = (k) =>
    run(
      `document.querySelector('.dash-search input').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true }))`,
    );
  activeRepo = `document.querySelector('.dash-repo.active')?.dataset.path`;
  await key('t', { ctrl: true });
  await waitFor(
    `document.activeElement === document.querySelector('.dash-search input') && $t('.dash-repo', 'demo-two')`,
    'search box focused on the new tab',
  );
  await run(`$type('.dash-search input', 'demo')`);
  await waitFor(
    `$all('.dash-repo').length === 2 && ${activeRepo} === ${JSON.stringify(demo)}`,
    'two results, the first picked',
  );
  await searchKeyDown('ArrowDown');
  await waitFor(`${activeRepo} === ${JSON.stringify(demo2)}`, '↓ picks the second result');
  await searchKeyDown('ArrowDown');
  await waitFor(`${activeRepo} === ${JSON.stringify(demo)}`, '↓ wraps to the first result');
  await searchKeyDown('ArrowUp');
  await waitFor(`${activeRepo} === ${JSON.stringify(demo2)}`, '↑ wraps to the last result');
  await run(`$type('.dash-search input', 'two')`);
  await waitFor(
    `$all('.dash-repo').length === 1 && ${activeRepo} === ${JSON.stringify(demo2)}`,
    'narrowed to one result',
  );
  await searchKeyDown('Enter');
  await waitFor(
    `document.querySelector('.tab.active .tab-name')?.textContent === 'demo-two'`,
    'Enter opens the picked repository',
  );
  await key('w', { ctrl: true });
  await waitFor(
    `$all('.tab').length === 1 && document.querySelector('.tab.active .tab-name')?.textContent === 'demo' && ${rowOf('Commit number 3')}`,
    'back to demo',
  );
});
