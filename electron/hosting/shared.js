// Helpers the hosting providers share.

const text = (v, max = 65536) => String(v ?? '').slice(0, max);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const names = (v) => (Array.isArray(v) ? v.map((x) => text(x, 256)).filter(Boolean) : []);

// The page the browser shows after a sign-in comes back to Git Octa.
const PAGE = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="font:15px system-ui,sans-serif;background:#13181a;color:#d3dcdb;display:grid;place-items:center;height:90vh;margin:0">
<div style="text-align:center"><h2 style="font-weight:500">${title}</h2><p style="color:#9aa0a6">${body}</p></div>`;

// An Error that remembers the HTTP status it came from.
function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// Full commit ids for the abbreviated ones Bitbucket Cloud lists, from the
// repository's own objects; ids it doesn't have stay as they are.
async function fullShas(repo, shas) {
  const short = [...new Set(shas.filter((s) => /^[0-9a-f]{4,39}$/i.test(s ?? '')))];
  const out = new Map();
  if (!repo || !short.length) return out;
  const { git } = require('../git/run');
  const lines = await git(repo, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], {
    input: short.map((s) => `${s}^{commit}`).join('\n') + '\n',
  }).catch(() => '');
  String(lines)
    .split('\n')
    .forEach((line, i) => {
      const [full, type] = line.split(' ');
      if (type === 'commit' && i < short.length) out.set(short[i], full);
    });
  return out;
}

// Merge methods the panel knows, in its order, from a provider's own
// strategy names: the first one the repository allows wins.
function mergeMethods(allowed, map) {
  const out = {};
  for (const [method, ids] of Object.entries(map)) out[method] = ids.some((id) => allowed.includes(id));
  return out;
}

// A browser sign-in that comes back to a one-off server on 127.0.0.1:`port`
// (0 picks a free one). `uri(redirect, state)` is the authorize page to open;
// `exchange(code, redirect)` turns the code into the login. Resolves
// { start: { mode: 'browser', uri }, cancel(), wait() } once listening; wait()
// resolves the login, or null when cancelled.
function loopbackSignIn({ port, service, uri, exchange }) {
  const http = require('node:http');
  const crypto = require('node:crypto');
  const state = crypto.randomBytes(16).toString('base64url');
  let settle;
  const result = new Promise((resolve, reject) => {
    settle = { resolve, reject };
  });
  result.catch(() => {});
  const server = http.createServer((req, res) => {
    // A one-off server: a socket kept alive past it would be reset when the next sign-in reuses the port.
    res.setHeader('Connection', 'close');
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname !== '/callback') {
      res.writeHead(404);
      return res.end();
    }
    const ok = url.searchParams.get('state') === state;
    const code = url.searchParams.get('code');
    res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
    if (!ok)
      return res.end(
        PAGE('Git Octa', 'This sign-in link is not the one Git Octa started. Connect again from Preferences.'),
      );
    if (!code) {
      res.end(PAGE('Not connected', `${service} access was not granted. You can close this tab.`));
      return settle.reject(
        new Error(
          url.searchParams.get('error') === 'access_denied'
            ? `${service} access was denied.`
            : url.searchParams.get('error_description') || `${service} did not authorize Git Octa.`,
        ),
      );
    }
    res.end(PAGE(`Git Octa is connected to ${service}`, 'You can close this tab and go back to Git Octa.'));
    settle.resolve(code);
  });
  let open = true;
  const close = () => {
    if (open) {
      open = false;
      server.close();
      server.closeAllConnections?.();
    }
  };
  const timer = setTimeout(() => settle.reject(new Error(`${service} sign-in timed out. Connect again.`)), 10 * 60000);
  return new Promise((resolve, reject) => {
    server
      .once('error', (e) => {
        clearTimeout(timer);
        reject(
          e.code === 'EADDRINUSE'
            ? new Error(`Port ${port} is in use, and ${service} sends the sign-in there. Free it and connect again.`)
            : e,
        );
      })
      .listen(port, '127.0.0.1', () => {
        const redirect = `http://127.0.0.1:${server.address().port}/callback`;
        let cancelled = false;
        resolve({
          start: { mode: 'browser', uri: uri(redirect, state) },
          cancel() {
            cancelled = true;
            settle.resolve(null);
            clearTimeout(timer);
            close();
          },
          async wait() {
            try {
              const code = await result;
              if (!code || cancelled) return null;
              return await exchange(code, redirect);
            } finally {
              clearTimeout(timer);
              close();
            }
          },
        });
      });
  });
}

// PKCE: a random verifier and its S256 challenge.
function pkce() {
  const crypto = require('node:crypto');
  const verifier = crypto.randomBytes(32).toString('base64url');
  return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') };
}

// The host, port ('' for the default) and path of a remote URL: https://host/path, ssh://git@host:port/path
// or the scp-like git@host:path.
function hostAndPath(url) {
  const s = String(url ?? '').trim();
  const scp = /^[^@/\s]+@([^:/\s]+):(?!\/)(.+)$/.exec(s);
  if (scp) return { protocol: 'ssh:', host: scp[1].toLowerCase(), port: '', path: `/${scp[2]}` };
  try {
    const u = new URL(s);
    return { protocol: u.protocol, host: u.hostname.toLowerCase(), port: u.port, path: decodeURIComponent(u.pathname) };
  } catch {
    return null;
  }
}

// A self-hosted server's address (Preferences > Integrations). Its token is
// sent there, so it must be https://, except on this computer.
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
function serverUrl(value, example) {
  let url;
  try {
    url = new URL(text(value, 2048).trim());
  } catch {
    throw new Error(`Enter the server’s address, e.g. ${example}`);
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL.has(url.hostname)))
    throw new Error('The server’s address must start with https://');
  return url;
}

// git asks GIT_ASKPASS for HTTPS credentials: is `prompt` the username or the
// password question for `origin` (a URL whose protocol and host count)?
function asks(prompt, origin) {
  const { protocol, host } = new URL(origin);
  if (prompt.startsWith(`Username for '${protocol}//${host}'`)) return 'user';
  if (new RegExp(`^Password for '${escapeRe(protocol)}//[^@'/]+@${escapeRe(host)}'`).test(prompt)) return 'pass';
  return null;
}

module.exports = {
  text,
  escapeRe,
  names,
  PAGE,
  httpError,
  fullShas,
  mergeMethods,
  loopbackSignIn,
  pkce,
  hostAndPath,
  serverUrl,
  asks,
};
