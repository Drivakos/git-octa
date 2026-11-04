export const short = (sha) => (sha ? sha.slice(0, 7) : '');

const UNITS = [
  [31536000, 'year'],
  [2592000, 'month'],
  [604800, 'week'],
  [86400, 'day'],
  [3600, 'hour'],
  [60, 'minute'],
];

export function relTime(sec) {
  const d = Date.now() / 1000 - sec;
  for (const [s, unit] of UNITS) {
    if (d >= s) {
      const v = Math.floor(d / s);
      return `${v} ${unit}${v > 1 ? 's' : ''} ago`;
    }
  }
  return 'just now';
}

export const fullDate = (sec) => new Date(sec * 1000).toLocaleString();

// A size on disk: "812 B", "14.2 KB", "3.1 MB", "1.2 GB".
export const fileSize = (n) =>
  n < 1024
    ? `${n} B`
    : n < 1024 ** 2
      ? `${(n / 1024).toFixed(1)} KB`
      : n < 1024 ** 3
        ? `${(n / 1024 ** 2).toFixed(1)} MB`
        : `${(n / 1024 ** 3).toFixed(1)} GB`;

export function initials(name = '') {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export function hue(str = '') {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h % 360;
}

// An anchored .gitignore pattern matching exactly this path.
export const ignorePattern = (p) => `/${p.replace(/[\\*?[]/g, '\\$&').replace(/ $/, '\\ ')}`;

export function splitPath(p) {
  const i = p.lastIndexOf('/');
  return i === -1 ? ['', p] : [p.slice(0, i + 1), p.slice(i + 1)];
}

export function trackCounts(track = '') {
  const ahead = /ahead (\d+)/.exec(track);
  const behind = /behind (\d+)/.exec(track);
  return { ahead: ahead ? Number(ahead[1]) : 0, behind: behind ? Number(behind[1]) : 0, gone: track === 'gone' };
}

// The name the user gave a stash ("On main: fix login" → "fix login"); null
// for git's default "WIP on main: <sha> <subject>".
export function stashName(message = '') {
  const m = /^On [^:]+: (.*)$/s.exec(message);
  return m ? m[1].trim() : null;
}

// "Co-authored-by: Name <email>" trailers, read for the
// commit panel's "Co-authors:" row. Each person once, by email: squashed
// commits often repeat the same trailer.
export function coauthors(message = '') {
  const seen = new Set();
  return [...message.matchAll(/^co-authored-by:\s*([^\s<>]+(?:\s+[^\s<>]+)*)\s*<([^<>]+)>/gim)]
    .map(([, name, email]) => ({ name, email }))
    .filter(({ email }) => {
      const key = email.trim().toLowerCase();
      return !seen.has(key) && seen.add(key);
    });
}

// "/Users/me/code/app" -> the text before the first folder, then each folder
// with the full path to it. "C:" opens "C:\".
export function pathCrumbs(p) {
  const sep = p.includes('\\') && !p.includes('/') ? '\\' : '/';
  const parts = p.split(sep);
  const lead = sep.repeat(Math.max(0, parts.findIndex(Boolean)));
  const crumbs = [];
  parts.forEach((label, i) => {
    if (!label) return;
    const to = parts.slice(0, i + 1).join(sep);
    crumbs.push({ label, path: /^[A-Za-z]:$/.test(to) ? to + sep : to });
  });
  return { lead, sep, crumbs };
}

// git's note of what moved HEAD, in plain words; anything else as git wrote it.
export function reflogAction(action) {
  const sha = (s) => (/^[0-9a-f]{40,64}$/.test(s) ? short(s) : s);
  const rules = [
    [/^commit \(initial\): (.*)$/s, (m) => `Commit: ${m[1]}`],
    [/^commit \(amend\): (.*)$/s, (m) => `Amend: ${m[1]}`],
    [/^commit \(merge\): (.*)$/s, (m) => `Commit merge: ${m[1]}`],
    [/^commit: (.*)$/s, (m) => `Commit: ${m[1]}`],
    [/^checkout: moving from (\S+) to (\S+)$/, (m) => `Checkout ${sha(m[2])} (from ${sha(m[1])})`],
    [/^reset: moving to (.*)$/, (m) => `Reset to ${sha(m[1])}`],
    [/^merge (\S+): /, (m) => `Merge ${m[1]}`],
    [/^pull\b[^:]*: (.*)$/, (m) => `Pull: ${m[1]}`],
    [/^cherry-pick: (.*)$/s, (m) => `Cherry pick: ${m[1]}`],
    [/^revert: (.*)$/s, (m) => `Revert: ${m[1]}`],
    [/^rebase \(finish\): returning to refs\/heads\/(.+)$/, (m) => `Rebase finished on ${m[1]}`],
    [/^rebase \((\w+)\): (.*)$/s, (m) => `Rebase ${m[1]}: ${m[2]}`],
  ];
  for (const [re, fn] of rules) {
    const m = re.exec(action);
    if (m) return fn(m);
  }
  return action;
}
