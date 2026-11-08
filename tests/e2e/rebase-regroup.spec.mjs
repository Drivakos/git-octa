// The interactive rebase editor, the Regroup dialog and bisect from the command palette.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, openPrefs, palette, rowOf, clickMenu } = h;
let demo;
const toast = (text) => `$t('.toast, .sb-note', ${JSON.stringify(text)})`;
const commit = (name) => {
  fs.writeFileSync(path.join(demo, `${name}.txt`), `${name}\n`);
  gitc(demo, 'add', `${name}.txt`);
  gitc(demo, 'commit', '-qm', name);
};
const subjects = `$all('.rebase-row .rebase-subject, .rebase-row .rebase-message').map((e) => e.textContent || e.value)`;
// By its subject exactly: a row's text also has its SHA, and a1 to a4 are hex.
const setAction = (subject, action) =>
  run(
    `$select($all('.rebase-row').find((r) => { const e = r.querySelector('.rebase-subject, .rebase-message'); return (e?.textContent || e?.value) === ${JSON.stringify(subject)}; }).querySelector('select'), ${JSON.stringify(action)})`,
  );

// A clean working copy on a branch of its own: bisect and rebase check out other commits.
test.beforeAll(async () => {
  ({ demo } = h);
  gitc(demo, 'stash', 'push', '-q', '--include-untracked', '-m', 'flows');
  gitc(demo, 'switch', '-qc', 'irb');
  for (const n of ['a1', 'a2', 'a3', 'a4']) commit(n);
  await h.refreshNow();
  await waitFor(
    `$all('.graph-scroll .msg-text')[0]?.textContent === 'a4' && $all('.tb-big')[1]?.textContent === 'irb'`,
    'irb',
  );
});

test('interactive rebase: Reset, reorder with the buttons and Alt+Up, drop, fixup and reword from each row, then the history matches', async () => {
  await run(`$ctx(${rowOf("Merge branch 'feature/login'")})`);
  await clickMenu('Interactive rebase: the 4 commits after this one');
  await waitFor(`$all('.rebase-row').length === 4`, 'rebase editor with 4 commits');
  await waitFor(`JSON.stringify(${subjects}) === '["a4","a3","a2","a1"]'`, 'newest first');
  // Reset puts back the order and the actions.
  await run(`$all('.rebase-row')[0].querySelector('[title="Move commit down"]').click()`);
  await setAction('a2', 'drop');
  await waitFor(
    `JSON.stringify(${subjects}) === '["a3","a4","a2","a1"]' && $all('.rebase-row.drop').length === 1`,
    'changed',
  );
  await run(`$click('.rebase-editor button', 'Reset')`);
  await waitFor(
    `JSON.stringify(${subjects}) === '["a4","a3","a2","a1"]' && $all('.rebase-row select').every((s) => s.value === 'pick')`,
    'reset',
  );
  // The first row has no Up, the last no Down.
  await waitFor(
    `$all('.rebase-row')[0].querySelector('[title="Move commit up"]').disabled && $all('.rebase-row')[3].querySelector('[title="Move commit down"]').disabled`,
    'ends disabled',
  );
  // Down on a4, then Alt+Up on a1 (picked with the mouse).
  await run(`$all('.rebase-row')[0].querySelector('[title="Move commit down"]').click()`);
  await waitFor(`JSON.stringify(${subjects}) === '["a3","a4","a2","a1"]'`, 'a4 moved down');
  await run(`$all('.rebase-row')[3].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
  await waitFor(`$all('.rebase-row')[3].classList.contains('cur')`, 'a1 picked');
  await run(
    `document.querySelector('.rebase-editor').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true }))`,
  );
  await waitFor(
    `JSON.stringify(${subjects}) === '["a3","a4","a1","a2"]' && $all('.rebase-row')[2].classList.contains('cur')`,
    'Alt+Up moved a1 and kept it picked',
  );
  await run(`$all('.rebase-row')[1].querySelector('[title="Move commit up"]').click()`);
  await waitFor(`JSON.stringify(${subjects}) === '["a4","a3","a1","a2"]'`, 'a4 moved up');
  // a4 dropped, a1 melded into a2, a3 reworded.
  await setAction('a4', 'drop');
  await setAction('a1', 'fixup');
  await setAction('a3', 'reword');
  await waitFor(`document.querySelector('.rebase-row.reword textarea')`, 'reword message field');
  await run(`$type('.rebase-row.reword textarea', '')`);
  await waitFor(
    `$t('.rebase-editor .warn-text', 'A reworded commit needs a message') && $t('.rebase-editor button', 'Start Rebase').disabled`,
    'empty reword refused',
  );
  await run(`$type('.rebase-row.reword textarea', 'a3 reworded')`);
  await waitFor(`!$t('.rebase-editor button', 'Start Rebase').disabled`, 'start enabled');
  await run(`$click('.rebase-editor button', 'Start Rebase')`);
  await waitFor(toast('Rebased irb'), 'rebased');
  const log = gitc(demo, 'log', '--format=%s', 'HEAD~2..HEAD');
  if (log !== 'a3 reworded\na2') throw new Error('history after the rebase:\n' + log);
  const files = gitc(demo, 'show', '--format=', '--name-only', 'HEAD~1').split('\n').sort().join(',');
  if (files !== 'a1.txt,a2.txt') throw new Error('a1 not melded into a2: ' + files);
  if (fs.existsSync(path.join(demo, 'a4.txt'))) throw new Error('a4 not dropped');
  await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'a3 reworded'`, 'graph shows the new history');
});

