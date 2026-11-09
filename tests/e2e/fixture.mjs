// What every UI test starts from, in a folder of its own: a demo repository
// with history, branches, a tag and local changes; a bare clone served over
// password-protected HTTP; a stand-in Claude Code; and private data, git
// config, GPG home and SSH folder, so the user's own are never touched.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const TESTS = path.dirname(import.meta.dirname);
const win = process.platform === 'win32';

// The ports the tests' servers listen on: the git server on 9471, mock
// GitHub on 9473, Bitbucket Cloud 9474, Bitbucket Data Center 9475, GitLab and
// the error-report endpoint 9476, GitHub Enterprise Server 9477, Azure DevOps
// 9478, gitlab.com 9479 and its sign-in callback 9480. Each parallel worker
// adds its own offset, so workers never share a port.
// E2E_PORT_OFFSET moves them all, for test runs side by side (e.g. 1000).
export const PORT_OFFSET = Number(process.env.E2E_PORT_OFFSET ?? 0) + Number(process.env.TEST_PARALLEL_INDEX ?? 0) * 20;
export const port = (n) => n + PORT_OFFSET;

// The environment the app runs with. Hosting APIs point at the tests' own
// mock servers (started by the tests that need them) with fake tokens.
function testEnv(root) {
  const agents = path.join(root, 'agents');
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: path.join(root, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Ada Lovelace',
    GIT_AUTHOR_EMAIL: 'ada@example.com',
    GIT_COMMITTER_NAME: 'Ada Lovelace',
    GIT_COMMITTER_EMAIL: 'ada@example.com',
    // A private GPG home, so generating keys never touches the user's keyring.
    GNUPGHOME: path.join(root, 'gnupg'),
    // Keys generated under Preferences > SSH go here, not ~/.ssh.
    GITOCTA_SSH_DIR: path.join(root, 'ssh'),
    // GitHub requests go to the test's mock server, with a fake token (never the
    // user's own GitHub CLI login).
    GITOCTA_GITHUB_API: `http://127.0.0.1:${port(9473)}`,
    GH_TOKEN: 'octa-test-token',
    // "Connect to GitHub" signs in against the same mock, and the connected token
    // answers git's HTTPS prompts for the local auth server.
    GITOCTA_GITHUB_WEB: `http://127.0.0.1:${port(9473)}`,
    GITOCTA_GITHUB_CLIENT_ID: 'octa-test-client',
    GITOCTA_GITHUB_GIT: `http://127.0.0.1:${port(9471)}`,
    // Bitbucket Cloud requests go to another mock; its saved API token answers
    // git's HTTPS prompts for the same local auth server.
    GITOCTA_BITBUCKET_API: `http://127.0.0.1:${port(9474)}/2.0`,
    GITOCTA_BITBUCKET_WEB: `http://127.0.0.1:${port(9474)}`,
    GITOCTA_BITBUCKET_GIT: `http://127.0.0.1:${port(9471)}`,
    // Preferences > Coding Agents: stand-in agent tools (never the user's own
    // Claude Code or Codex config) and a git-octa command of the tests' own.
    GITOCTA_CLAUDE_BIN: path.join(agents, win ? 'claude.cmd' : 'claude'),
    GITOCTA_CODEX_BIN: 'none',
    GITOCTA_CLI_TARGET: path.join(agents, 'bin', 'git-octa'),
    // New Agent Task runs its start script with sh instead of opening a terminal window.
    ...(win ? {} : { GITOCTA_AGENT_TERMINAL: '/bin/sh' }),
    // Error reports go to the test's stand-in for Sentry (Preferences > Privacy).
    GITOCTA_REPORT_DSN: `http://testkey@127.0.0.1:${port(9476)}/1`,
    // Empty values turn off the built-in OAuth client, so the token path is tested.
    GITOCTA_BITBUCKET_CLIENT_ID: '',
    GITOCTA_BITBUCKET_CLIENT_SECRET: '',
    GITOCTA_USER_DATA: path.join(root, 'userdata'),
    GITOCTA_DEBUG: '1',
    // Windows stay invisible and never take the focus; E2E_SHOW=1 shows them.
    GITOCTA_TEST_BACKGROUND: process.env.E2E_SHOW ? '' : '1',
    // Coverage runs (playwright.config.mjs): the app reports its coverage to c8.
    ...(process.env.GITOCTA_COVERAGE ? { NODE_V8_COVERAGE: process.env.GITOCTA_COVERAGE } : {}),
  };
  delete env.GITHUB_TOKEN;
  return env;
}

