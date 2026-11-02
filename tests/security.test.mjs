// IPC senders and web permissions (electron/security.js), and who the
// credential prompt server answers (electron/askpass-server.js).
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

const APP = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const { PAGE_URL, isAppPage, distFile, trustedSender, allowPermission } = require(APP + '/electron/security.js');

const page = PAGE_URL;
const dist = path.join(APP, 'dist');

describe('isAppPage', () => {
  test("the app's page, with or without a hash or query", () => {
    assert.equal(PAGE_URL, 'app://git-octa/index.html');
    assert.ok(isAppPage(page));
    assert.ok(isAppPage(page + '#/repo'));
    assert.ok(isAppPage(page + '?x=1'));
  });

  test('other pages, hosts and schemes, including the page as a file', () => {
    for (const url of [
      'app://git-octa/other.html',
      'app://evil/index.html',
      'app://git-octa/assets/index.html',
      pathToFileURL(path.join(dist, 'index.html')).href,
      'https://git-octa/index.html',
      'https://example.com/dist/index.html',
      'http://localhost/index.html',
      'data:text/html,<p>hi</p>',
      'about:blank',
      'not a url',
      '',
      undefined,
    ])
      assert.equal(isAppPage(url), false, url);
  });
});

describe('distFile', () => {
  test('app://git-octa/ paths map into dist/', () => {
    assert.equal(distFile('app://git-octa/index.html'), path.join(dist, 'index.html'));
    assert.equal(distFile('app://git-octa/assets/index-x.js?v=1#h'), path.join(dist, 'assets', 'index-x.js'));
    assert.equal(distFile('app://git-octa/assets/a%20b.png'), path.join(dist, 'assets', 'a b.png'));
    // The URL parser resolves dot segments before they get here: still in dist/.
    assert.equal(distFile('app://git-octa/../package.json'), path.join(dist, 'package.json'));
    assert.equal(distFile('app://git-octa/%2e%2e/package.json'), path.join(dist, 'package.json'));
  });

  test('nothing outside dist/, from another host or another scheme', () => {
    for (const url of [
      'app://git-octa/assets/%2e%2e%2f%2e%2e%2fpackage.json',
      'app://git-octa/..%5c..%5cpackage.json',
      'app://git-octa/',
      'app://evil/index.html',
      'file:///etc/passwd',
      'not a url',
    ])
      assert.equal(distFile(url), null, url);
  });
});

describe('trustedSender', () => {
  const webContents = {};
  const win = { webContents, isDestroyed: () => false };
  const frame = (url, parent = null) => ({ url, parent });

  test("the main frame of the app's window, showing its page", () => {
    assert.ok(trustedSender({ sender: webContents, senderFrame: frame(page) }, win));
  });

  test('a sub frame, another page, another window, or no window', () => {
    const top = frame(page);
    assert.equal(trustedSender({ sender: webContents, senderFrame: frame(page, top) }, win), false);
    assert.equal(trustedSender({ sender: webContents, senderFrame: frame('https://example.com/') }, win), false);
    assert.equal(trustedSender({ sender: webContents, senderFrame: null }, win), false);
    assert.equal(trustedSender({ sender: {}, senderFrame: frame(page) }, win), false);
    assert.equal(trustedSender({ sender: webContents, senderFrame: frame(page) }, null), false);
    const closed = { webContents, isDestroyed: () => true };
    assert.equal(trustedSender({ sender: webContents, senderFrame: frame(page) }, closed), false);
  });
});

describe('allowPermission', () => {
  test("notifications for the app's page", () => {
    assert.ok(allowPermission('notifications', page));
  });

  test('every other permission, and notifications for any other page', () => {
    for (const p of ['media', 'geolocation', 'clipboard-read', 'openExternal', 'fullscreen', 'hid', 'usb', 'unknown'])
      assert.equal(allowPermission(p, page), false, p);
    assert.equal(allowPermission('notifications', 'https://example.com/'), false);
    assert.equal(allowPermission('notifications', undefined), false);
  });
});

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
