// Error reports (Preferences > Privacy), off until the user turns them on.
//
// An error Git Octa can't explain (a network command that failed, a bug in the
// app, the window crashing) is written to a log on this computer. With
// "Report errors" on, it is also sent to the project's Sentry: after the user
// has seen what the report holds ("Choose what to send"), or right away with
// the details they picked. Help > Report a Problem sends one by hand.
//
// Reports never hold repository paths or names, remote URLs beyond the host,
// branch or file names, commit messages, diffs or credentials: everything is
// scrubbed before it is shown or sent, and what the review dialog shows is
// exactly what goes. Reports go through activity.request, so each one is
// listed in the Activity Log.
//
// Plain node: handlers/reports.js passes in what it needs from Electron (configure), so
// tests/reporting.test.mjs runs it without the app.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const activity = require('./activity');

// The Sentry project reports go to. A DSN is public by design (it can only
// send events). Empty: reports aren't set up in this build and nothing is
// ever sent. GITOCTA_REPORT_DSN points the tests at a local server.
const PROJECT_DSN = 'https://bfde386d3562fe84bd9e2f38df0c3ba2@o4511774128340992.ingest.de.sentry.io/4512361564995664';

const MAX_SENT = 20; // reports per session
const MAX_RECORDS = 50; // errors kept to report
const RECENT_ERRORS = 5; // listed in a report the user writes
const RECENT_COMMANDS = 20;
const LOG_MAX = 1024 * 1024;
// The app's own page (security.js): its URLs in stack traces are kept whole.
const PAGE_ORIGIN = 'app://git-octa';

/** The optional details, as Preferences > Privacy lists them. */
const DETAILS = ['git', 'stack', 'settings', 'activity'];

let ctx = {
  version: '0.0.0',
  platform: process.platform,
  osVersion: '',
  arch: process.arch,
  home: '',
  appPath: '',
  logDir: '',
  /** @type {() => { enabled: boolean, choose: boolean, fields: Record<string, boolean> }} */
  settings: () => ({ enabled: false, choose: true, fields: {} }),
  /** Folders whose paths never leave the computer (open, recent and favorite repositories). */
  repos: () => /** @type {string[]} */ ([]),
  /** @type {() => Promise<{ git?: string, gitContext?: object, settings?: object }>} */
  details: async () => ({}),
  /** There is a new error to ask about (takePending). */
  notify: () => {},
  request: activity.request,
};
const configure = (next) => {
  ctx = { ...ctx, ...next };
};

// https://<key>@<host>[/<path>]/<project> → where envelopes go and the key.
function parseDsn(value) {
  try {
    const u = new URL(value);
    const parts = u.pathname.split('/').filter(Boolean);
    const id = parts.pop();
    if (!u.username || !id) return null;
    const prefix = parts.length ? `/${parts.join('/')}` : '';
    return { key: u.username, url: `${u.protocol}//${u.host}${prefix}/api/${id}/envelope/` };
  } catch {
    return null;
  }
}
const dsn = () => parseDsn(process.env.GITOCTA_REPORT_DSN ?? PROJECT_DSN);
const available = () => !!dsn();

