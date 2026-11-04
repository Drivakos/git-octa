// @ts-check
// Repositories to open from the command line (`git-octa .`, `git-octa <path>`)
// and from links:
//
//   git-octa://open?path=<folder>[&commit=<sha>][&branch=<name>]
//
// A link can come from any web page, so the app asks before opening a folder
// it hasn't opened before (`link: true`).
const fs = require('node:fs');
const path = require('node:path');

const PROTOCOL = 'git-octa';

/** @typedef {{ path: string, link: boolean, commit?: string, branch?: string }} OpenTarget */

// A network share (\\server\share, //server/share): opening one from a link
// would make Windows sign in to that server with the user's account.
const SHARE = /^[\\/]{2}/;

/**
 * @param {string} url @param {typeof path} [p] the path rules (Windows' in tests)
 * @returns {OpenTarget | null}
 */
function fromUrl(url, p = path) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== `${PROTOCOL}:` || u.hostname !== 'open') return null;
  const dir = u.searchParams.get('path');
  if (!dir || dir.includes('\0') || !p.isAbsolute(dir)) return null;
  const normal = p.normalize(dir);
  if (SHARE.test(dir) || SHARE.test(normal)) return null;
  const commit = u.searchParams.get('commit');
  const branch = u.searchParams.get('branch');
  return {
    path: normal,
    link: true,
    ...(commit && /^[0-9a-f]{4,64}$/i.test(commit) ? { commit } : {}),
    // Control characters and a leading "-" (an option to git) are refused.
    ...(branch && !branch.startsWith('-') && ![...branch].some((c) => c < ' ' || c === '\x7f') ? { branch } : {}),
  };
}

/**
 * What a command line asks to open. `argv` is the whole command line; its
 * first `skip` words that aren't options are the executable (and, in
 * development, the app's folder). Options (`--…`) are ignored, wherever they
 * are: Chromium puts its own before the app's folder in a second instance's
 * command line. A file opens the repository it is in.
 * @param {string[]} argv @param {string} cwd @param {number} skip
 * @returns {OpenTarget[]}
 */
function fromArgv(argv, cwd, skip) {
  /** @type {OpenTarget[]} */
  const out = [];
  // `git-octa --json …` through a launcher too old to run it: its words aren't paths.
  if (outdatedLauncher(argv)) return out;
  let skipped = 0;
  for (const arg of argv) {
    if (!arg || arg.startsWith('-')) continue;
    if (skipped < skip) {
      skipped += 1;
      continue;
    }
    if (arg.startsWith(`${PROTOCOL}:`)) {
      const t = fromUrl(arg);
      if (t) out.push(t);
      continue;
    }
    const full = path.resolve(cwd, arg);
    let dir = full;
    try {
      if (!fs.statSync(full).isDirectory()) dir = path.dirname(full);
    } catch {
      // Missing: opening it reports the error.
    }
    out.push({ path: dir, link: false });
  }
  return out;
}

/**
 * Whether a command line came from a git-octa launcher written before
 * `git-octa --json`, which passes it to the app instead of running the tool.
 * @param {string[]} argv
 */
const outdatedLauncher = (argv) => argv.includes('--json');

module.exports = { PROTOCOL, fromUrl, fromArgv, outdatedLauncher };
