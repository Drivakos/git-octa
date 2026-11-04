// @ts-check
// Asking the user before a coding agent discards or rewrites something
// (Preferences ▸ Coding Agents ▸ Ask before agents discard or rewrite). The
// MCP server (mcp.js) runs apart from the app, so it asks over a local socket
// (a named pipe on Windows) that the running app listens on. Both find it from
// the app's userData folder, so each profile has its own.
//
// One request per connection: the server sends a line of JSON { agent, repo,
// action } and gets back { allow }. Closing the connection withdraws the
// question. This is a guard against an agent's mistakes, not a security
// boundary: anything that runs as the user can run git without asking. So the
// app only ever answers yes or no; it never acts on what a request says.
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

// How long the server waits for an answer before it takes it as a no.
const TIMEOUT_MS = 5 * 60 * 1000;
// Unix socket paths are cut at 104 bytes on macOS, 108 on Linux.
const MAX_SOCKET_PATH = 100;

/**
 * The socket for the app with this userData folder.
 * @param {string} userData @param {NodeJS.Platform} [platform]
 */
function socketPath(userData, platform = process.platform) {
  const id = crypto.createHash('sha256').update(path.resolve(userData)).digest('hex').slice(0, 16);
  if (platform === 'win32') return `\\\\.\\pipe\\git-octa-agents-${id}`;
  const inData = path.join(userData, 'agents.sock');
  return Buffer.byteLength(inData) <= MAX_SOCKET_PATH ? inData : path.join(os.tmpdir(), `git-octa-agents-${id}.sock`);
}

/**
 * The request, or null when it isn't one.
 * @param {string} line @returns {{ agent: string, repo: string, action: string } | null}
 */
function parse(line) {
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return null;
  }
  const ok = (/** @type {unknown} */ v, /** @type {number} */ max) =>
    typeof v === 'string' && v.length > 0 && v.length <= max && !/[\0\r]/.test(v);
  if (!req || !ok(req.agent, 100) || !ok(req.repo, 4096) || !ok(req.action, 500)) return null;
  return { agent: req.agent, repo: req.repo, action: req.action };
}

/**
 * The app's side: listens until `stop`. `ask(request, signal)` shows the
 * question and resolves true to allow; `signal` aborts when the server stops
 * waiting. Questions are asked one at a time, in the order they came.
 * @param {string} userData
 * @param {(req: { agent: string, repo: string, action: string }, signal: AbortSignal) => Promise<boolean>} ask
 */
async function serve(userData, ask) {
  const sock = socketPath(userData);
  // The app holds the single-instance lock, so a socket file left here is
  // from a Git Octa that has quit.
  if (process.platform !== 'win32') fs.rmSync(sock, { force: true });
  let queue = Promise.resolve();
  const server = net.createServer((conn) => {
    const gone = new AbortController();
    conn.on('close', () => gone.abort());
    conn.on('error', () => {});
    conn.setEncoding('utf8');
    let buf = '';
    let asked = false;
    conn.on('data', (chunk) => {
      buf += chunk;
      const nl = buf.indexOf('\n');
      if (asked || nl === -1) return;
      asked = true;
      const req = parse(buf.slice(0, nl));
      if (!req) return conn.destroy();
      queue = queue.then(async () => {
        if (gone.signal.aborted) return;
        const allow = await ask(req, gone.signal).catch(() => false);
        if (!gone.signal.aborted) conn.end(`${JSON.stringify({ allow: allow === true })}\n`);
      });
    });
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(sock, () => resolve(undefined)));
  if (process.platform !== 'win32') fs.chmodSync(sock, 0o600);
  return {
    stop: () => {
      server.close();
      if (process.platform !== 'win32') fs.rmSync(sock, { force: true });
    },
  };
}

/**
 * The MCP server's side: asks the app and resolves 'allowed', 'denied',
 * 'closed' (no Git Octa listening) or 'timeout'.
 * @param {string} userData @param {{ agent: string, repo: string, action: string }} req
 * @param {{ timeout?: number }} [opts]
 * @returns {Promise<'allowed' | 'denied' | 'closed' | 'timeout'>}
 */
function request(userData, req, { timeout = TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    let connected = false;
    let buf = '';
    const done = (/** @type {'allowed' | 'denied' | 'closed' | 'timeout'} */ result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      conn.destroy();
      resolve(result);
    };
    const conn = net.connect(socketPath(userData));
    const timer = setTimeout(() => done('timeout'), timeout);
    conn.setEncoding('utf8');
    conn.on('connect', () => {
      connected = true;
      conn.write(`${JSON.stringify(req)}\n`);
    });
    conn.on('data', (chunk) => {
      buf += chunk;
      const nl = buf.indexOf('\n');
      if (nl === -1) return;
      let reply;
      try {
        reply = JSON.parse(buf.slice(0, nl));
      } catch {
        reply = null;
      }
      done(reply?.allow === true ? 'allowed' : 'denied');
    });
    // Refused or missing socket: Git Octa isn't running. A connection the app
    // ends without answering (it quit) counts as a no.
    conn.on('error', () => done(connected ? 'denied' : 'closed'));
    conn.on('close', () => done(connected ? 'denied' : 'closed'));
  });
}

module.exports = { socketPath, serve, request, parse, TIMEOUT_MS };
