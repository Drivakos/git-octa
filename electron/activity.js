// The activity log (status bar > Activity Log): every command the app runs
// (git, ssh, gpg) and every request to a hosting service, AI provider or the
// update check. Kept in memory for this session only. Credentials in command
// lines and URLs are masked; request bodies and command input are never kept.
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');

// Reads come in bursts on every refresh, so they have their own limit and
// never push out the commands that change something.
const MAX = { read: 1500, other: 1000 };
const entries = [];
const counts = { read: 0, other: 0 };
let nextId = 1;
let listener = () => {};
// The list capture() fills while its function runs.
const capturing = new AsyncLocalStorage();
const onChange = (fn) => {
  listener = fn;
};

// The first lines of an error, enough to see what went wrong.
const brief = (text) => {
  const lines = String(text).trim().split('\n').slice(0, 6).join('\n');
  return lines.length > 600 ? `${lines.slice(0, 600)}…` : lines;
};

/** @param {{ kind: 'command' | 'request', text: string, repo?: string | null, read?: boolean }} entry */
function add(entry) {
  const e = {
    id: nextId++,
    time: Date.now(),
    state: 'running',
    ms: null,
    error: null,
    repo: null,
    read: false,
    ...entry,
  };
  const bucket = e.read ? 'read' : 'other';
  entries.push(e);
  capturing.getStore()?.push(e);
  if (++counts[bucket] > MAX[bucket]) {
    entries.splice(
      entries.findIndex((x) => x.read === e.read),
      1,
    );
    counts[bucket]--;
  }
  listener();
  return {
    /** @param {unknown} [error] */
    done(error) {
      if (e.state !== 'running') return;
      e.ms = Date.now() - e.time;
      e.state = error ? 'failed' : 'ok';
      if (error) e.error = brief(error instanceof Error ? error.message : error);
      listener();
    },
  };
}

const list = () => entries.map((e) => ({ ...e }));

/**
 * Runs `fn`, adding to `into` every entry logged while it runs, also in work
 * it started (the MCP server keeps a tool call's commands this way). The
 * entries are the log's own, so they show how each one ended.
 * @template T @param {object[]} into @param {() => Promise<T>} fn @returns {Promise<T>}
 */
const capture = (into, fn) => capturing.run(into, fn);

// Config keys whose values are secrets (`-c http.extraHeader=Authorization: …`).
const SECRET_KEY = /auth|token|password|passwd|secret|header|cookie|credential/i;
// user:password@ (or token@) in an http(s) URL.
const maskUrl = (s) => s.replace(/(https?:\/\/)[^/@\s]+@/gi, '$1***@');
const quote = (a) => (a !== '' && /^[\w@%+=:,./~^-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);

// A command as one shell-quoted line. `hide` lists `-c key=value` pairs the
// app always adds, left out to keep lines readable.
function commandLine(cmd, args, hide = new Set()) {
  const out = [path.basename(cmd).replace(/\.exe$/i, '')];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-c' && i + 1 < args.length) {
      const kv = args[++i];
      if (hide.has(kv)) continue;
      const eq = kv.indexOf('=');
      out.push('-c', eq > 0 && SECRET_KEY.test(kv.slice(0, eq)) ? `${kv.slice(0, eq)}=***` : maskUrl(kv));
    } else out.push(maskUrl(a));
  }
  const line = out.map(quote).join(' ');
  return line.length > 2000 ? `${line.slice(0, 2000)}…` : line;
}

// fetch, logged as "GET https://host/path" (no query string: it can carry
// tokens) and failed when the response isn't 2xx.
// `read`: a request that changes nothing (kept with the reads, see MAX).
async function request(url, init = {}, { read = false } = {}) {
  let shown = String(url);
  try {
    const u = new URL(shown);
    shown = `${u.origin}${u.pathname}`;
  } catch {
    // not a URL: fetch will say so
  }
  const log = add({ kind: 'request', text: `${init.method ?? 'GET'} ${maskUrl(shown)}`, read });
  try {
    const res = await fetch(url, init);
    log.done(res.ok ? null : `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`);
    return res;
  } catch (e) {
    log.done(e);
    throw e;
  }
}

module.exports = { add, list, onChange, capture, brief, commandLine, request };
