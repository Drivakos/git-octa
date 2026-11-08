// The first start: the dashboard, the layout of an open repository, Copy context for AI chat.
import { test } from '@playwright/test';
import { useApp } from './harness.mjs';

const h = useApp({ open: false });
const { run, waitFor, shot, mainEval } = h;
let main;
test.beforeAll(() => ({ main } = h));
let g, context;

test('starts on the dashboard: recent repos with branch and WIP summary, star to favorite, Fetch all', async () => {
  // Preferences > Integrations > one host's page.
  // The main process, through the inspector run-ui.mjs starts it with: answers
  // native dialogs, which the page can't reach.
  // The next question box (showMessageBox) gets button `response`; its options
  // are kept for questionAsked().
  // The next Open dialog picks `file`.
  await waitFor(`$t('.recent-open', 'demo')`, 'new tab with recent repo');
  await waitFor(
    `$t('.dash-repo', 'demo')?.querySelector('.dash-chip')?.textContent.includes(${JSON.stringify(main)}) && $t('.dash-repo', 'demo').querySelector('.dash-chip.wip')`,
    'repository summary on the dashboard',
  );
  await run(`$t('.dash-repo', 'demo').querySelector('.star').click()`);
  await waitFor(`$t('.dash-group h3', 'Favorite') && !$t('.dash-group h3', 'Recent')`, 'starred into Favorite');
  await run(`$click('.dash-actions button', 'Fetch all')`);
  await waitFor(`$t('.toast, .sb-note', 'Fetched 1 repository')`, 'fetch all');
  await shot('01-new-tab');
});

test('layout: tab "…", repository/branch pickers, toolbar […], labels […] with … connectors, WIP …, …', async () => {
  await run(`$click('.recent-open', 'demo')`);
  await waitFor(`$all('.graph-scroll .graph-row').length >= 9`, 'graph rows');
  await waitFor(`!document.querySelector('[aria-label="Checking for conflicts"]')`, 'conflict check answered');
  await shot('02-graph');
  g = await run(`return {
    tab: document.querySelector('.tab.active .tab-name')?.textContent,
    repo: $all('.tb-big')[0]?.textContent, branch: $all('.tb-big')[1]?.textContent,
    wip: !!document.querySelector('.graph-row.wip'), wipCounts: document.querySelector('.wip-counts')?.textContent,
    labels: $all('.ref-label .ref-name').map((e) => e.textContent), lines: $all('.ref-line').length,
    unstaged: $t('.group-toggle', 'Unstaged')?.textContent, desc: $all('.msg-desc').length, tools: $all('.tool-label').map((e) => e.textContent).join(','),
    viewing: document.querySelector('.viewing')?.textContent }`);
  if (
    g.tab !== 'demo' ||
    g.repo !== 'demo' ||
    g.branch !== main ||
    !g.wip ||
    !g.labels.includes(main) ||
    (!g.labels.includes('v1.0') && !g.labels.length) ||
    g.lines < 3 ||
    g.unstaged !== 'Unstaged (2)' ||
    g.tools !== 'Undo,Redo,Pull,Push,Branch,Stash,Pop,Terminal,Search'
  )
    throw new Error(JSON.stringify(g));
});

test('Copy context for AI chat: branch, recent commits, the uncommitted diff and new files by name', async () => {
  // Copy context for AI chat, from the uncommitted changes row's menu. The copy
  // is caught in the main process, so the tests leave the system clipboard alone.
  await mainEval(`(() => {
    const { clipboard } = process.mainModule.require('electron');
    const real = clipboard.writeText;
    clipboard.writeText = (text) => {
      clipboard.writeText = real;
      globalThis.__copied = text;
    };
  })()`);
  await run(`$ctx(document.querySelector('.graph-row.wip'))`);
  await waitFor(`$t('.context-menu .menu-item', 'Copy context for AI chat')`, 'uncommitted changes menu');
  await run(`$click('.context-menu .menu-item', 'Copy context for AI chat')`);
  await waitFor(`$t('.toast', 'Copied the branch and its changes')`, 'context copied');
  context = await mainEval('globalThis.__copied');
  for (const part of [
    '# demo',
    `Branch: ${main} (not pushed)`,
    '## Recent commits',
    "Merge branch 'feature/login'",
    '0 staged, 1 unstaged, 1 untracked',
    '- notes.txt',
    '+line 3 EDITED',
  ])
    if (!context.includes(part)) throw new Error(`copied context lacks ${part}:\n${context}`);
  if (context.includes('untracked\n```')) throw new Error('copied an untracked file’s contents');
});
