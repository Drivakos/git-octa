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

module.exports = { text, escapeRe, names, PAGE, httpError, fullShas, mergeMethods };
