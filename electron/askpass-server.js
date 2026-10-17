// Lets git and ssh ask for credentials (private HTTPS repos, SSH key
// passphrases, host-key confirmation) through a dialog in the app.
// git/ssh run GIT_ASKPASS/SSH_ASKPASS -> askpass.sh -> askpass.js, which
// relays the prompt over a private unix socket (a named pipe on Windows) to
// this server. Git for Windows runs the .sh script with its own sh.
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app } = require('electron');

const pending = new Map();
let nextId = 1;

const shellQuote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;

function reply(id, value) {
  const done = pending.get(id);
  if (!done) return;
  pending.delete(id);
  done(value);
}

// `answer(prompt)` can reply without asking (a connected GitHub account).
async function start(getWindow, answer = async () => null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-octa-'));
  const sock =
    process.platform === 'win32' ? `\\\\.\\pipe\\${path.basename(dir)}-askpass` : path.join(dir, 'askpass.sock');
  // Packaged builds keep askpass.js outside app.asar, where node can run it.
  const helper = path.join(__dirname, 'askpass.js').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);

  const server = net.createServer((conn) => {
    let buf = '';
    let asked = false;
    conn.setEncoding('utf8');
    conn.on('data', (chunk) => {
      buf += chunk;
      const nl = buf.indexOf('\n');
      if (asked || nl === -1) return;
      asked = true;
      let prompt = 'Password:';
      try {
        prompt = JSON.parse(buf.slice(0, nl));
      } catch {
        // keep the default prompt
      }
      const id = nextId++;
      pending.set(id, (value) => conn.end(JSON.stringify({ value }) + '\n'));
      conn.on('close', () => pending.delete(id));
      answer(prompt)
        .catch(() => null)
        .then((value) => {
          if (value != null) return reply(id, value);
          const win = getWindow();
          if (!win || win.isDestroyed()) return reply(id, null);
          win.webContents.send('askpass:prompt', id, prompt);
        });
    });
    conn.on('error', () => {});
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(sock, resolve));

  const script = path.join(dir, 'askpass.sh');
  fs.writeFileSync(
    script,
    `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${shellQuote(process.execPath)} ${shellQuote(helper)} "$@"\n`,
    { mode: 0o700 },
  );

  app.on('will-quit', () => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  return { GIT_ASKPASS: script, SSH_ASKPASS: script, SSH_ASKPASS_REQUIRE: 'force', GITOCTA_ASKPASS_SOCK: sock };
}

module.exports = { start, reply };