test('interactive rebase: Cancel Rebase leaves the history alone', async () => {
  const before = gitc(demo, 'rev-parse', 'HEAD');
  await run(`$ctx(${rowOf('a2')})`);
  await clickMenu('Interactive rebase: the commit after this one');
  await waitFor(`$all('.rebase-row').length === 1`, 'one commit');
  await setAction('a3 reworded', 'drop');
  await run(`$click('.rebase-editor button', 'Cancel Rebase')`);
  await waitFor(`!document.querySelector('.rebase-editor')`, 'editor closed');
  await h.never(() => gitc(demo, 'rev-parse', 'HEAD') !== before, 'history changed after Cancel');
});

let aiServer;
const regroupSummaries = `$all('.regroup-summary input').map((i) => i.value)`;

test('Regroup with AI: AI key saved in Preferences; the dialog moves, squashes, edits and resets the proposed commits; Cancel changes nothing; Create commits writes them', async () => {
  // A stand-in AI provider (OpenAI-compatible) that proposes one commit per file.
  aiServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const send = (obj) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      if (req.url === '/v1/models') return send({ data: [{ id: 'mock-model' }] });
      const prompt = JSON.parse(body).messages[0].content;
      const byFile = new Map();
      for (const m of prompt.matchAll(/<change id="(\d+)" file="([^"]+)">/g))
        byFile.set(m[2], [...(byFile.get(m[2]) ?? []), m[1]]);
      const text = [...byFile]
        .map(
          ([f, ids]) =>
            `<commit>\n<subject>feat: update ${f}</subject>\n<details></details>\n<changes>${ids.join(', ')}</changes>\n</commit>`,
        )
        .join('\n');
      send({ choices: [{ message: { role: 'assistant', content: text } }] });
    });
  });
  await new Promise((r) => aiServer.listen(0, '127.0.0.1', r));
  const aiUrl = `http://127.0.0.1:${aiServer.address().port}/v1`;
  await openPrefs('AI');
  await waitFor(`$t('.pref-row', 'Provider')?.querySelector('select')`, 'ai preferences');
  await run(`$select($t('.pref-row', 'Provider').querySelector('select'), 'custom')`);
  await waitFor(`$t('.pref-label', 'Custom (OpenAI-compatible URL) URL')`, 'custom provider');
  await run(
    `const i = $t('.pref-row', 'Custom (OpenAI-compatible URL) URL').querySelector('input'); $type(i, ${JSON.stringify(aiUrl)}); $enter(i)`,
  );
  await run(`$type($t('.pref-row', 'API Key').querySelector('input'), 'test-key'); $click('.pref-row button', 'Save')`);
  await waitFor(toast('API key saved'), 'key saved');
  await run(`const i = $t('.pref-row', 'Model').querySelector('input'); $type(i, 'mock-model'); $enter(i)`);
  await run(`$click('.pref-exit')`);

  // Two commits, three files: the AI proposes one commit per file.
  for (const f of ['rg-a', 'rg-b']) fs.writeFileSync(path.join(demo, `${f}.txt`), `${f}\n`);
  gitc(demo, 'add', '-A');
  gitc(demo, 'commit', '-qm', 'Regroup one');
  commit('rg-c');
  const before = gitc(demo, 'rev-parse', 'HEAD');
  await h.refreshNow();
  await waitFor(`$all('.graph-scroll .msg-text')[0]?.textContent === 'rg-c'`, 'commits to regroup');
  const rowClick = (subject, mods = '') =>
    run(`${rowOf(subject)}.dispatchEvent(new MouseEvent('click', { bubbles: true, ${mods} }))`);
  await rowClick('rg-c');
  await rowClick('Regroup one', 'ctrlKey: true');
  await waitFor(`$t('.commit-head', '2 commits selected')`, 'two commits selected');
  const open = async () => {
    await waitFor(`$t('.regroup-btn', 'Regroup 2 commits with AI')`, 'regroup button');
    await run(`$click('.regroup-btn', 'Regroup 2 commits with AI')`);
    await waitFor(
      `$t('.modal h3', 'Send code to an AI provider') || $all('.regroup-row').length === 3`,
      'consent or dialog',
    );
    if (await run(`return !!$t('.modal h3', 'Send code to an AI provider')`))
      await run(`$click('.modal button', 'Allow')`);
    await waitFor(
      `$t('.modal h3', 'Regroup 2 commits with AI') && $all('.regroup-row').length === 3`,
      'regroup dialog',
    );
  };
  await open();
  await run(`$click('.modal button', 'Cancel')`);
  await waitFor(`!document.querySelector('.regroup')`, 'dialog closed');
  await h.never(() => gitc(demo, 'rev-parse', 'HEAD') !== before, 'history changed after Cancel');

  await open();
  await waitFor(
    `JSON.stringify(${regroupSummaries}) === '["feat: update rg-c.txt","feat: update rg-b.txt","feat: update rg-a.txt"]' && $t('.regroup button', 'Reset').disabled`,
    'newest first, nothing edited',
  );
  // Move, squash and edit; Reset brings back the AI's proposal.
  await run(`$all('.regroup-row')[0].querySelector('[title="Move commit down"]').click()`);
  await waitFor(`${regroupSummaries}[0] === 'feat: update rg-b.txt'`, 'moved down');
  await run(`$click('.regroup-row .regroup-summary button', 'Squash')`);
  await waitFor(`$all('.regroup-row').length === 2`, 'squashed');
  await run(`$click('.regroup button', 'Reset')`);
  await waitFor(
    `$all('.regroup-row').length === 3 && ${regroupSummaries}[0] === 'feat: update rg-c.txt' && $t('.regroup button', 'Reset').disabled`,
    'reset',
  );
  // rg-b melded into rg-a, then moved to the top, summary and description edited.
  await run(`$all('.regroup-row')[1].querySelector('.regroup-summary button').click()`);
  await waitFor(
    `$all('.regroup-row').length === 2 && $all('.regroup-row')[1].querySelector('textarea').value === 'feat: update rg-b.txt'`,
    'squash keeps the newer message in the description',
  );
  await waitFor(`$all('.regroup-row')[1].querySelector('.regroup-summary button').disabled`, 'last row cannot squash');
  await run(`$all('.regroup-row')[1].querySelector('[title="Move commit up"]').click()`);
  await waitFor(`${regroupSummaries}[0] === 'feat: update rg-a.txt'`, 'moved up');
  await run(`$type($all('.regroup-summary input')[0], '')`);
  await waitFor(
    `$t('.regroup .warn-text', 'Every commit needs a summary') && $t('.regroup button', 'Create 2 commits').disabled`,
    'empty summary refused',
  );
  await run(`$type($all('.regroup-summary input')[0], 'feat: a and b')`);
  await run(`$type($all('.regroup-row')[0].querySelector('textarea'), 'Both files.')`);
  await run(`$click('.regroup button', 'Create 2 commits')`);
  await waitFor(toast('Regrouped into 2 commits'), 'regrouped');
  const log = gitc(demo, 'log', '-2', '--format=%s|%b').split('\n').filter(Boolean);
  if (log[0] !== 'feat: a and b|Both files.' || log[1] !== 'feat: update rg-c.txt|')
    throw new Error('regrouped log ' + JSON.stringify(log));
  if (gitc(demo, 'show', '--format=', '--name-only', 'HEAD') !== 'rg-a.txt\nrg-b.txt')
    throw new Error('newest commit files');
  if (gitc(demo, 'rev-parse', 'HEAD^{tree}') !== gitc(demo, 'rev-parse', `${before}^{tree}`))
    throw new Error('tree changed');
  aiServer.close();
});

