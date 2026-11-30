// Main-process modules that run without Electron, where they reach outside
// the process: the approval socket, the credential prompt server, ssh-keygen,
// git, and tools found only through the user's shell.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

const APP = path.resolve(import.meta.dirname, '..', '..');
const require = createRequire(import.meta.url);
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'git-octa-main-')));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const posix = process.platform !== 'win32';

describe('agent approval', () => {
  const approval = require(APP + '/electron/agent-approval.js');

  test('an answer that is not JSON counts as a no', { skip: !posix && 'unix socket' }, async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'ap-'));
    const server = net.createServer((c) => c.end('yes please\n'));
    await new Promise((r) => server.listen(approval.socketPath(dir), r));
    try {
      assert.equal(await approval.request(dir, { agent: 'a', repo: '/r', action: 'x' }, { timeout: 5000 }), 'denied');
    } finally {
      server.close();
    }
  });
});

describe('agents found through the shell', { skip: !posix && 'shell stand-ins' }, () => {
  const agents = require(APP + '/electron/agents.js');
  const saved = { shell: process.env.SHELL, bin: process.env.GITOCTA_CODEX_BIN, paths: agents.AGENTS.codex.paths };
  const shell = path.join(tmp, 'login-shell');
  before(() => {
    delete process.env.GITOCTA_CODEX_BIN;
    // A folder where a tool would be is not the tool.
    agents.AGENTS.codex.paths = [path.join(tmp, 'missing-codex'), tmp];
    process.env.SHELL = shell;
  });
  after(() => {
    process.env.SHELL = saved.shell;
    if (saved.bin === undefined) delete process.env.GITOCTA_CODEX_BIN;
    else process.env.GITOCTA_CODEX_BIN = saved.bin;
    agents.AGENTS.codex.paths = saved.paths;
  });

  test("a tool not in its usual places is found on the login shell's PATH", async () => {
    // Startup files may print before the answer: the last absolute path wins.
    fs.writeFileSync(shell, `#!/bin/sh\necho "Welcome"\necho "/opt/tools/codex"\n`, { mode: 0o755 });
    assert.equal(await agents.find('codex'), '/opt/tools/codex');
    fs.writeFileSync(shell, '#!/bin/sh\necho "Welcome"\n', { mode: 0o755 });
    assert.equal(await agents.find('codex'), null);
    fs.writeFileSync(shell, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    assert.equal(await agents.find('codex'), null);
  });

  test("Codex's registration that is not JSON counts as added, but not pointing at this app", async () => {
    const bin = path.join(tmp, 'codex-garbled');
    fs.writeFileSync(bin, '#!/bin/sh\necho "not json"\n', { mode: 0o755 });
    process.env.GITOCTA_CODEX_BIN = bin;
    try {
      const s = await agents.status('codex', '/x/git-octa');
      assert.equal(s.added, true);
      assert.equal(s.current, false);
    } finally {
      delete process.env.GITOCTA_CODEX_BIN;
    }
  });
});

test(
  'askpass: a helper that cannot be put back leaves git to report it',
  { skip: (!posix || process.getuid?.() === 0) && 'folder permissions' },
  async () => {
    const askpass = require(APP + '/electron/askpass-server.js');
    const server = await askpass.start(() => null);
    const dir = path.dirname(server.env.GIT_ASKPASS);
    try {
      fs.rmSync(server.env.GIT_ASKPASS);
      fs.chmodSync(dir, 0o500);
      const g = server.grant();
      assert.ok(g.env.GITOCTA_ASKPASS_KEY);
      assert.equal(fs.existsSync(server.env.GIT_ASKPASS), false);
    } finally {
      fs.chmodSync(dir, 0o700);
      server.stop();
    }
  },
);

test(
  "ssh keys: a key ssh-keygen can't write says why",
  { skip: (!posix || process.getuid?.() === 0) && 'folder permissions' },
  async () => {
    const sshKeys = require(APP + '/electron/ssh-keys.js');
    const dir = path.join(tmp, 'ssh');
    fs.mkdirSync(dir, { mode: 0o500 });
    const saved = process.env.GITOCTA_SSH_DIR;
    process.env.GITOCTA_SSH_DIR = dir;
    try {
      await assert.rejects(sshKeys.generate(), /^Error: Couldn't generate the key: /);
    } finally {
      fs.chmodSync(dir, 0o700);
      if (saved === undefined) delete process.env.GITOCTA_SSH_DIR;
      else process.env.GITOCTA_SSH_DIR = saved;
    }
  },
);

test(
  'askpass: with nobody to answer and no window, git gets no password',
  { skip: !posix && 'unix socket' },
  async () => {
    const askpass = require(APP + '/electron/askpass-server.js');
    const server = await askpass.start(() => null);
    const { env } = server.grant();
    try {
      const answer = await new Promise((resolve, reject) => {
        let out = '';
        const c = net.connect(server.env.GITOCTA_ASKPASS_SOCK, () =>
          c.write(`${JSON.stringify({ key: env.GITOCTA_ASKPASS_KEY, prompt: 'Password for x:' })}\n`),
        );
        c.setEncoding('utf8').on('data', (d) => (out += d));
        c.on('end', () => resolve(JSON.parse(out)));
        c.on('error', reject);
      });
      assert.deepEqual(answer, { value: null });
    } finally {
      server.stop();
    }
  },
);

test("avatars: other addresses in a GitHub repository use GitHub's lookup by email", async () => {
  const { execFileSync } = await import('node:child_process');
  const avatars = require(APP + '/electron/avatars.js');
  const repo = fs.mkdtempSync(path.join(tmp, 'gh-'));
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/ada/engine.git']);
  assert.equal(
    await avatars.lookup(repo, 'Ada@Example.com'),
    'https://avatars.githubusercontent.com/u/e?email=ada%40example.com&s=80',
  );
  assert.equal(await avatars.lookup(fs.mkdtempSync(path.join(tmp, 'none-')), 'ada@example.com'), null);
});
