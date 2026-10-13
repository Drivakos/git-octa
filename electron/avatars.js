// GitHub profile pictures for commit authors.
// - GitHub noreply emails ("123+user@users.noreply.github.com") map straight
//   to an avatar URL, with no request.
// - Other emails: when the repository has a github.com remote, ask the GitHub
//   API for the newest commit by that email; GitHub returns the account it
//   belongs to. Uses GITHUB_TOKEN / GH_TOKEN or `gh auth token` when present
//   (private repositories, 5000 requests/hour instead of 60).
// Found URLs are kept in userData/avatars.json; misses only for this session.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const git = require('./git');

const NOREPLY = /^(?:(\d+)\+)?([a-z\d][a-z\d-]{0,38})@users\.noreply\.github\.com$/i;
const GITHUB_REMOTE = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;
const SIZE = 80;
const MAX_PARALLEL = 4;

const cacheFile = () => path.join(app.getPath('userData'), 'avatars.json');
let hits = null; // email -> url
const misses = new Set(); // `${slug}\0${email}`
const inflight = new Map();
const slugs = new Map(); // repo -> 'owner/name' | null
let tokenPromise = null;
let blockedUntil = 0; // rate limited until (ms)
let running = 0;
const queue = [];

function loadHits() {
  if (!hits) {
    try { hits = JSON.parse(fs.readFileSync(cacheFile(), 'utf8')); } catch { hits = {}; }
  }
  return hits;
}

function saveHit(email, url) {
  loadHits()[email] = url;
  try { fs.writeFileSync(cacheFile(), JSON.stringify(hits)); } catch { /* cache only */ }
}

function token() {
  tokenPromise ??= new Promise((resolve) => {
    const env = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
    if (env) return resolve(env.trim());
    // Apps started from the Dock don't get the shell's PATH.
    const bins = ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh'];
    const next = (i) => {
      if (i >= bins.length) return resolve('');
      execFile(bins[i], ['auth', 'token', '--hostname', 'github.com'], { timeout: 5000 }, (err, out) => {
        if (err) next(i + 1); else resolve(out.trim());
      });
    };
    next(0);
  });
  return tokenPromise;
}

async function repoSlug(repo) {
  if (!slugs.has(repo)) {
    const remotes = await git.ops.remotes(repo).catch(() => []);
    const ordered = [...remotes.filter((r) => r.name === 'origin'), ...remotes.filter((r) => r.name !== 'origin')];
    const m = ordered.map((r) => GITHUB_REMOTE.exec(r.url)).find(Boolean);
    slugs.set(repo, m ? `${m[1]}/${m[2]}` : null);
  }
  return slugs.get(repo);
}

function limited(fn) {
  return new Promise((resolve, reject) => {
    const start = () => {
      running++;
      fn().then(resolve, reject).finally(() => { running--; queue.shift()?.(); });
    };
    if (running < MAX_PARALLEL) start(); else queue.push(start);
  });
}

async function fromApi(repo, slug, email) {
  if (Date.now() < blockedUntil) return { url: null, final: false };
  const sha = await git.authorCommit(repo, email);
  if (!sha) return { url: null, final: true };
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'git-octa' };
  const tok = await token();
  if (tok) headers.Authorization = `Bearer ${tok}`;
  const res = await fetch(`https://api.github.com/repos/${slug}/commits/${sha}`, { headers, signal: AbortSignal.timeout(10000) });
  if (res.status === 403 || res.status === 429) {
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    blockedUntil = reset ? reset * 1000 : Date.now() + 10 * 60 * 1000;
    return { url: null, final: false };
  }
  if (!res.ok) return { url: null, final: true };
  const avatar = (await res.json())?.author?.avatar_url;
  if (!avatar) return { url: null, final: true };
  const url = new URL(avatar);
  url.searchParams.set('s', String(SIZE));
  return { url: url.toString(), final: true };
}

async function lookup(repo, rawEmail) {
  const email = String(rawEmail ?? '').trim().toLowerCase();
  if (!email) return null;
  const m = NOREPLY.exec(email);
  if (m) return m[1] ? `https://avatars.githubusercontent.com/u/${m[1]}?s=${SIZE}` : `https://avatars.githubusercontent.com/${m[2]}?s=${SIZE}`;
  const cached = loadHits()[email];
  if (cached) return cached;
  const slug = repo ? await repoSlug(repo) : null;
  if (!slug) return null;
  const key = `${slug}\0${email}`;
  if (misses.has(key)) return null;
  if (!inflight.has(key)) {
    inflight.set(key, limited(() => fromApi(repo, slug, email))
      .catch(() => ({ url: null, final: false }))
      .then(({ url, final }) => {
        inflight.delete(key);
        if (url) saveHit(email, url);
        else if (final) misses.add(key);
        return url;
      }));
  }
  return inflight.get(key);
}

module.exports = { lookup };