test('Bisect from the command palette: an unknown commit is refused; Skip in the bar and from a commit menu; the bar names the candidates; Stop from the palette', async () => {
  const back = gitc(demo, 'rev-parse', 'HEAD');
  await key('P', { ctrl: true, shift: true });
  await palette('Start Bisect');
  await h.prompt(['no-such-ref']);
  await waitFor(toast('No commit named no-such-ref'), 'unknown commit refused');
  await key('P', { ctrl: true, shift: true });
  await palette('Start Bisect');
  await h.prompt(['v1.0']);
  const bar = `document.querySelector('[data-test=bisect-bar]')`;
  await waitFor(`${bar} && /Bisecting, about \\d+ steps? left/.test(${bar}.textContent)`, 'bisecting');
  // The commit's SHA in the bar shows it in the graph.
  const subject = gitc(demo, 'log', '-1', '--format=%s');
  await run(`$click('[data-test=bisect-bar] button.link')`);
  await waitFor(
    `document.querySelector('.graph-row.selected .msg-text')?.textContent === ${JSON.stringify(subject)}`,
    'revealed',
  );
  // Skip every commit, alternately with the bar and the checked-out commit's menu.
  for (let i = 0; i < 10; i++) {
    const text = await run(`return ${bar}?.textContent ?? ''`);
    if (text.includes('Only skipped commits are left')) break;
    const cur = gitc(demo, 'log', '-1', '--format=%s');
    if (i % 2 === 0) {
      await run(`$click('[data-test=bisect-bar] button', 'Skip')`);
    } else {
      await run(`$ctx(${rowOf(cur)})`);
      await clickMenu('Bisect: skip');
    }
    await waitFor(`${bar} && ${bar}.textContent !== ${JSON.stringify(text)}`, 'next step');
  }
  await waitFor(
    `$t('[data-test=bisect-bar]', 'Only skipped commits are left') && $all('[data-test=bisect-bar] button.link').length >= 2`,
    'candidates named',
  );
  await key('P', { ctrl: true, shift: true });
  await palette('Stop Bisecting');
  await waitFor(`!${bar} && ${toast('Stopped bisecting')}`, 'stopped');
  if (gitc(demo, 'rev-parse', 'HEAD') !== back) throw new Error('not back on irb');
  if (gitc(demo, 'symbolic-ref', '--short', 'HEAD') !== 'irb') throw new Error('not on the branch');
});
