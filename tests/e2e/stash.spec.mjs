// Naming and stashing the WIP from the graph, rewording a stash.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, shot } = h;
let demo;
test.beforeAll(() => ({ demo } = h));

test("clicking a stash's message rewords it, and it stays at stash@{1}", async () => {
  // Name the WIP on the graph's "Work in progress" row, then stash it in one click
  {
    const branchNow = gitc(demo, 'branch', '--show-current');
    fs.writeFileSync(path.join(demo, 'wip-name.txt'), 'named work\n');
    await run(`$click('.graph-row.wip')`).catch(() => {});
    await waitFor(`document.querySelector('.wip-input') && $t('.file-row', 'wip-name.txt')`, 'WIP row with an input');
    await run(`$type('.wip-input', 'Spike: new parser')`);
    await waitFor(`document.querySelector('.summary').value === 'Spike: new parser'`, 'WIP name is the commit summary');
    await run(`$type('.message-box textarea', 'Parses the new format.')`);
    await shot('23-wip-name');
    await run(`$tool('Stash').querySelector('.tool-btn').click()`);
    await waitFor(
      `$t('.toast, .sb-note', 'Stashed "Spike: new parser"') && !document.querySelector('.graph-row.wip')`,
      'stashed under the WIP name',
    );
    if (
      gitc(demo, 'stash', 'list', '-1', '--format=%B') !==
      `On ${branchNow}: Spike: new parser\n\nParses the new format.`
    )
      throw new Error('stash message ' + gitc(demo, 'stash', 'list', '-1', '--format=%B'));
    if (await run(`return !!document.querySelector('.modal')`)) throw new Error('stash asked for a message');
    await waitFor(
      `$t('.side-item', 'Spike: new parser') && !$t('.side-item', 'On ${branchNow}:') && $t('.graph-row.stash', 'Spike: new parser')`,
      'stash shown by its name',
    );
    await run(`$tool('Pop').querySelector('.tool-btn').click()`);
    await waitFor(
      `document.querySelector('.wip-input')?.value === 'Spike: new parser' && document.querySelector('.message-box textarea')?.value === 'Parses the new format.' && $t('.file-row', 'wip-name.txt')`,
      'pop brings the name and description back',
    );
    // With no summary, Stash still doesn't ask: the stash is "WIP on <branch>"
    await run(`$type('.wip-input', ''); $type('.message-box textarea', '')`);
    await run(`$tool('Stash').querySelector('.tool-btn').click()`);
    await waitFor(
      `$t('.toast, .sb-note', 'Stashed "WIP on ${branchNow}"') && $t('.side-item', 'WIP on ${branchNow}')`,
      'unnamed stash',
    );
    if (await run(`return !!document.querySelector('.modal')`)) throw new Error('unnamed stash asked for a message');
    if (gitc(demo, 'stash', 'list', '-1', '--format=%gs') !== `On ${branchNow}: WIP on ${branchNow}`)
      throw new Error('unnamed stash ' + gitc(demo, 'stash', 'list', '-1', '--format=%gs'));
    await run(`$tool('Pop').querySelector('.tool-btn').click()`);
    await waitFor(`$t('.toast, .sb-note', 'Stash popped') && $t('.file-row', 'wip-name.txt')`, 'unnamed stash popped');
    if (await run(`return document.querySelector('.wip-input').value`)) throw new Error('"WIP on" came back as a name');

    // Click a stash's message to reword it; it keeps its place in the list
    await run(`$type('.wip-input', '')`);
    gitc(demo, 'stash', 'push', '-q', '-u', '-m', 'first');
    fs.writeFileSync(path.join(demo, 'second.txt'), 'second\n');
    gitc(demo, 'stash', 'push', '-q', '-u', '-m', 'second');
    await waitFor(`$t('.side-item', 'first')`, 'stashes in the left panel');
    // Stashes sit on the graph too, each on a dotted lane to its base commit
    await waitFor(`$all('.graph-row.stash').length === 2 && $t('.graph-row.stash', 'first')`, 'stashes in the graph');
    await run(`$click('.graph-row.stash', 'second')`);
    await waitFor(`$t('.side-item.selected', 'second')`, 'clicking a stash in the graph selects it');
    await run(`$click('.side-item', 'first')`);
    await waitFor(
      `document.querySelector('.message-box.view.editable')?.title === 'Click to rename this stash'`,
      'editable stash message',
    );
    await run(`document.querySelector('.message-box.view.editable').click()`);
    await waitFor(`document.querySelector('.message-box.editing .summary')`, 'stash message editor');
    await run(
      `$type('.message-box.editing .summary', 'first, renamed'); $click('.reword-actions button', 'Update Message')`,
    );
    await waitFor(
      `$t('.toast, .sb-note', 'Stash message updated') && $t('.side-item.selected', 'first, renamed')`,
      'stash renamed in place',
    );
    const list = gitc(demo, 'stash', 'list', '--format=%gs').split('\n');
    if (list[0] !== `On ${branchNow}: second` || list[1] !== `On ${branchNow}: first, renamed`)
      throw new Error('stash list ' + list);
    gitc(demo, 'stash', 'pop', '-q');
    fs.rmSync(path.join(demo, 'second.txt'));
    gitc(demo, 'stash', 'pop', '-q');
    fs.rmSync(path.join(demo, 'wip-name.txt'));
  }
});
