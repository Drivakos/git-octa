// Tabs: drag and drop (reorder, into and out of a group, a whole group), the
// group menu and the tab menu.
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, clickMenu } = h;
let fixture;
const names = `$all('.tab .tab-name').map((e) => e.textContent).join(',')`;
const grouped = `$all('.tab.grouped .tab-name').map((e) => e.textContent).join(',')`;
const tab = (name) => `$all('.tab').find((t) => t.querySelector('.tab-name').textContent === ${JSON.stringify(name)})`;

// Drags `from` (a page expression) onto `to` at `x` (0 left edge … 1 right edge) and drops it.
const drag = async (from, to, x = 0.5) => {
  await run(`
    window.$dt = new DataTransfer();
    window.$drag = (type, el, x) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: window.$dt, clientX: r.left + r.width * x, clientY: r.top + r.height / 2 })); };
    $drag('dragstart', ${from}, 0.5);
    return true;
  `);
  await run(`$drag('dragover', ${to}, ${x}); return true`);
  // The drop lands where the last dragover showed it would.
  await waitFor(`[...${to}.classList].some((c) => c.startsWith('drop-'))`, 'drop target shown');
  await run(`$drag('drop', ${to}, ${x}); $drag('dragend', ${from}, 0.5); return true`);
};

test.beforeAll(async () => {
  ({ fixture } = h);
  for (const n of ['r2', 'r3']) {
    gitc(fixture, 'clone', '-q', path.join(fixture, 'private.git'), path.join(fixture, n));
    h.launch(path.join(fixture, n));
    await waitFor(`$t('.tab.active', '${n}')`, `${n} open`);
  }
  await waitFor(`${names} === 'demo,r2,r3'`, 'three tabs');
  // Copies are recorded, not put on the system clipboard other test runs share.
  await h.app.evaluate(({ clipboard }) => {
    globalThis.copied = [];
    clipboard.writeText = (t) => void globalThis.copied.push(t);
  });
});

test('drag a tab: its left edge places it before, its right edge after, past the last tab to the end', async () => {
  await run(`
    window.$dt = new DataTransfer();
    window.$drag = (type, el, x) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: window.$dt, clientX: r.left + r.width * x, clientY: r.top + r.height / 2 })); };
    $drag('dragstart', ${tab('r3')}, 0.5);
    return true;
  `);
  await waitFor(`${tab('r3')}.classList.contains('dragging')`, 'dragged tab marked');
  await run(`$drag('dragover', ${tab('demo')}, 0.1); return true`);
  await waitFor(`${tab('demo')}.classList.contains('drop-before')`, 'left edge shows before');
  await run(`$drag('dragover', ${tab('demo')}, 0.9); return true`);
  await waitFor(`${tab('demo')}.classList.contains('drop-after')`, 'right edge shows after');
  await run(`$drag('dragover', ${tab('demo')}, 0.1); return true`);
  await waitFor(`${tab('demo')}.classList.contains('drop-before')`, 'before again');
  await run(`$drag('drop', ${tab('demo')}, 0.1); $drag('dragend', ${tab('r3')}, 0.5); return true`);
  await waitFor(`${names} === 'r3,demo,r2' && !document.querySelector('.tab.dragging')`, 'r3 before demo');
  await drag(tab('r3'), tab('demo'), 0.9);
  await waitFor(`${names} === 'demo,r3,r2'`, 'r3 after demo');
  await drag(tab('r3'), `document.querySelector('.tabs > .tab-icon-btn')`, 0.5);
  await waitFor(`${names} === 'demo,r2,r3'`, 'r3 at the end');
  await waitFor(`$t('.tab.active', 'r3') && $all('.tb-big')[0]?.textContent === 'r3'`, 'dragging keeps the active tab');
});

