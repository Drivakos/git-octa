// Usage: node tests/run-ui.mjs [test.mjs] (default ui.e2e.mjs; a path outside tests/ works too). Rebuilds the
// fixture, runs the app with isolated data and git config, then runs the test.
// GITOCTA_APP_BIN runs a packaged build instead (e.g. release/linux-unpacked/git-octa).
// Plain Node, so it runs the same on macOS, Linux and Windows.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const T = import.meta.dirname;
const APP = path.dirname(T);
const S = path.join(T, '.out');
const F = path.join(S, 'fixture');
const win = process.platform === 'win32';
const test = process.argv[2] ?? 'ui.e2e.mjs';

const agents = path.join(S, 'agents');
const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: path.join(S, 'gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Ada Lovelace',
  GIT_AUTHOR_EMAIL: 'ada@example.com',
  GIT_COMMITTER_NAME: 'Ada Lovelace',
  GIT_COMMITTER_EMAIL: 'ada@example.com',
  // A private GPG home, so generating keys never touches the user's keyring.
  GNUPGHOME: path.join(S, 'gnupg'),
  // Keys generated under Preferences > SSH go here, not ~/.ssh.
  GITOCTA_SSH_DIR: path.join(S, 'ssh'),
  // GitHub requests go to the test's mock server, with a fake token (never the
  // user's own GitHub CLI login).
  GITOCTA_GITHUB_API: 'http://127.0.0.1:9473',
  GH_TOKEN: 'octa-test-token',
  // "Connect to GitHub" signs in against the same mock, and the connected token
  // answers git's HTTPS prompts for the local auth server.
  GITOCTA_GITHUB_WEB: 'http://127.0.0.1:9473',
  GITOCTA_GITHUB_CLIENT_ID: 'octa-test-client',
  GITOCTA_GITHUB_GIT: 'http://127.0.0.1:9471',
  // Bitbucket Cloud requests go to another mock; its saved API token answers
  // git's HTTPS prompts for the same local auth server.
  GITOCTA_BITBUCKET_API: 'http://127.0.0.1:9474/2.0',
  GITOCTA_BITBUCKET_WEB: 'http://127.0.0.1:9474',
  GITOCTA_BITBUCKET_GIT: 'http://127.0.0.1:9471',
  // Preferences > Coding Agents: stand-in agent tools (never the user's own
  // Claude Code or Codex config) and a git-octa command of the tests' own.
  GITOCTA_CLAUDE_BIN: path.join(agents, win ? 'claude.cmd' : 'claude'),
  GITOCTA_CODEX_BIN: 'none',
  GITOCTA_CLI_TARGET: path.join(agents, 'bin', 'git-octa'),
  // New Agent Task runs its start script with sh instead of opening a terminal window.
  ...(win ? {} : { GITOCTA_AGENT_TERMINAL: '/bin/sh' }),
  // Error reports go to the test's stand-in for Sentry (Preferences > Privacy).
  GITOCTA_REPORT_DSN: 'http://testkey@127.0.0.1:9476/1',
  // Empty values turn off the built-in OAuth client, so the token path is tested.
  GITOCTA_BITBUCKET_CLIENT_ID: '',
  GITOCTA_BITBUCKET_CLIENT_SECRET: '',
};
delete env.GITHUB_TOKEN;

for (const d of [F, path.join(S, 'shots'), path.join(S, 'userdata'), env.GNUPGHOME, env.GITOCTA_SSH_DIR, agents])
  fs.rmSync(d, { recursive: true, force: true });
fs.mkdirSync(F, { recursive: true });
fs.mkdirSync(path.join(S, 'userdata'), { recursive: true });
fs.mkdirSync(env.GNUPGHOME, { mode: 0o700 });
fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '');

// The fixture: three commits on main, a merged feature branch, a tag, an
// unmerged branch, edits to app.txt, an untracked file and a bare clone.
const demo = path.join(F, 'demo');
const git = (...a) => execFileSync('git', a, { cwd: demo, env, stdio: 'ignore' });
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
execFileSync('git', ['clone', '-q', '--bare', 'demo', 'private.git'], { cwd: F, env, stdio: 'ignore' });

// The stand-in Claude Code: keeps the registered server command in a file and
// answers `mcp get / add / remove` as the real one does. A Node script behind
// a shell script (or a .cmd on Windows), since agents.js runs it directly.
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
if (win) fs.writeFileSync(env.GITOCTA_CLAUDE_BIN, `@"${process.execPath}" "%~dp0claude-stub.cjs" %*\r\n`);
else
  fs.writeFileSync(env.GITOCTA_CLAUDE_BIN, `#!/bin/sh\nexec "${process.execPath}" "${agents}/claude-stub.cjs" "$@"\n`, {
    mode: 0o755,
  });

fs.writeFileSync(path.join(S, 'userdata', 'recent.json'), JSON.stringify([demo]));

const log = (name) => fs.openSync(path.join(S, name), 'w');
const server = spawn(
  process.execPath,
  [
    path.join(T, 'auth-git-server.mjs'),
    F,
    '9471',
    'x-access-token:gho_octatest,x-bitbucket-api-token-auth:bb-test-token',
  ],
  { env, stdio: ['ignore', log('gitserver.log'), log('gitserver.log')] },
);

// The electron package exports its binary's path for this platform. On a
// fresh install it first downloads the binary, printing progress to stdout, so
// that happens in a separate run.
spawnSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(APP, 'node_modules', 'electron'))})`], {
  stdio: ['ignore', 2, 2],
});
const electron = createRequire(path.join(APP, 'package.json'))('electron');
const launch = process.env.GITOCTA_APP_BIN ? [process.env.GITOCTA_APP_BIN] : [electron, APP];

// Keep the window rendering while other windows cover it: Chromium otherwise
// pauses animation frames there, and steps that wait for one time out.
// --inspect: the main process, where the tests answer native file dialogs.
const appOut = log('electron.log');
const appProc = spawn(
  launch[0],
  [
    ...launch.slice(1),
    '--remote-debugging-port=9339',
    '--inspect=9340',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
  ],
  {
    env: { ...env, GITOCTA_USER_DATA: path.join(S, 'userdata'), GITOCTA_DEBUG: '1' },
    stdio: ['ignore', appOut, appOut],
  },
);

// How the tests start a second Git Octa (`git-octa <path>` while one runs).
const r = spawnSync(
  process.execPath,
  ['--no-warnings', path.resolve(T, test), '9339', F, path.join(S, 'shots'), '9471'],
  {
    env: { ...env, OCTA_LAUNCH: JSON.stringify(launch), OCTA_USER_DATA: path.join(S, 'userdata') },
    stdio: 'inherit',
  },
);

const exited = (p) => new Promise((res) => (p.exitCode !== null || p.signalCode ? res() : p.once('exit', res)));
appProc.kill();
server.kill();
await Promise.race([Promise.all([exited(appProc), exited(server)]), new Promise((res) => setTimeout(res, 5000))]);
spawnSync('gpgconf', ['--kill', 'gpg-agent'], { env, stdio: 'ignore' });
process.exit(r.status ?? 1);