// The stand-in Claude Code: keeps the registered server command in a file and
// answers `mcp get / add / remove` as the real one does. A Node script behind
// a shell script (or a .cmd on Windows), since agents.js runs it directly.
function writeAgentStub(agents, bin) {
  fs.mkdirSync(agents, { recursive: true });
  fs.writeFileSync(
    path.join(agents, 'claude-stub.cjs'),
    `const fs = require('node:fs'), path = require('node:path');
const a = process.argv.slice(2), state = path.join(__dirname, 'claude.state');
fs.appendFileSync(path.join(__dirname, 'claude.log'), a.join(' ') + '\\n');
const has = fs.existsSync(state);
// New Agent Task runs the agent with the task as its only argument: keep where and what.
if (a[0] !== 'mcp') {
  fs.appendFileSync(path.join(__dirname, 'tasks.log'), JSON.stringify({ cwd: process.cwd(), args: a }) + '\\n');
  process.exit(0);
}
switch (a[0] + ' ' + a[1]) {
  case 'mcp get':
    if (!has) { process.stderr.write('No MCP server named git-octa\\n'); process.exit(1); }
    process.stdout.write('git-octa:\\n  Command: ' + fs.readFileSync(state, 'utf8') + '\\n  Args: mcp\\n');
    process.exit(0);
  case 'mcp remove':
    fs.rmSync(state, { force: true });
    process.exit(0);
  case 'mcp add':
    if (has) { process.stderr.write('already exists\\n'); process.exit(1); }
    fs.writeFileSync(state, a[a.indexOf('--') + 1]);
    process.exit(0);
}
process.exit(2);
`,
  );
  if (win) fs.writeFileSync(bin, `@"${process.execPath}" "%~dp0claude-stub.cjs" %*\r\n`);
  else
    fs.writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${agents}/claude-stub.cjs" "$@"\n`, {
      mode: 0o755,
    });
}

// Three commits on main, a merged feature branch, a tag, an unmerged branch,
// edits to app.txt, an untracked file and a bare clone.
// Its commits are an hour old, a minute apart, so they keep their order in the
// graph and every commit a test makes comes after them.
function writeRepos(fixture, env) {
  const demo = path.join(fixture, 'demo');
  let at = Math.floor(Date.now() / 1000) - 3600;
  const git = (...a) => {
    const date = `@${(at += 60)} +0000`;
    execFileSync('git', a, {
      cwd: demo,
      env: { ...env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      stdio: 'ignore',
    });
  };
  const write = (f, text) => fs.writeFileSync(path.join(demo, f), text);
  const append = (f, text) => fs.appendFileSync(path.join(demo, f), text);
  execFileSync('git', ['init', '-q', '-b', 'main', demo], { env, stdio: 'ignore' });
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}\n`).join('');
  for (const i of [1, 2, 3]) {
    write('app.txt', `${lines}v${i}\n`);
    write('README.md', `# Demo ${i}\n`);
    git('add', '-A');
    git('commit', '-qm', `Commit number ${i}`);
  }
  git('switch', '-qc', 'feature/login');
  write('login.txt', 'login\n');
  git('add', '-A');
  git('commit', '-qm', 'Add login page');
  append('login.txt', 'more\n');
  git('commit', '-qam', 'Polish login');
  git('switch', '-q', 'main');
  append('README.md', 'hotfix\n');
  git('commit', '-qam', 'Hotfix readme');
  git('merge', '-q', '--no-edit', 'feature/login');
  git('tag', 'v1.0');
  git('switch', '-qc', 'experiment');
  write('exp.txt', 'exp\n');
  git('add', '-A');
  git('commit', '-qm', 'Experiment');
  git('switch', '-q', 'main');
  const app = fs.readFileSync(path.join(demo, 'app.txt'), 'utf8');
  write('app.txt', app.replace(/^line 3$/m, 'line 3 EDITED').replace(/^line 27$/m, 'line 27 EDITED'));
  write('notes.txt', 'untracked\n');
  execFileSync('git', ['clone', '-q', '--bare', 'demo', 'private.git'], { cwd: fixture, env, stdio: 'ignore' });
  return demo;
}

// A fresh fixture in `root` (emptied first), with the auth git server running.
export function createFixture(root) {
  fs.rmSync(root, { recursive: true, force: true });
  const env = testEnv(root);
  const fixture = path.join(root, 'fixture');
  const userData = env.GITOCTA_USER_DATA;
  const shotsDir = path.join(root, 'shots');
  const agents = path.join(root, 'agents');
  for (const d of [fixture, userData, shotsDir]) fs.mkdirSync(d, { recursive: true });
  fs.mkdirSync(env.GNUPGHOME, { mode: 0o700 });
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '');
  const demo = writeRepos(fixture, env);
  writeAgentStub(agents, env.GITOCTA_CLAUDE_BIN);
  fs.writeFileSync(path.join(userData, 'recent.json'), JSON.stringify([demo]));

  const log = fs.openSync(path.join(root, 'gitserver.log'), 'w');
  const server = spawn(
    process.execPath,
    [
      path.join(TESTS, 'auth-git-server.mjs'),
      fixture,
      String(port(9471)),
      'x-access-token:gho_octatest,x-bitbucket-api-token-auth:bb-test-token',
    ],
    { env, stdio: ['ignore', log, log] },
  );
  const stop = async () => {
    if (server.exitCode === null && !server.signalCode) {
      const exited = new Promise((r) => server.once('exit', r));
      server.kill();
      await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
    }
    try {
      execFileSync('gpgconf', ['--kill', 'gpg-agent'], { env, stdio: 'ignore' });
    } catch {
      // no gpg here
    }
  };
  return { root, env, fixture, demo, userData, shotsDir, agents, stop };
}