test('drag a tab onto a group label to join it and out of the group onto another tab; drag the group label to move the whole group', async () => {
  await run(`$ctx(${tab('demo')}); return true`);
  await clickMenu('Add tab to new group');
  await waitFor(`document.activeElement?.dataset.test === 'tab-group-name'`, 'group editor');
  await run(`$type('[data-test=tab-group-name]', 'G1'); $enter(document.querySelector('[data-test=tab-group-name]'))`);
  await waitFor(
    `$t('.tab-group-label', 'G1') && ${grouped} === 'demo' && !document.querySelector('.context-menu')`,
    'G1',
  );
  // r3 dropped on the group's label joins it.
  await drag(tab('r3'), `document.querySelector('.tab-group')`);
  await waitFor(`${grouped} === 'demo,r3' && ${names} === 'demo,r3,r2'`, 'r3 joins G1');
  // Dropped on the edge of a tab outside the group, it leaves the group.
  await drag(tab('r3'), tab('r2'), 0.9);
  await waitFor(`${grouped} === 'demo' && ${names} === 'demo,r2,r3'`, 'r3 leaves G1');
  // The label carries the whole group: after r3, then before r2, then to the end.
  await drag(tab('r3'), `document.querySelector('.tab-group')`);
  await waitFor(`${grouped} === 'demo,r3'`, 'r3 in G1 again');
  await drag(`document.querySelector('.tab-group')`, tab('r2'), 0.9);
  await waitFor(`${names} === 'r2,demo,r3' && ${grouped} === 'demo,r3'`, 'group after r2');
  await drag(`document.querySelector('.tab-group')`, tab('r2'), 0.1);
  await waitFor(`${names} === 'demo,r3,r2'`, 'group before r2');
  await drag(`document.querySelector('.tab-group')`, `document.querySelector('.tabs > .tab-icon-btn')`);
  await waitFor(`${names} === 'r2,demo,r3' && ${grouped} === 'demo,r3'`, 'group at the end');
  await waitFor(
    `JSON.stringify((await window.octa.uiPrefs()).data.tabs?.tabGroups) === '[null,0,0]'`,
    'the new order is saved',
  );
});

test('group menu: New tab in group, Collapse and Expand group; tab menu: Remove from group, Add tab to group › New group, Close group', async () => {
  const groupMenu = async (title) => {
    await run(`$ctx($all('.tab-group').find((g) => g.textContent.includes(${JSON.stringify(title)}))); return true`);
    await waitFor(`document.querySelector('.tab-group-editor')`, 'group menu');
  };
  await groupMenu('G1');
  await clickMenu('New tab in group');
  await waitFor(`${grouped} === 'demo,r3,New tab' && $t('.tab.active', 'New tab')`, 'new tab in G1');
  await groupMenu('G1');
  await clickMenu('Collapse group');
  await waitFor(
    `document.querySelector('.tab-group.collapsed .tab-group-count')?.textContent === '3'`,
    'collapsed, counting its tabs',
  );
  await groupMenu('G1');
  await clickMenu('Expand group');
  await waitFor(`!document.querySelector('.tab-group.collapsed') && ${grouped} === 'demo,r3,New tab'`, 'expanded');
  await run(`$ctx(${tab('New tab')}); return true`);
  await clickMenu('Remove from group');
  await waitFor(`${grouped} === 'demo,r3' && ${tab('New tab')}`, 'removed from G1');
  await run(`$ctx(${tab('New tab')}); return true`);
  await clickMenu('Close tab');
  await waitFor(`!${tab('New tab')} && ${names} === 'r2,demo,r3'`, 'tab closed');
  // A second group from the tab menu's submenu.
  await run(`$ctx(${tab('r2')}); return true`);
  await clickMenu('Add tab to group');
  await waitFor(`$t('.context-menu.nested .menu-item', 'G1')`, 'groups submenu');
  await run(`$click('.context-menu.nested .menu-item', 'New group')`);
  await waitFor(`document.activeElement?.dataset.test === 'tab-group-name'`, 'new group editor');
  await run(`$type('[data-test=tab-group-name]', 'G2'); $enter(document.querySelector('[data-test=tab-group-name]'))`);
  await waitFor(`$t('.tab-group-label', 'G2') && $all('.tab-group').length === 2`, 'G2');
  await groupMenu('G2');
  await clickMenu('Close group');
  await waitFor(`!${tab('r2')} && $all('.tab-group').length === 1 && ${names} === 'demo,r3'`, 'G2 and its tab closed');
  await key('T', { ctrl: true, shift: true });
  await waitFor(`${tab('r2')}`, 'reopened r2');
});

test('tab menu: Copy repository path, Close tabs to the right, Close tab', async () => {
  await run(`$ctx(${tab('r3')}); return true`);
  await clickMenu('Copy repository path');
  await h.until(
    async () => (await h.app.evaluate(() => globalThis.copied)).includes(path.join(fixture, 'r3')),
    'r3 path copied',
  );
  await waitFor(`${names} === 'demo,r3,r2'`, 'three tabs');
  await run(`$ctx(${tab('demo')}); return true`);
  await clickMenu('Close tabs to the right');
  await waitFor(`${names} === 'demo' && $t('.tab.active', 'demo')`, 'tabs to the right closed');
  await run(`$ctx(${tab('demo')}); return true`);
  await waitFor(`${h.menuItem('Close tabs to the right')}?.disabled`, 'nothing to the right of the last tab');
  await clickMenu('Close tab');
  await waitFor(`${names} === 'New tab' && $t('.recent-open', 'demo')`, 'last tab closed, dashboard shown');
});
