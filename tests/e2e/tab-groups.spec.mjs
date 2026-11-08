// Tab groups.
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, shot } = h;
const launch = (...args) => h.launch(...args);
let fixture;
test.beforeAll(() => ({ fixture } = h));
let savedTabs, tabsInGroup;

// A second repository open in a tab: a clone of the private remote.
test.beforeAll(async () => {
  const clonePath = path.join(fixture, 'private-clone');
  gitc(fixture, 'clone', '-q', path.join(fixture, 'private.git'), clonePath);
  launch(clonePath);
  await waitFor(`$t('.tab.active', 'private-clone')`, 'second tab');
  await run(`$click('.tab', 'demo')`);
  await waitFor(`$t('.tab.active', 'demo') && $all('.graph-scroll .graph-row').length >= 9`, 'back on demo');
});

test('tab groups: Add tab to new group opens the editor (name, colour), Add tab to group › Work, saved with the tabs, the label collapses and expands the group, Ungroup; a tab dropped on the middle of another groups them', async () => {
  // tab groups: group a tab, name and colour it, add another tab, collapse, ungroup
  await run(`$ctx($t('.tab', 'demo')); return true`);
  await run(`$click('.context-menu .menu-item', 'Add tab to new group')`);
  await waitFor(
    `document.activeElement?.dataset.test === 'tab-group-name' && document.querySelector('.tab-group .tab-group-label.empty')`,
    'group editor opens on the new group',
  );
  await run(
    `$type('[data-test=tab-group-name]', 'Work'); $click('.tab-group-swatch[title=Green]'); $enter(document.querySelector('[data-test=tab-group-name]'))`,
  );
  await waitFor(
    `!document.querySelector('.context-menu') && $t('.tab-group-label', 'Work') && $t('.tab.grouped', 'demo')?.style.getPropertyValue('--group-color') === 'var(--group-green)'`,
    'named green group',
  );
  await run(`$ctx($t('.tab', 'private-clone')); return true`);
  await run(`$click('.context-menu .menu-item', 'Add tab to group')`);
  await run(`$click('.context-menu.nested .menu-item', 'Work')`);
  await waitFor(`$all('.tab.grouped').length === 2`, 'second tab joins the group');
  await waitFor(`JSON.stringify((await window.octa.uiPrefs()).data.tabs?.tabGroups) === '[0,0]'`, 'tab groups saved');
  savedTabs = await run(`return (await window.octa.uiPrefs()).data.tabs`);
  if (
    JSON.stringify(savedTabs.groups) !== JSON.stringify([{ title: 'Work', color: 'green', collapsed: false }]) ||
    JSON.stringify(savedTabs.tabGroups) !== '[0,0]'
  )
    throw new Error('tab groups not saved: ' + JSON.stringify(savedTabs));
  await shot('11b-tab-group');
  // Collapsing hides the group's tabs; with no other tab, a new one opens.
  tabsInGroup = await run(`return $all('.tab').length`);
  await run(`$click('.tab-group')`);
  await waitFor(
    `document.querySelector('.tab-group.collapsed .tab-group-count')?.textContent === '2' && !document.querySelector('.tab.grouped') && document.querySelector('.tab.active .tab-name')?.textContent === 'New tab'`,
    'collapsed group',
  );
  await run(`$click('.tab-group')`);
  await waitFor(`$all('.tab.grouped').length === 2`, 'expanded group');
  await run(`$all('.tab').find((t) => !t.classList.contains('grouped')).querySelector('.tab-close').click()`);
  await waitFor(`$all('.tab').length === ${tabsInGroup}`, 'new tab closed');
  await run(`$ctx(document.querySelector('.tab-group')); return true`);
  await run(`$click('.context-menu .menu-item', 'Ungroup')`);
  await waitFor(`!document.querySelector('.tab-group') && !document.querySelector('.tab.grouped')`, 'ungrouped');
  // Dragging a tab onto the middle of another groups the two.
  await run(`
    window.$drag = (type, el) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: window.$dt, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); };
    window.$dt = new DataTransfer();
    $drag('dragstart', $t('.tab', 'private-clone'));
    return true;
  `);
  await run(`$drag('dragover', $t('.tab', 'demo')); return true`);
  await waitFor(`$t('.tab', 'demo').classList.contains('drop-into')`, 'middle of a tab shows the group drop');
  await run(`$drag('drop', $t('.tab', 'demo')); return true`);
  await waitFor(
    `$all('.tab.grouped').length === 2 && document.activeElement?.dataset.test === 'tab-group-name'`,
    'drop groups the two tabs and opens the editor',
  );
  await key('Escape');
  await run(`$ctx(document.querySelector('.tab-group')); return true`);
  await run(`$click('.context-menu .menu-item', 'Ungroup')`);
  await waitFor(`!document.querySelector('.tab-group')`, 'ungrouped again');
  await run(`$click('.tab', 'demo')`);
  await waitFor(`$all('.tb-big')[0]?.textContent === 'demo'`, 'demo active again');
});
