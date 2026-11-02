// Lets git and ssh ask for credentials (private HTTPS repos, SSH key
// passphrases, host-key confirmation) through a dialog in the app.
// git/ssh run GIT_ASKPASS/SSH_ASKPASS -> askpass.sh -> askpass.js, which
// relays the prompt over a private unix socket (a named pipe on Windows) to
// this server. Git for Windows runs the .sh script with its own sh.
//
// Only that helper gets an answer: every git command gets a key of its own
// (`grant`), which git and ssh hand down to the helper in their environment
// and which stops working when the command ends. Another program that finds
// the socket is refused. (A program running as the same user could still read
// a key from a running git's environment.)
//
// A connected account's token is sent without asking only to network commands
// (fetch, pull, push, clone…), which is where git needs it. Any other command
// works locally, so a prompt during one comes from something the repository
// runs: a hook (which could be asking to take the token) or an LFS download on
// checkout. The user is asked first, and a yes covers the rest of that command.
const crypto = require('node:crypto');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const pending = new Map();
// Prompts that a connected account could answer, until the user says whether to.
const connected = new Map();
let nextId = 1;

const shellQuote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;

// The keys handed out, by their SHA-256: a lookup by hash tells a caller
// nothing about a key it doesn't have.
const grants = new Map();
const digest = (key) => crypto.createHash('sha256').update(key).digest('hex');

/**
 * A key for one git command, for its environment, and `revoke` for when it
 * ends. `auto`: a connected account answers without asking (network commands).
 * @param {{ auto?: boolean, command?: string }} [opts]
 */
function grant({ auto = false, command = '' } = {}) {
  const key = crypto.randomBytes(32).toString('hex');
  const id = digest(key);
  grants.set(id, { auto, command, approved: false });
  return { env: { GITOCTA_ASKPASS_KEY: key }, revoke: () => grants.delete(id) };
}

/**
 * The prompt in a request's first line and the grant of its key, or null
 * when it carries no key that is in use.
 * @param {string} line
 */
function requestOf(line) {
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return null;
  }
  const g = typeof req?.key === 'string' && req.key ? grants.get(digest(req.key)) : null;
  if (!g) return null;
  return { grant: g, prompt: typeof req.prompt === 'string' && req.prompt ? req.prompt : 'Password:' };
}

// The page's answer: what the user typed, or (`useConnected`) the connected
// account's answer they agreed to send.
function reply(id, value, useConnected = false) {
  const done = pending.get(id);
  if (!done) return;
  pending.delete(id);
  const c = connected.get(id);
  connected.delete(id);
  if (useConnected && c) {
    c.grant.approved = true;
    return done(c.value);
  }
  done(value);
}

// `answer(prompt)` can reply without asking (a connected GitHub account).
// Resolves the environment git needs, `grant` for each command's key, and
// `stop` for when the app quits. The script and socket live in the temp
// folder, which the OS empties of old files while the app runs (macOS after
// 3 days): `grant` puts back whatever went missing before git needs it.
async function start(getWindow, answer = async () => null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-octa-'));
  const sock =
    process.platform === 'win32' ? `\\\\.\\pipe\\${path.basename(dir)}-askpass` : path.join(dir, 'askpass.sock');
  // Packaged builds keep askpass.js outside app.asar, where node can run it.
  const helper = path.join(__dirname, 'askpass.js').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);

  const onConnection = (conn) => {
    let buf = '';
    let asked = false;
    conn.setEncoding('utf8');
    conn.on('data', (chunk) => {
      buf += chunk;
      const nl = buf.indexOf('\n');
      if (asked || nl === -1) return;
      asked = true;
      const req = requestOf(buf.slice(0, nl));
      if (!req) return conn.destroy();
      const { grant: g, prompt } = req;
      const id = nextId++;
      pending.set(id, (value) => conn.end(JSON.stringify({ value }) + '\n'));
      conn.on('close', () => {
        pending.delete(id);
        connected.delete(id);
      });
      answer(prompt)
        .catch(() => null)
        .then((value) => {
          if (value != null && (g.auto || g.approved)) return reply(id, value);
          const win = getWindow();
          if (!win || win.isDestroyed()) return reply(id, null);
          if (value != null) connected.set(id, { value, grant: g });
          win.webContents.send('askpass:prompt', id, prompt, value != null ? { command: g.command } : null);
        });
    });
    conn.on('error', () => {});
  };
  let server = net.createServer(onConnection);
  await new Promise((resolve, reject) => server.once('error', reject).listen(sock, resolve));

  const script = path.join(dir, 'askpass.sh');
  const writeScript = () =>
    fs.writeFileSync(
      script,
      `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${shellQuote(process.execPath)} ${shellQuote(helper)} "$@"\n`,
      { mode: 0o700 },
    );
  writeScript();

  // A named pipe is not a file, so on Windows only the script can go missing.
  // listen() creates the socket before it returns.
  function restore() {
    const lostSock = process.platform !== 'win32' && !fs.existsSync(sock);
    if (!lostSock && fs.existsSync(script)) return;
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (!fs.existsSync(script)) writeScript();
      if (lostSock) {
        server.close();
        server = net.createServer(onConnection).on('error', () => {});
        server.listen(sock);
      }
    } catch {
      /* git reports the missing helper as before */
    }
  }

  return {
    env: {
      GIT_ASKPASS: script,
      SSH_ASKPASS: script,
      SSH_ASKPASS_REQUIRE: 'force',
      GITOCTA_ASKPASS_SOCK: sock,
    },
    grant: (opts) => {
      restore();
      return grant(opts);
    },
    stop: () => {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

module.exports = { start, reply, grant, requestOf };
