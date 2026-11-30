// AI commit messages and regrouping with your own key, against a mock provider.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, shot, openPrefs } = h;
let demo, main, shotsDir;
test.beforeAll(() => ({ demo, main, shotsDir } = h));
let aiRequests, aiServer, aiUrl, savedSettings, aiBody, sent, prompt, curBranch, lastMain, antReq;

test('AI commit messages with your own key: custom OpenAI-compatible URL and Anthropic, key kept out of settings.json, one-time consent, prompt carries the diff, branch, recent messages and custom instructions; Regroup commit with AI (dialog, create, undo)', async () => {
  // AI with your own key, against a local mock provider (OpenAI-compatible and Anthropic shapes)
  aiRequests = [];
  aiServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => {
      body += d;
    });
    req.on('end', () => {
      aiRequests.push({ method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null });
      const send = (code, obj) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      const anthropic = !!req.headers['x-api-key'];
      if (
        anthropic
          ? req.headers['x-api-key'] !== 'sk-ant-test' || req.headers['anthropic-version'] !== '2023-06-01'
          : req.headers.authorization !== 'Bearer test-key'
      )
        return send(401, { error: { message: 'Invalid API key' } });
      if (req.method === 'GET' && req.url === '/v1/models')
        return send(200, { data: [{ id: anthropic ? 'claude-mock' : 'mock-model' }] });
      const prompt = anthropic
        ? body && JSON.parse(body).messages[0].content
        : body && JSON.parse(body).messages[0].content;
      // Regroup: one commit per file, in the order the files appear.
      const byFile = new Map();
      for (const m of (prompt ?? '').matchAll(/<change id="(\d+)" file="([^"]+)">/g))
        byFile.set(m[2], [...(byFile.get(m[2]) ?? []), m[1]]);
      const text = /Reorganise the changes/.test(prompt)
        ? [...byFile]
            .map(
              ([f, ids]) =>
                `<commit>\n<subject>feat: update ${f}</subject>\n<details></details>\n<changes>${ids.join(', ')}</changes>\n</commit>`,
            )
            .join('\n')
        : /git stash/.test(prompt)
          ? '<subject>Add AI notes</subject>'
          : '<subject>feat(notes): add ai notes</subject>\n<details>Keeps notes for the AI test.</details>';
      if (anthropic && req.url === '/v1/messages')
        return send(200, {
          content: [{ type: 'text', text: text.replace('feat(notes)', 'docs(notes)') }],
          stop_reason: 'end_turn',
        });
      if (!anthropic && req.url === '/v1/chat/completions')
        return send(200, { choices: [{ message: { role: 'assistant', content: text } }] });
      send(404, { error: { message: 'not found' } });
    });
  });
  await new Promise((r) => aiServer.listen(0, '127.0.0.1', r));
  aiUrl = `http://127.0.0.1:${aiServer.address().port}/v1`;
  await openPrefs('AI');
  await waitFor(`$t('.pref-row', 'Provider')?.querySelector('select')`, 'ai preferences');
  await shot('19-ai-preferences');
  await run(`$select($t('.pref-row', 'Provider').querySelector('select'), 'custom')`);
  await waitFor(`$t('.pref-label', 'Custom (OpenAI-compatible URL) URL')`, 'custom provider');
  await run(
    `const i = $t('.pref-row', 'Custom (OpenAI-compatible URL) URL').querySelector('input'); $type(i, ${JSON.stringify(aiUrl)}); $enter(i)`,
  );
  await run(`$type($t('.pref-row', 'API Key').querySelector('input'), 'test-key'); $click('.pref-row button', 'Save')`);
  await waitFor(`$t('.toast, .sb-note', 'API key saved')`, 'key saved');
  await waitFor(
    `(() => { const i = document.querySelector('[data-test=ai-key]'); return /^•+$/.test(i.placeholder) && i.value === ''; })()`,
    'a saved key shows as dots, never its value',
  );
  await run(`const i = $t('.pref-row', 'Model').querySelector('input'); $type(i, 'mock-model'); $enter(i)`);
  await run(`$click('.pref-row button', 'Test Connection')`);
  await waitFor(`$t('.pref-result', 'Connected: 1 model available')`, 'test connection');
  await run(
    `$all('.pref-row').find((r) => r.textContent.startsWith('Commit messages')).querySelector('.snippet').click()`,
  );
  await waitFor(
    `$all('.pref-row').find((r) => r.textContent.startsWith('Commit messages')).querySelector('textarea').value.includes('Conventional Commits')`,
    'snippet added',
  );
  await shot('20-ai-configured');
  savedSettings = fs.readFileSync(path.join(path.dirname(shotsDir), 'userdata', 'settings.json'), 'utf8');
  if (savedSettings.includes('test-key')) throw new Error('API key written to settings.json');
  await run(`$click('.pref-exit')`);
  fs.writeFileSync(path.join(demo, 'ai-notes.txt'), 'notes for the ai\n');
  gitc(demo, 'add', 'ai-notes.txt');
  await run(`$click('.graph-row.wip')`).catch(() => {});
  await waitFor(
    `$t('.file-row', 'ai-notes.txt') && !document.querySelector('.summary-row .ai-btn').disabled`,
    'ai button enabled',
  );
  await run(`$click('.summary-row .ai-btn')`);
  await waitFor(`$t('.modal h3', 'Send code to an AI provider')`, 'consent prompt');
  await run(`$click('.modal button', 'Allow')`);
  await waitFor(`document.querySelector('.summary').value === 'feat(notes): add ai notes'`, 'summary generated');
  aiBody = await run(`return document.querySelector('.message-box textarea').value`);
  if (aiBody !== 'Keeps notes for the AI test.') throw new Error('ai body ' + aiBody);
  sent = aiRequests.find((r) => r.url === '/v1/chat/completions').body;
  prompt = sent.messages[0].content;
  curBranch = gitc(demo, 'branch', '--show-current');
  lastMain = gitc(demo, 'log', '-1', '--no-merges', '--format=%s', main);
  if (
    sent.model !== 'mock-model' ||
    !prompt.includes('+notes for the ai') ||
    !prompt.includes(`<branch>\n${curBranch}\n</branch>`) ||
    !prompt.includes('Conventional Commits') ||
    !prompt.includes(lastMain)
  )
    throw new Error('prompt:\n' + prompt);
  await shot('21-ai-commit-message');
  // The same through the Anthropic Messages API shape
  await openPrefs('AI');
  await waitFor(`$t('.pref-row', 'Provider')?.querySelector('select')`, 'ai preferences again');
  await run(`$select($t('.pref-row', 'Provider').querySelector('select'), 'anthropic')`);
  await waitFor(`$t('.pref-label', 'Anthropic URL (optional)')`, 'anthropic provider');
  await run(
    `const i = $t('.pref-row', 'Anthropic URL').querySelector('input'); $type(i, ${JSON.stringify(aiUrl)}); $enter(i)`,
  );
  await run(
    `$type($t('.pref-row', 'API Key').querySelector('input'), 'sk-ant-test'); $click('.pref-row button', 'Save')`,
  );
  await waitFor(`$t('.toast, .sb-note', 'Anthropic API key saved')`, 'anthropic key saved');
  await run(`$click('.pref-row button', 'Test Connection')`);
  await waitFor(`$t('.pref-result', 'API key is valid')`, 'anthropic key valid');
  await run(`$click('.pref-exit')`);
  await run(`$click('.summary-row .ai-btn')`);
  await waitFor(`document.querySelector('.summary').value === 'docs(notes): add ai notes'`, 'anthropic summary');
  antReq = aiRequests.find((r) => r.url === '/v1/messages');
  if (antReq.body.model !== 'claude-opus-5-5' || !antReq.body.max_tokens || antReq.headers['anthropic-beta'])
    throw new Error('anthropic request ' + JSON.stringify(antReq.body).slice(0, 200));
  await run(`$type('.summary', ''); $type('.message-box textarea', '')`);
  gitc(demo, 'reset', '-q', 'ai-notes.txt');
  fs.rmSync(path.join(demo, 'ai-notes.txt'));
  // Regroup commit with AI: one commit touching two files becomes two commits; Undo brings it back
  {
    fs.writeFileSync(path.join(demo, 'rc-one.txt'), 'one\n');
    fs.writeFileSync(path.join(demo, 'rc-two.txt'), 'two\n');
    gitc(demo, 'add', 'rc-one.txt', 'rc-two.txt');
    gitc(demo, 'commit', '-qm', 'Two things at once');
    const before = gitc(demo, 'rev-parse', 'HEAD');
    await waitFor(`$t('.graph-scroll .graph-row', 'Two things at once')`, 'commit to regroup');
    await run(`$click('.graph-scroll .graph-row', 'Two things at once')`);
    await waitFor(`$t('.commit-head .regroup-btn', 'Regroup commit with AI')`, 'regroup button');
    await shot('21b-regroup-button');
    // In a narrow panel the label ends in an ellipsis instead of running past the edge
    await run(`document.querySelector('.commit-head').style.width = '300px'`);
    await waitFor(
      `(() => {
        const head = document.querySelector('.commit-head').getBoundingClientRect();
        const btn = document.querySelector('.commit-head .regroup-btn').getBoundingClientRect();
        const label = document.querySelector('.commit-head .regroup-label');
        return btn.right <= head.right && label.scrollWidth > label.clientWidth;
      })()`,
      'regroup label truncated in a narrow panel',
    );
    await shot('21c-regroup-button-narrow');
    await run(`document.querySelector('.commit-head').style.width = ''`);
    await run(`$click('.commit-head .regroup-btn')`);
    await waitFor(
      `$t('.modal h3', 'Regroup commit with AI') && $all('.regroup-row').length === 2`,
      'regroup dialog with two commits',
    );
    await run(`$click('.regroup-unit', 'rc-one.txt')`);
    await waitFor(`$t('.regroup-hunk .add', '+one')`, 'hunk shown');
    await run(`$type(document.querySelector('.regroup-summary input'), 'feat: second file, edited')`);
    await shot('21c-regroup');
    await run(`$click('.modal button', 'Create 2 commits')`);
    await waitFor(`$t('.toast, .sb-note', 'Regrouped into 2 commits')`, 'regrouped');
    const log = gitc(demo, 'log', '-2', '--format=%s').split('\n');
    if (log[0] !== 'feat: second file, edited' || log[1] !== 'feat: update rc-one.txt')
      throw new Error('regrouped log ' + log);
    if (gitc(demo, 'show', '--format=', '--name-only', 'HEAD') !== 'rc-two.txt') throw new Error('newest commit files');
    if (gitc(demo, 'rev-parse', 'HEAD^{tree}') !== gitc(demo, 'rev-parse', `${before}^{tree}`))
      throw new Error('tree changed');
    await waitFor(`$all('[title]').some((e) => e.title.startsWith('Undo regroup'))`, 'regroup on the undo stack');
    await key('z', { ctrl: true });
    await waitFor(`$t('.toast, .sb-note', 'Undid regroup')`, 'undo regroup');
    if (gitc(demo, 'rev-parse', 'HEAD') !== before) throw new Error('undo did not restore the commit');
    gitc(demo, 'reset', '-q', '--soft', 'HEAD~1');
    gitc(demo, 'reset', '-q', 'rc-one.txt', 'rc-two.txt');
    fs.rmSync(path.join(demo, 'rc-one.txt'));
    fs.rmSync(path.join(demo, 'rc-two.txt'));
  }
  aiServer.close();
});
