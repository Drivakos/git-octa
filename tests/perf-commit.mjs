// How Git Octa handles a commit with many files: opening the repository,
// Stage All, committing and selecting the commit, plus the git command alone
// for comparison. Run: npm run perf:commit (PERF_N=20000 for more files),
// which starts the app through tests/run-perf.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const [port, fixture] = process.argv.slice(2);
const N = Number(process.env.PERF_N ?? 5000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page;
for (let i = 0; i < 60 && !page; i++) {
  try {
    page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  } catch {
    // not listening yet
  }
  if (!page) await sleep(500);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id) pending.get(msg.id)?.(msg);
});
const send = (method, params = {}) =>
  new Promise((res) => {
    const i = ++id;
    pending.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const run = async (body) => {
  const r = await send('Runtime.evaluate', {
    expression: `(async () => { ${body} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.result.exceptionDetails)
    throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text);
  return r.result.result.value;
};
const waitFor = async (cond, what, timeout = 120000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await run(`return !!(${cond})`).catch(() => false)) return;
    await sleep(20);
  }
  throw new Error('timeout: ' + what);
};
const timed = async (what, act, cond) => {
  const t = performance.now();
  await act();
  await waitFor(cond, what);
  const ms = Math.round(performance.now() - t);
  const rows = await run(`return document.querySelectorAll('.file-row').length`);
  console.log(`${what.padEnd(34)} ${String(ms).padStart(6)} ms   .file-row in DOM: ${rows}`);
  return ms;
};
await send('Runtime.enable');
await run(`
  window.$all = (s) => [...document.querySelectorAll(s)].filter((e) => !e.closest('[aria-busy="true"]'));
  window.$t = (s, text) => $all(s).find((e) => e.textContent.includes(text));
  window.$type = (el, v) => { if (typeof el === 'string') el = $all(el)[0]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
  document.hasFocus = () => true;
`);
const generate = (dir) => {
  for (let d = 0; d < Math.ceil(N / 100); d++) {
    fs.mkdirSync(path.join(dir, 'gen', `dir${d}`), { recursive: true });
    for (let f = 0; f < 100 && d * 100 + f < N; f++)
      fs.writeFileSync(path.join(dir, 'gen', `dir${d}`, `file${f}.txt`), `file ${d}/${f}\n`);
  }
};
const demo = path.join(fixture, 'demo');
generate(demo);
const total = N + 2; // + app.txt, notes.txt
console.log(`N = ${N} new files (${total} changes)`);
// The same files staged by git alone, in a repository of their own.
const bare = path.join(fixture, 'perf-git');
execFileSync('git', ['init', '-q', bare]);
generate(bare);
const t0 = performance.now();
execFileSync('git', ['add', '-A'], { cwd: bare });
console.log(`git add -A alone                   ${String(Math.round(performance.now() - t0)).padStart(6)} ms`);
await waitFor(`$t('.recent-open', 'demo')`, 'start page');
await timed(
  'open repo → Unstaged list',
  () => run(`$t('.recent-open', 'demo').click()`),
  `$t('.group-toggle', 'Unstaged (${total})')`,
);
await sleep(1000);
await timed(
  'Stage All → Staged list',
  () => run(`$t('.btn-outline', 'Stage All Changes').click()`),
  `$t('.group-toggle', 'Staged (${total})') && $t('.group-toggle', 'Unstaged (0)')`,
);
await run(`$type('.summary', 'Big commit')`);
await timed(
  'Commit → graph shows it',
  () => run(`$all('.commit-btn')[0].click()`),
  `$t('.graph-row', 'Big commit') && !$t('.group-toggle', 'Staged (${total})')`,
);
await sleep(500);
await timed(
  'select commit → file list',
  () => run(`$t('.graph-row', 'Big commit').click()`),
  `$all('.file-row').length > 0 && document.querySelector('.commit-subject')`,
);
// Input lag: one click on a row in a long list.
const lag = await run(`
  const rows = $all('.file-row'); const r = rows[Math.floor(rows.length / 2)];
  const t = performance.now(); r.click();
  await new Promise((res) => requestAnimationFrame(() => setTimeout(res)));
  return Math.round(performance.now() - t);`);
console.log(`click a file row (to next frame)     ${String(lag).padStart(6)} ms`);
const mem = await send('Runtime.getHeapUsage');
console.log(`renderer JS heap                    ${String(Math.round(mem.result.usedSize / 1e6)).padStart(6)} MB`);
process.exit(0);
