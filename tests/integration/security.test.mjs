// Who the credential prompt server (electron/askpass-server.js) answers.
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

const APP = path.resolve(import.meta.dirname, '..', '..');
const require = createRequire(import.meta.url);

// The credential prompt server (electron/askpass-server.js) answers only its
// own helper, which sends the running command's key. A connected account
// answers network commands on its own, other commands only once the user agrees.
describe('askpass', () => {
  const askpass = require(APP + '/electron/askpass-server.js');
  const helper = path.join(APP, 'electron', 'askpass.js');
  let server;
  // The prompts the page was sent, and a way to wait for the next one.
  const sent = [];
  let onSend = () => {};
  const win = {
    isDestroyed: () => false,
    webContents: {
      send: (channel, ...args) => {
        sent.push([channel, ...args]);
        onSend(args);
      },
    },
  };
  let withWindow = false;
  before(async () => {
    server = await askpass.start(
      () => (withWindow ? win : null),
      async (prompt) => (prompt.includes('github.com') ? 'connected-token' : null),
    );
  });
  after(() => server.stop());

  // The helper as git runs it, with the environment the server handed out.
  const ask = (prompt, env) =>
    new Promise((resolve) => {
      execFile(process.execPath, [helper, prompt], { env: { ...process.env, ...server.env, ...env } }, (err, stdout) =>
        resolve(err ? { code: err.code } : { code: 0, value: stdout.trim() }),
      );
    });
  // A program that found the socket and asks on its own.
  const raw = (line) =>
    new Promise((resolve) => {
      const conn = net.connect(server.env.GITOCTA_ASKPASS_SOCK, () => conn.write(line + '\n'));
      let buf = '';
      conn.setEncoding('utf8');
      conn.on('data', (d) => (buf += d));
      conn.on('close', () => resolve(buf));
      conn.on('error', () => resolve(buf));
    });
  const github = "Password for 'https://x@github.com': ";

  test('a network command gets the connected account without a dialog', async () => {
    assert.equal(server.env.GITOCTA_ASKPASS_KEY, undefined, 'no key shared by every command');
    const pass = server.grant({ auto: true, command: 'push' });
    assert.match(pass.env.GITOCTA_ASKPASS_KEY, /^[0-9a-f]{64}$/);
    assert.deepEqual(await ask(github, pass.env), { code: 0, value: 'connected-token' });
    // No answer and no window: the helper exits non-zero, as on Cancel.
    assert.deepEqual(await ask("Password for 'https://example.com': ", pass.env), { code: 1 });
    pass.revoke();
  });

  test('a local command (a hook) gets the connected account only after the user agrees', async () => {
    withWindow = true;
    const pass = server.grant({ auto: false, command: 'commit' });
    try {
      // No window: nobody can agree, so nothing comes back.
      withWindow = false;
      assert.deepEqual(await ask(github, pass.env), { code: 1 });
      withWindow = true;
      // The user types something else.
      onSend = ([id, , connected]) => {
        assert.deepEqual(connected, { command: 'commit' });
        askpass.reply(id, 'typed');
      };
      assert.deepEqual(await ask(github, pass.env), { code: 0, value: 'typed' });
      // The user cancels.
      onSend = ([id]) => askpass.reply(id, null);
      assert.deepEqual(await ask(github, pass.env), { code: 1 });
      // The page asks to use the connected account for a prompt that has none.
      onSend = ([id, , connected]) => {
        assert.equal(connected, null);
        askpass.reply(id, null, true);
      };
      assert.deepEqual(await ask("Password for 'https://example.com': ", pass.env), { code: 1 });
      // The user agrees: this prompt and the rest of the command get the token.
      onSend = ([id]) => askpass.reply(id, null, true);
      assert.deepEqual(await ask(github, pass.env), { code: 0, value: 'connected-token' });
      const before = sent.length;
      assert.deepEqual(await ask(github, pass.env), { code: 0, value: 'connected-token' });
      assert.equal(sent.length, before, 'no second dialog for the same command');
      // Another local command asks again.
      const other = server.grant({ command: 'checkout' });
      onSend = ([id]) => askpass.reply(id, null);
      assert.deepEqual(await ask(github, other.env), { code: 1 });
      other.revoke();
    } finally {
      pass.revoke();
      withWindow = false;
      onSend = () => {};
    }
  });

  test("without a key, with a finished command's key, another key or not as JSON, nothing comes back", async () => {
    const pass = server.grant({ auto: true, command: 'fetch' });
    pass.revoke();
    assert.deepEqual(await ask(github, pass.env), { code: 1 });
    assert.deepEqual(await ask(github, { GITOCTA_ASKPASS_KEY: '' }), { code: 1 });
    assert.deepEqual(await ask(github, { GITOCTA_ASKPASS_KEY: 'a'.repeat(64) }), { code: 1 });
    for (const line of [
      JSON.stringify(github),
      JSON.stringify({ prompt: github }),
      JSON.stringify({ key: 'é'.repeat(32), prompt: github }),
      JSON.stringify({ key: 42, prompt: github }),
      'not json',
    ])
      assert.equal(await raw(line), '', line);
  });

  test('requestOf', () => {
    const pass = server.grant({ auto: true, command: 'pull' });
    const key = pass.env.GITOCTA_ASKPASS_KEY;
    assert.equal(askpass.requestOf(JSON.stringify({ key, prompt: 'Username:' })).prompt, 'Username:');
    assert.equal(askpass.requestOf(JSON.stringify({ key })).prompt, 'Password:');
    assert.equal(askpass.requestOf(JSON.stringify({ key })).grant.auto, true);
    assert.equal(askpass.requestOf(JSON.stringify({ key: key.slice(1), prompt: 'x' })), null);
    assert.equal(askpass.requestOf('null'), null);
    pass.revoke();
    assert.equal(askpass.requestOf(JSON.stringify({ key })), null);
  });

  // The OS empties its temp folder while the app runs (macOS deletes files
  // older than 3 days), which takes the script and the socket with it.
  test('the next command puts back a helper the OS deleted', async () => {
    fs.rmSync(path.dirname(server.env.GIT_ASKPASS), { recursive: true, force: true });
    const pass = server.grant({ auto: true, command: 'fetch' });
    try {
      assert.ok(fs.existsSync(server.env.GIT_ASKPASS));
      if (process.platform === 'win32') return;
      // As git runs it: the script, which reaches the server's socket.
      const value = await new Promise((resolve) =>
        execFile(
          server.env.GIT_ASKPASS,
          [github],
          { env: { ...process.env, ...server.env, ...pass.env } },
          (err, out) => resolve(err ? `exit ${err.code}` : out.trim()),
        ),
      );
      assert.equal(value, 'connected-token');
    } finally {
      pass.revoke();
    }
  });
});
