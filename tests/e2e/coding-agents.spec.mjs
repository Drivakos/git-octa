// Coding agents: allowing a repository, the Activity Log, the MCP server.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, until, waitFor, shot, answerNextQuestion, questionAsked, openPrefs } = h;
let demo, shotsDir;
test.beforeAll(() => ({ demo, shotsDir } = h));

test('Activity Log ▸ Agents: what coding agents did through Git Octa, with the git commands, refusals and reads on request', async () => {
  // Coding Agents: allowing the repository in Preferences opens it to the MCP
  // server, for reading and then for changes.
  {
    const userData = path.join(path.dirname(shotsDir), 'userdata');
    const mcp = (name, args = {}) =>
      JSON.parse(
        execFileSync(process.execPath, [path.join(import.meta.dirname, '..', '..', 'electron', 'mcp.js')], {
          cwd: demo,
          env: { ...process.env, GITOCTA_USER_DATA: userData },
          input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })}\n`,
          encoding: 'utf8',
        }),
      ).result;
    const prefs = () =>
      Object.values(JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).repos).find(
        (r) => 'agents' in r,
      ) ?? {};
    const saved = (test, what) => until(() => test(prefs()), `Coding Agents: ${what} saved`, 5000);
    if (!mcp('status').isError) throw new Error('the MCP server read a repository nobody allowed');
    await openPrefs('Coding Agents');
    const allow = `document.querySelector('[data-test=agents-allow]')`;
    const change = `document.querySelector('[data-test=agents-write]')`;
    const remote = `document.querySelector('[data-test=agents-remote]')`;
    const rewrite = `document.querySelector('[data-test=agents-rewrite]')`;
    await waitFor(
      `${allow} && !${allow}.checked && ${change}.disabled && ${remote}.disabled && ${rewrite}.disabled`,
      'coding agents page',
    );
    // Setup: the stand-in Claude Code (run-ui.mjs) gets the tests' own git-octa command, by its full path.
    const agentsDir = path.join(path.dirname(shotsDir), 'agents');
    const launcherFile = path.join(agentsDir, 'bin', 'git-octa');
    await waitFor(
      `document.querySelector('[data-test=agent-add-claude]')?.textContent === 'Add to Claude Code' && $t('.pref-row', 'Codex')?.textContent.includes('Not found') && document.querySelector('[data-test=agents-setup]').value === ${JSON.stringify(`${launcherFile} mcp`)}`,
      'agent setup rows',
    );
    await run(`$click('[data-test=agent-add-claude]')`);
    await waitFor(`document.querySelector('[data-test=agent-added-claude]')`, 'added to Claude Code');
    if (fs.readFileSync(path.join(agentsDir, 'claude.state'), 'utf8') !== launcherFile)
      throw new Error('Claude Code got ' + fs.readFileSync(path.join(agentsDir, 'claude.state'), 'utf8'));
    if (!fs.readFileSync(path.join(agentsDir, 'claude.log'), 'utf8').includes('mcp add --scope user git-octa --'))
      throw new Error('not added for every folder');
    if (!fs.existsSync(launcherFile)) throw new Error('the git-octa command was not installed');
    await waitFor(
      `!document.querySelector('[data-test=agent-repos]') && $t('.prefs-page', 'None yet')`,
      'no repositories yet',
    );
    await run(`$click('[data-test=agents-allow]')`);
    await saved((p) => p.agents, 'reading');
    await waitFor(`$t('[data-test=agent-repos] li', ${JSON.stringify(demo)})`, 'repository listed as allowed');
    const status = mcp('status');
    if (status.isError) throw new Error(`the MCP server refused the allowed repository: ${status.content[0].text}`);
    if (!JSON.parse(status.content[0].text).branch) throw new Error('the MCP server returned no status');
    const branch = { name: 'agent-e2e' };
    if (!/but not change it/.test(mcp('create_branch', branch).content[0].text))
      throw new Error('the MCP server changed a repository only allowed for reading');
    await waitFor(`!${change}.disabled`, 'changes can be allowed');
    await run(`$click('[data-test=agents-write]')`);
    await saved((p) => p.agentsWrite, 'changes');
    const made = mcp('create_branch', branch);
    if (made.isError) throw new Error(`the MCP server refused a change it was allowed: ${made.content[0].text}`);
    if (!/Let coding agents discard and rewrite/.test(mcp('delete_branch', { branch: 'agent-e2e' }).content[0].text))
      throw new Error('the MCP server deleted a branch without being allowed to rewrite');
    await waitFor(`!${remote}.disabled && !${rewrite}.disabled`, 'remotes and rewriting can be allowed');
    await run(`$click('[data-test=agents-rewrite]')`);
    await saved((p) => p.agentsRewrite, 'rewriting');
    // Ask before agents discard or rewrite: on by default, Don't Allow changes nothing.
    await waitFor(`document.querySelector('[data-test=agents-ask-first]')?.checked`, 'asking first is on');
    await answerNextQuestion(1);
    const refused = mcp('delete_branch', { branch: 'agent-e2e' });
    if (!refused.isError || !/didn't allow deleting branch agent-e2e/.test(refused.content[0].text))
      throw new Error(`Don't Allow: ${refused.content[0].text}`);
    if (!gitc(demo, 'branch', '--list', 'agent-e2e')) throw new Error("the branch was deleted after Don't Allow");
    const question = await questionAsked();
    if (!/wants to discard or rewrite something in demo/.test(question?.message ?? ''))
      throw new Error(`asked: ${question?.message}`);
    if (
      !question.detail.includes('deleting branch agent-e2e') ||
      question.buttons[question.defaultId] !== "Don't Allow"
    )
      throw new Error(`asked: ${JSON.stringify(question)}`);
    if (gitc(demo, 'for-each-ref', 'refs/git-octa/')) throw new Error("Don't Allow still saved a recovery point");
    await answerNextQuestion(0);
    const deleted = mcp('delete_branch', { branch: 'agent-e2e' });
    if (deleted.isError) throw new Error(`the MCP server refused a rewrite it was allowed: ${deleted.content[0].text}`);
    if (gitc(demo, 'branch', '--list', 'agent-e2e')) throw new Error('the MCP server did not delete the branch');
    for (const ref of gitc(demo, 'for-each-ref', '--format=%(refname)', 'refs/git-octa/').split('\n').filter(Boolean))
      gitc(demo, 'update-ref', '-d', ref);
    const askFirst = () => JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).agents?.askFirst;
    await run(`$click('[data-test=agents-ask-first]')`);
    await until(() => askFirst() === false, 'asking first turned off in the settings', 5000);
    await waitFor(`!document.querySelector('[data-test=agents-ask-first]').checked`, 'asking first shows off');
    await run(`$click('[data-test=agents-ask-first]')`);
    await until(() => askFirst() === true, 'asking first turned back on in the settings', 5000);
    await run(`$click('[data-test=agents-remote]')`);
    await saved((p) => p.agentsRemote, 'remotes');
    await shot('37b-coding-agents');
    // Turning changes off turns remotes and rewriting off; reading off turns everything off.
    await run(`$click('[data-test=agents-write]')`);
    await saved((p) => !p.agentsWrite && !p.agentsRemote && !p.agentsRewrite, 'turning changes off');
    await waitFor(`${remote}.disabled && !${remote}.checked && ${rewrite}.disabled`, 'remotes and rewriting off');
    await run(`$click('[data-test=agents-write]')`);
    await saved((p) => p.agentsWrite, 'changes again');
    await run(`$click('[data-test=agents-allow]')`);
    await saved((p) => !p.agents && !p.agentsWrite, 'turning off');
    await waitFor(`${change}.disabled && !${change}.checked`, 'changes off with reading');
    await run(`$click('.pref-exit')`);

    // Activity Log ▸ Agents: the calls above, from the MCP server's process,
    // with the commands they ran; refused calls fail; reads only when asked.
    await run(`$click('.statusbar .sb-btn[aria-label="Activity Log"]')`);
    await run(`$click('[data-test=activity-agents]')`);
    await waitFor(
      `$all('[data-test=agent-log-row]').some((r) => r.textContent.includes('Delete a branch') && r.textContent.includes('branch -D agent-e2e'))`,
      'the agent deleting the branch, with its git command',
    );
    await waitFor(
      `$all('[data-test=agent-log-row].failed').some((r) => r.textContent.includes("didn't allow deleting branch agent-e2e"))`,
      "the delete the user didn't allow, failed",
    );
    if (await run(`return $all('[data-test=agent-log-row]').some((r) => r.textContent.includes(': Status'))`))
      throw new Error('read-only tool calls are hidden by default');
    await run(`$click('.activity-reads input')`);
    await waitFor(`$all('[data-test=agent-log-row]').some((r) => r.textContent.includes(': Status'))`, 'reads shown');
    await shot('37c-activity-agents');
    await run(`$click('.activity-reads input')`);
    await run(`$click('.activity .dialog-actions button', 'Close')`);
    await waitFor(`!document.querySelector('.activity')`, 'activity log closed');
  }
});
