// @ts-check
// Who may do what through the MCP server: the repositories the user allowed
// (settings.repos), where an agent may add a worktree, and the question the
// app asks before a tool discards or rewrites (agent-approval.js), with a
// recovery point saved before it goes ahead (git/recovery.js).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const git = require('../git');
const engine = require('../engine');
const settings = require('../settings');
const approval = require('../agent-approval');
const { productName } = require('../../package.json');

// What each kind of tool needs on top of reading: the setting, what it lets
// agents do, and its label in Preferences ▸ Coding Agents.
const LEVELS = {
  write: { key: 'agentsWrite', what: 'change', label: 'Let coding agents change this repository' },
  remote: { key: 'agentsRemote', what: 'fetch, pull or push in', label: 'Let coding agents use remotes' },
  rewrite: {
    key: 'agentsRewrite',
    what: 'discard changes or rewrite history in',
    label: 'Let coding agents discard and rewrite',
  },
};

/**
 * Where the app keeps its settings: GITOCTA_USER_DATA (as in main.js), else
 * Electron's default userData folder for this app.
 * @param {NodeJS.ProcessEnv} [env] @param {NodeJS.Platform} [platform] @param {string} [home]
 */
function userData(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.GITOCTA_USER_DATA) return env.GITOCTA_USER_DATA;
  const base =
    platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support')
      : platform === 'win32'
        ? env.APPDATA || path.join(home, 'AppData', 'Roaming')
        : env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(base, productName);
}

/**
 * The repository `dir` is in, if the user lets agents read it and do what
 * `needs` names (keys of LEVELS), and its preferences. Settings are read
 * again on every call: the user may have allowed it since.
 * @param {unknown} dir @param {(keyof LEVELS)[]} needs
 * @returns {Promise<{ repo: string, prefs: Record<string, any> }>}
 */
async function access(dir, needs) {
  const top = await git.toplevel(path.resolve(typeof dir === 'string' && dir ? dir : process.cwd()));
  settings.reload();
  const { repos, profiles } = settings.get();
  let allowed = repos[top]?.agents ? top : null;
  if (!allowed) {
    // A linked worktree counts as its main repository.
    const main = (await git.ops.worktrees(top).catch(() => []))[0]?.path;
    if (main && repos[main]?.agents) allowed = main;
  }
  const where = 'open the repository in Git Octa and turn on Preferences ▸ Coding Agents ▸';
  if (!allowed)
    throw new Error(
      `Git Octa doesn't let coding agents read ${top}. To allow it, ${where} Let coding agents read this repository.`,
    );
  for (const need of needs) {
    const { key, what, label } = LEVELS[need];
    if (repos[allowed][key]) continue;
    throw new Error(
      need === 'write'
        ? `Git Octa lets coding agents read ${top} but not change it. To allow changes, ${where} ${label}.`
        : `Git Octa doesn't let coding agents ${what} ${top}. To allow it, ${where} ${label}.`,
    );
  }
  const prefs = { ...repos[allowed], ...repos[top] };
  git.setEncoding(top, prefs.encoding);
  // Commits get the author the app would use.
  if (needs.length) git.setIdentity(engine.identity(profiles));
  return { repo: top, prefs };
}

/**
 * The folder an agent's new worktree goes in, with symbolic links resolved: a
 * folder that doesn't exist yet, inside one of `roots` (not in a .git folder)
 * or next to it with the root's name and `-`, `_` or `.` in front
 * (`../app-feature`). Anywhere else, committed files could be checked out
 * into a folder that something runs, such as ~/.config/git (a git config) or
 * ~/bin. A root that is the home folder, or holds it, only allows the folders
 * next to it. Never inside `gitDirs`, whatever their folders are called: a
 * bare main repository's hooks/ would run the files checked out there.
 * @param {string[]} roots the repository and its main worktree
 * @param {string} dir an absolute path
 * @param {string} [home]
 * @param {string[]} [gitDirs] the repository's git folders
 */