// --- Scrubbing -------------------------------------------------------------

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A folder as text may spell it: either slash on Windows, any case there.
function folder(dir) {
  const win = ctx.platform === 'win32';
  const body = escape(dir.replace(/[\\/]+$/, '')).replace(/\\\\|\//g, win ? '[\\\\/]' : '/');
  return new RegExp(body, win ? 'gi' : 'g');
}

/** Text with every private detail replaced by a placeholder. */
function scrub(text) {
  let s = String(text ?? '');
  // Credentials in URLs (user:token@host).
  s = s.replace(/(\b[a-z][\w+.-]*:\/\/)[^/@\s'"]+@/gi, '$1');
  // A URL keeps its scheme and host: the path names the repository.
  s = s.replace(/\b[a-z][\w+.-]*:\/\/[^/\s'"?#]+[^\s'"]*/gi, (url) =>
    url.startsWith(`${PAGE_ORIGIN}/`) ? url : `${/^[^:]+:\/\/[^/\s'"?#]+/.exec(url)[0]}/…`,
  );
  // scp-style remotes (git@host:owner/repo.git).
  s = s.replace(/\b[\w.-]+@([\w.-]+\.[a-z]{2,}):(?!\/\/)[^\s'"]+/gi, '$1:…');
  // The app's own files, then repositories (longest first, so a nested one
  // wins), then the home folder.
  if (ctx.appPath) s = s.replace(folder(ctx.appPath), '<app>');
  for (const dir of [...ctx.repos()].filter(Boolean).sort((a, b) => b.length - a.length))
    s = s.replace(folder(dir), '<repo>');
  if (ctx.home) s = s.replace(folder(ctx.home), '~');
  // Ref updates name branches: " ! [rejected] main -> main", "  a1b2..c3d4  main -> origin/main".
  s = s.replace(/^(\s*[!+*=-]?\s*\[[^\]\n]+\]\s+)\S+\s+->\s+\S+/gm, '$1<ref> -> <ref>');
  s = s.replace(/^(\s*[+]?\s*[0-9a-f]+\.\.\.?[0-9a-f]+\s+)\S+\s+->\s+\S+/gm, '$1<ref> -> <ref>');
  s = s.replace(/(couldn't find remote ref|remote ref does not exist:?|src refspec)\s+\S+/gi, '$1 <ref>');
  s = s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>');
  return s;
}

// "git -c a=b fetch --prune origin" → "git fetch"; "GET https://host/x" → "GET https://host".
function commandName(entry) {
  if (entry.kind === 'request') return scrub(entry.text).replace(/\/…$/, '');
  const words = entry.text.split(' ');
  for (let i = 1; i < words.length; i++) {
    if (words[i] === '-c' || words[i] === '-C') i++;
    else if (!words[i].startsWith('-')) return `${words[0]} ${words[i]}`;
  }
  return words[0];
}

/** Stack lines as Sentry frames, oldest first, paths scrubbed. */
function frames(stack) {
  const out = [];
  for (const line of String(stack ?? '').split('\n')) {
    const m = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(line);
    if (m) out.push({ function: m[1] || '?', filename: scrub(m[2]), lineno: +m[3], colno: +m[4], in_app: true });
  }
  return out.reverse();
}

// --- Errors ------------------------------------------------------------------

/** @type {Map<string, any>} */
const records = new Map();
const seen = new Set();
let sent = 0;
/** Errors to ask about that the page hasn't shown yet (the window may be gone). */
let pending = [];

const TITLES = {
  git: 'A git command failed',
  main: 'Git Octa ran into a problem',
  window: 'Git Octa ran into a problem',
  crash: "Git Octa's window stopped working",
};
const TYPES = { git: 'GitNetworkError', main: 'MainProcessError', window: 'WindowError', crash: 'WindowCrash' };
// JavaScript's own errors are bugs in the app, never the user's doing.
const BUG = new Set(['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'URIError', 'EvalError']);

const newId = () => crypto.randomUUID().replace(/-/g, '');
// Same problem, same issue in Sentry: numbers and hashes don't count.
const normalize = (message) =>
  String(message)
    .split('\n')[0]
    .replace(/\b[0-9a-f]{7,40}\b/gi, '#')
    .replace(/\d+/g, '#')
    .slice(0, 200);

function keep(record) {
  records.set(record.id, record);
  if (records.size > MAX_RECORDS) records.delete(records.keys().next().value);
  return record;
}

/**
 * Records an error and logs it. Returns { id, ask: true } when the user should
 * be offered a report (Report errors and Choose what to send on), { id, ask:
 * false } when it should go as it is, and null when nothing is to be sent.
 * @param {{ kind: 'git' | 'main' | 'window' | 'crash', op?: string, message: string, stack?: string }} input
 */
function capture(input) {
  const message = scrub(input.message).trim().slice(0, 4000) || 'Unknown error';
  const rec = keep({
    id: newId(),
    time: Date.now(),
    kind: input.kind,
    op: input.op ? String(input.op).slice(0, 80) : '',
    message,
    stack: input.stack ? String(input.stack).slice(0, 8000) : '',
  });
  rec.fingerprint = [rec.kind, rec.op, normalize(message)];
  writeLog(rec);
  const s = ctx.settings();
  const key = rec.fingerprint.join('|');
  if (!s.enabled || !available() || seen.has(key) || sent >= MAX_SENT) return null;
  seen.add(key);
  return { id: rec.id, ask: s.choose !== false };
}

/**
 * An error from a page request (handlers/channel.js handle()), when it is one to report:
 * a network git command that failed (run.js tags those) or a bug.
 * @param {string} op what the page asked for: the git operation or the channel
 * @param {any} error
 */
function fromRequest(op, error) {
  if (!error || error.cancelled) return null;
  if (error.network) return capture({ kind: 'git', op, message: error.message });
  if (BUG.has(error.name))
    return capture({ kind: 'main', op, message: `${error.name}: ${error.message}`, stack: error.stack });
  return null;
}

/**
 * capture() for errors no page request waits on (a crash, an uncaught error):
 * sent right away, or queued for the page to ask about.
 */
function report(input) {
  const r = capture(input);
  if (!r) return;
  if (!r.ask) {
    send(r.id).catch(() => {});
    return;
  }
  const rec = records.get(r.id);
  pending.push({ id: r.id, title: TITLES[rec.kind], message: rec.message });
  ctx.notify();
}
const takePending = () => {
  const list = pending;
  pending = [];
  return list;
};

/** A report the user writes (Help > Report a Problem). */
const startManual = () => keep({ id: newId(), time: Date.now(), kind: 'manual', op: '', message: '', stack: '' }).id;

// --- The report --------------------------------------------------------------

const osName = () => ({ darwin: 'macOS', win32: 'Windows', linux: 'Linux' })[ctx.platform] ?? ctx.platform;

async function build(id) {
  const rec = records.get(id);
  if (!rec) throw new Error('That error is no longer available to report.');
  const details = await ctx.details();
  const manual = rec.kind === 'manual';
  const fields = [];
  const add = (key, label, why, value, required = false) => value && fields.push({ key, label, why, value, required });
  if (!manual)
    add(
      'error',
      'The error',
      'What went wrong, so it can be fixed.',
      rec.op ? `${rec.op}: ${rec.message}` : rec.message,
      true,
    );
  add(
    'app',
    'Git Octa and your system',
    'To see whether it happens on one system or one version only.',
    `Git Octa ${ctx.version} on ${osName()} ${ctx.osVersion} (${ctx.arch})`,
    true,
  );
  add('git', 'Your git', 'Many fetch and push problems depend on the git in use.', details.git);
  add(
    'stack',
    'Where in Git Octa',
    "The place in Git Octa's code the error came from.",
    frames(rec.stack)
      .reverse()
      .map((f) => `${f.function} (${f.filename}:${f.lineno})`)
      .join('\n'),
  );
  add(
    'settings',
    'Related settings',
    'They change how git talks to remotes.',
    details.settings && JSON.stringify(details.settings, null, 2),
  );
  const recent = activity
    .list()
    .filter((e) => !e.read)
    .slice(-RECENT_COMMANDS);
  add(
    'activity',
    'What Git Octa did before',
    'The last commands, without their arguments, to see what led to the error.',
    recent.map((e) => `${commandName(e)}: ${e.state}${e.ms != null ? ` (${e.ms} ms)` : ''}`).join('\n'),
  );
  if (manual) {
    const errors = [...records.values()].filter((r) => r.kind !== 'manual').slice(-RECENT_ERRORS);
    add(
      'errors',
      'Recent errors',
      'Errors Git Octa ran into this session.',
      errors.map((r) => `${r.op ? `${r.op}: ` : ''}${r.message.split('\n')[0]}`).join('\n'),
    );
  }
  return { rec, details, fields };
}

/**
 * What a report holds, field by field, for the review dialog; `chosen`: the
 * optional fields ticked at first (Preferences > Privacy).
 * @param {string} id
 */
async function preview(id) {
  const { rec, fields } = await build(id);
  const saved = ctx.settings().fields ?? {};
  const chosen = fields.filter((f) => !f.required && (saved[f.key] ?? f.key === 'errors')).map((f) => f.key);
  return { id, manual: rec.kind === 'manual', available: available(), fields, chosen };
}

/**
 * The Sentry event for a report: exactly what send() sends.
 * @param {string} id
 * @param {string[]} [keys] the optional fields to include (default: as in Preferences)
 * @param {{ comment?: string, email?: string }} [extra] what the user typed
 */
async function event(id, keys, extra = {}) {
  const { rec, details, fields } = await build(id);
  const saved = ctx.settings().fields ?? {};
  const on = (key) => {
    const f = fields.find((x) => x.key === key);
    return f && (f.required || (keys ? keys.includes(key) : !!saved[key])) ? f.value : null;
  };
  const comment = String(extra.comment ?? '')
    .trim()
    .slice(0, 4000);
  const email = String(extra.email ?? '')
    .trim()
    .slice(0, 200);
  const manual = rec.kind === 'manual';
  /** @type {Record<string, any>} */
  const e = {
    event_id: rec.id,
    timestamp: rec.time / 1000,
    platform: 'node',
    level: manual ? 'info' : rec.kind === 'crash' ? 'fatal' : 'error',
    release: `git-octa@${ctx.version}`,
    environment: 'production',
    tags: { kind: rec.kind, ...(rec.op ? { operation: rec.op } : {}), os: osName(), arch: ctx.arch },
    contexts: { os: { name: osName(), version: ctx.osVersion }, app: { app_version: ctx.version } },
  };
  if (manual) e.message = { formatted: comment || 'Report a Problem' };
  else {
    const stack = on('stack') ? frames(rec.stack) : [];
    e.exception = {
      values: [
        {
          type: TYPES[rec.kind],
          value: rec.message,
          mechanism: { type: rec.kind, handled: rec.kind === 'git' },
          ...(stack.length ? { stacktrace: { frames: stack } } : {}),
        },
      ],
    };
    e.fingerprint = rec.fingerprint;
  }
  if (on('git') && details.gitContext) e.contexts.git = details.gitContext;
  const more = {};
  if (!manual && comment) more.comment = comment;
  if (on('settings')) more.settings = details.settings;
  if (on('activity')) more.activity = on('activity').split('\n');
  if (on('errors')) more.recent_errors = on('errors').split('\n');
  if (Object.keys(more).length) e.extra = more;
  if (email) e.user = { email };
  return e;
}

/**
 * Sends a report and returns the first characters of its ID, to quote to
 * support. An error goes only while Report errors is on; a report the user
 * wrote always goes, since they asked for it.
 */
async function send(id, keys, extra) {
  const target = dsn();
  if (!target) throw new Error("Error reports aren't set up in this version of Git Octa.");
  if (records.get(id)?.kind !== 'manual' && !ctx.settings().enabled)
    throw new Error('Error reports are turned off in Preferences > Privacy.');
  if (sent >= MAX_SENT) throw new Error('Git Octa has sent enough reports for this session.');
  const e = await event(id, keys, extra);
  const body = JSON.stringify(e);
  const envelope = [
    JSON.stringify({ event_id: e.event_id, sent_at: new Date().toISOString() }),
    JSON.stringify({ type: 'event', length: Buffer.byteLength(body) }),
    body,
    '',
  ].join('\n');
  const res = await ctx.request(target.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-sentry-envelope',
      'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${target.key}, sentry_client=git-octa/${ctx.version}`,
    },
    body: envelope,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`The report wasn't accepted (HTTP ${res.status}). Try again later.`);
  sent++;
  records.delete(id);
  return { reportId: e.event_id.slice(0, 8) };
}

// --- The log on this computer ------------------------------------------------

let writing = Promise.resolve();
function writeLog(rec) {
  if (!ctx.logDir) return;
  const dir = ctx.logDir;
  const file = path.join(dir, 'errors.log');
  const line = `${new Date(rec.time).toISOString()} ${rec.kind}${rec.op ? ` ${rec.op}` : ''}: ${rec.message.replace(/\n/g, '\n    ')}\n`;
  writing = writing
    .then(async () => {
      await fs.promises.mkdir(dir, { recursive: true });
      const size = await fs.promises.stat(file).then(
        (st) => st.size,
        () => 0,
      );
      if (size > LOG_MAX) await fs.promises.rename(file, path.join(dir, 'errors.1.log'));
      await fs.promises.appendFile(file, line);
    })
    .catch(() => {});
}
/** Resolves once the log has every error so far (tests). */
const flushLog = () => writing;

/** Forgets the session's errors and counts (tests). */
function reset() {
  records.clear();
  seen.clear();
  sent = 0;
  pending = [];
}

module.exports = {
  DETAILS,
  configure,
  parseDsn,
  available,
  scrub,
  frames,
  capture,
  fromRequest,
  report,
  takePending,
  startManual,
  preview,
  event,
  send,
  flushLog,
  reset,
};
