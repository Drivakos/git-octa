// A large Inline View and a panel that fails to load.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, until, waitFor, shot, errors } = h;
const { menuItem, closeMenu, refreshNow } = h;
let demo;
test.beforeAll(() => ({ demo } = h));

test('a 3,000-line Inline View draws the first rows at once and the rest as they scroll into view', async () => {
  // A long file's Inline View draws its rows a block at a time: the first ones
  // at once, the rest as they scroll near.
  {
    const long = path.join(demo, 'long.txt');
    fs.writeFileSync(long, Array.from({ length: 3000 }, (_, i) => `row ${i + 1}\n`).join(''));
    gitc(demo, 'add', 'long.txt');
    gitc(demo, 'commit', '-qm', 'Add long.txt');
    fs.writeFileSync(long, fs.readFileSync(long, 'utf8').replace('row 2990\n', 'row 2990 changed\n'));
    await refreshNow();
    await run(`$click('.graph-row.wip')`).catch(() => {});
    await waitFor(`$t('.file-row', 'long.txt')`, 'long.txt listed');
    await h.clickUntil(
      `$click('.file-row', 'long.txt')`,
      `document.querySelector('.view-btn[title="Hunk View"]')`,
      'diff open',
    );
    await run(`document.querySelector('.view-btn[title="Hunk View"]').click()`);
    await waitFor(`$t('.diff-table', 'row 2990 changed')`, 'hunk view');
    await run(`document.querySelector('.view-btn[title="Inline View"]').click()`);
    await waitFor(
      `$t('.diff-table', 'row 1') && document.querySelector('.diff-hold') && $all('.diff-table tr').length < 1000`,
      'first blocks drawn, the rest held',
    );
    await run(`$t('.diff-table', 'row 1').closest('.diff-body').scrollTop = 1e7`);
    await waitFor(
      `$t('.diff-table tr.add', 'row 2990 changed') && $t('.diff-table', 'row 3000')`,
      'end drawn on scroll',
    );
    await run(`document.querySelector('.view-btn[title="Hunk View"]').click()`);
    await run(`document.querySelector('.diff-view .icon-btn[title="Close (Esc)"]').click()`);
    gitc(demo, 'checkout', '--', 'long.txt');
    gitc(demo, 'reset', '-q', '--hard', 'HEAD~1');
    await refreshNow();
  }
});

test('a panel that fails to load shows a message with Close and Reload Window instead of emptying the window', async () => {
  // A panel whose code fails to load shows a message with Close in its place,
  // and the rest of the window keeps working. This suite never opens the pull
  // request panels, so their chunk is hidden from dist/ until they're asked
  // for. (A packaged build reads dist/ from its app.asar: skipped there.)
  if (!process.env.GITOCTA_APP_BIN) {
    const assets = path.join(import.meta.dirname, '..', '..', 'dist', 'assets');
    const chunk = path.join(
      assets,
      fs.readdirSync(assets).find((f) => /^HostingPanels-.*\.js$/.test(f)),
    );
    gitc(demo, 'remote', 'add', 'gh', 'https://github.com/ada/demo.git');
    const branch = gitc(demo, 'branch', '--show-current');
    fs.renameSync(chunk, `${chunk}.hidden`);
    const before = errors.length;
    try {
      await refreshNow();
      const item = `$all('.side-item').find((e) => e.title?.split(' ')[0] === ${JSON.stringify(branch)})`;
      await waitFor(item, 'current branch in the left panel');
      // The branch menu offers a pull request once the hosted remote is listed.
      const start = menuItem(`Start a pull request from ${branch}`);
      await until(async () => {
        await run(`$ctx(${item})`);
        if (await run(`return !!${start}`)) return true;
        await closeMenu();
        return false;
      }, '"Start a pull request" in the branch menu');
      await run(`${start}.click()`);
      await waitFor(`$t('.error-panel h3', "Git Octa couldn't show the new pull request")`, 'error panel');
      await shot('b99-error-panel');
      await run(`$click('.error-panel button', 'Close')`);
      await waitFor(
        `!document.querySelector('.error-panel') && $all('.graph-scroll .graph-row').length`,
        'panel closed',
      );
      // Asked again, it fails again until the window reloads, which loads it.
      await run(`$ctx(${item})`);
      await run(`${start}.click()`);
      await waitFor(`$t('.error-panel h3', "Git Octa couldn't show the new pull request")`, 'error panel again');
    } finally {
      fs.renameSync(`${chunk}.hidden`, chunk);
    }
    const loaded = await run(`return performance.timeOrigin`);
    await h.clickToReload(`$click('.error-panel button', 'Reload Window')`);
    // The page's helpers went with the reload: plain DOM from here.
    await waitFor(
      `performance.timeOrigin !== ${loaded} && document.querySelector('.graph-scroll .graph-row') && !document.querySelector('.error-panel')`,
      'window reloaded',
    );
    gitc(demo, 'remote', 'remove', 'gh');
    // The failed load and the boundary's own report are expected here.
    const expected = /HostingPanels|couldn't show|dynamically imported|Failed to load/i;
    errors.splice(before, Infinity, ...errors.slice(before).filter((e) => !expected.test(e)));
  }
});
