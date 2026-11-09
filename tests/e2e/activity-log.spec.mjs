// Status bar ▸ Activity Log: copying what it lists, and the Agents tab: empty
// at first, then only reads (hidden until asked for), then a step from an
// earlier day with the commands it ran.
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp } from './harness.mjs';
import { actionHelpers } from './action-helpers.mjs';

const h = useApp();
const { run, waitFor } = h;
const x = actionHelpers(h);
const { check } = x;
const record = (entry) =>
  h.mainEval(`(() => {
    const req = process.mainModule.require('module').createRequire(${JSON.stringify(path.resolve(import.meta.dirname, '../../electron/main.js'))});
    req('./agent-log').record(req('electron').app.getPath('userData'), ${JSON.stringify(entry)});
  })()`);
const copy = async () => {
  const before = (await x.copied()).length;
  await run(`$click('.modal button, .activity-log button', 'Copy')`);
  await h.until(async () => (await x.copied()).length > before, 'copied');
  return (await x.copied()).at(-1);
};

test('Activity Log: the commands copied as text; the Agents tab empty, only reads, then a step from another day', async () => {
  await x.recordClipboard();
  await run(`$click('.statusbar .sb-btn[aria-label="Activity Log"]')`);
  await waitFor(`document.querySelector('.activity-reads input')`, 'Activity Log open');
  await run(`const c = document.querySelector('.activity-reads input'); if (!c.checked) c.click()`);
  await waitFor(`document.querySelector('.activity-row')`, 'activity listed');
  check(/: (finished|failed|running)/.test(await copy()), 'commands as text');

  await run(`document.querySelector('[data-test=activity-agents]').click()`);
  // Read-only steps hidden, as they are at first.
  await run(`const c = document.querySelector('.activity-reads input'); if (c.checked) c.click()`);
  await waitFor(`$t('.activity-empty', 'No coding agent has used Git Octa yet.')`, 'no agent yet');
  const base = { agent: 'claude', repo: h.demo, ms: 1200, error: null };
  await record({ ...base, time: Date.now(), tool: 'status', title: 'Status', read: true, commands: [] });
  await waitFor(`$t('.activity-empty', 'Coding agents have only read so far.')`, 'only reads');
  const yesterday = Date.now() - 36 * 3600 * 1000;
  await record({
    ...base,
    time: yesterday,
    tool: 'commit',
    title: 'Commit',
    read: false,
    error: 'nothing to commit\nworking tree clean',
    commands: [
      { text: 'git status', read: true },
      { text: 'git commit -m x', read: false, error: 'exit 1' },
    ],
  });
  await waitFor(`$t('.activity-row', 'Commit')`, 'the step listed');
  const text = await copy();
  // Another day's step says which day.
  check(!text.startsWith(new Date().toLocaleTimeString().slice(0, 2)) && /^\S+ \S+ \d/.test(text), `dated: ${text}`);
  check(text.includes('claude: Commit: failed (1.2s)'), text);
  check(text.includes('\n    git commit -m x: failed') && !text.includes('git status'), text);
  await run(`$click('.activity-log button, .modal button', 'Close')`);
});