async function worktreeFolder(roots, dir, home = os.homedir(), gitDirs = []) {
  // The nearest folder on disk, links resolved, then the part still to make.
  let base = dir;
  const rest = [];
  for (;;) {
    try {
      base = await fs.promises.realpath(base);
      break;
    } catch (e) {
      if (e.code !== 'ENOENT' || path.dirname(base) === base) throw e;
      rest.unshift(path.basename(base));
      base = path.dirname(base);
    }
  }
  if (!rest.length) throw new Error(`${dir} already exists. Choose a new folder for the worktree.`);
  const target = path.join(base, ...rest);
  for (const g of gitDirs) {
    const inGit = path.relative(await fs.promises.realpath(g).catch(() => g), target);
    if (inGit !== '..' && !inGit.startsWith(`..${path.sep}`) && !path.isAbsolute(inGit))
      throw new Error(`Git Octa doesn't add a worktree inside the repository's git folder: ${dir}`);
  }
  const realHome = await fs.promises.realpath(home).catch(() => home);
  for (const root of roots) {
    const real = await fs.promises.realpath(root);
    const inside = path.relative(real, target);
    const toHome = path.relative(real, realHome);
    const holdsHome = !toHome.startsWith('..') && !path.isAbsolute(toHome);
    if (
      !holdsHome &&
      !inside.startsWith('..') &&
      !path.isAbsolute(inside) &&
      !inside.split(path.sep).some((part) => part.toLowerCase() === '.git')
    )
      return target;
    const name = path.basename(real);
    if (path.dirname(target) === path.dirname(real) && ['-', '_', '.'].some((c) => rest[0].startsWith(name + c)))
      return target;
  }
  const name = path.basename(roots[0]);
  throw new Error(
    `Git Octa adds an agent's worktree only inside the repository (not in .git) or next to it, named like ../${name}-feature. ${dir} is neither.`,
  );
}

// The client's name from initialize, for the question the app asks.
let agentName = 'A coding agent';
/** @param {string} name */
const setAgentName = (name) => {
  agentName = name;
};

const TURN_OFF =
  'The user can turn this off in Git Octa ▸ Preferences ▸ Coding Agents ▸ Ask before agents discard or rewrite.';

/**
 * Asks the user in the app before `label` happens, while the setting is on.
 * Throws when the answer isn't yes, so nothing has changed.
 * @param {string} repo @param {string} label
 */
async function approve(repo, label) {
  if (settings.get().agents?.askFirst === false) return;
  const answer = await approval.request(userData(), { agent: agentName, repo, action: label });
  if (answer === 'allowed') return;
  throw new Error(
    {
      denied: `The user didn't allow ${label} in Git Octa, so nothing changed.`,
      closed: `Git Octa asks the user before agents discard or rewrite, and Git Octa isn't open, so nothing changed. Ask the user to open Git Octa, then try again. ${TURN_OFF}`,
      timeout: `The user didn't answer in Git Octa within ${approval.TIMEOUT_MS / 60000} minutes, so nothing changed.`,
    }[answer],
  );
}

/**
 * Asks the user first (approve), saves a recovery point (`label`: what is
 * about to happen; `keep`: commits it removes), then runs `fn`. The point's
 * ref goes in the result, or in the error when `fn` fails part way.
 * @param {string} repo @param {string} label @param {string[]} keep @param {() => Promise<unknown>} fn
 */
async function guarded(repo, label, keep, fn) {
  await approve(repo, label);
  const { ref } = await git.ops.recoveryPoint(repo, label, keep);
  try {
    const result = await fn();
    return { recoveryPoint: ref, ...(result && typeof result === 'object' ? result : { result }) };
  } catch (e) {
    throw new Error(`${e instanceof Error ? e.message : e}\nRecovery point: ${ref}`, { cause: e });
  }
}

module.exports = { userData, access, worktreeFolder, approve, guarded, setAgentName };
