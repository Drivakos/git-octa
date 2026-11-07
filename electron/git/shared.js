// Settings and helpers several operation modules use.
const fs = require('node:fs/promises');
const path = require('node:path');
const ops = require('./ops');
const { git, requireIdentity } = require('./run');
const { literal, name, sha } = require('./validate');

// git's empty tree, to diff a root commit against.
// Merge/diff tools that run inside a terminal, which Git Octa can't host.
const TERMINAL_TOOLS = /^(n?vimdiff\d?|emerge)$/;

// Preferences > General, set by main from settings.json.
// quietTimeout: how long a background fetch or pull (auto-fetch, dashboard) may run.
const options = {
  prune: true,
  submodules: false,
  deleteOrig: true,
  mergeTool: '',
  diffTool: 'merge',
  quietTimeout: 5 * 60_000,
};
const setOptions = (o) => Object.assign(options, o);

// Background commands never ask for credentials (a repository that needs a
// login just fails) and are stopped after options.quietTimeout.
const QUIET = { GIT_ASKPASS: 'false', SSH_ASKPASS: 'false', SSH_ASKPASS_REQUIRE: 'force' };
const quietRun = () => ({ env: QUIET, timeout: options.quietTimeout });
const pruneArg = () => (options.prune ? ['--prune'] : []);

// "Update submodules automatically": after an action that changes which commit is
// checked out, update submodules to the commits it records.
const MOVES_HEAD = new Set([
  'checkout',
  'checkoutRemote',
  'checkoutDetached',
  'createBranch',
  'merge',
  'mergeInto',
  'mergeIntoAbort',
  'rebase',
  'rebaseContinue',
  'rebaseSkip',
  'rebaseCommits',
  'rebaseInteractive',
  'rewordCommit',
  'fastForward',
  'pull',
  'reset',
  'cherryPick',
  'cherryPickMany',
  'revert',
  'revertMany',
  'gitflowStart',
  'gitflowFinish',
  'stashPop',
  'stashApply',
  'rollbackToRecovery',
]);
// Operations that write commits after other steps (a checkout, a reset):
// the identity is checked before the first step, so asking for it and running
// the operation again starts from where the user left off.
const WRITES_COMMITS = new Set([
  'commit',
  'amendMessage',
  'rewordCommit',
  'regroupApply',
  'merge',
  'mergeInto',
  'rebase',
  'rebaseContinue',
  'rebaseCommits',
  'rebaseInteractive',
  'pull',
  'cherryPick',
  'cherryPickMany',
  'revert',
  'revertMany',
  'gitflowFinish',
  'stashPush',
  'submoduleCommit',
]);
async function identityFor(repo, op) {
  if (WRITES_COMMITS.has(op)) await requireIdentity(repo);
}

async function keepSubmodulesUpdated(repo, op) {
  if (!options.submodules || !MOVES_HEAD.has(op)) return;
  try {
    await fs.access(path.join(repo, '.gitmodules'));
  } catch {
    return;
  }
  await git(repo, ['submodule', 'update', '--init', '--recursive']);
}

// Image previews larger than this are not sent to the renderer.
const BLOB_PREVIEW = 25 * 1024 * 1024;

const BLOCKED_BY_CHANGES =
  /would be overwritten by|Your index contains uncommitted changes|You have unstaged changes|Please commit your changes or stash them|Dirty index: cannot apply patches/i;

// `--autostash` (pull, merge, rebase) restores the changes itself when the
// operation is committed, continued or aborted; git's hint says otherwise.
function autostashHint(e) {
  e.message = e.message
    .replace(/^Created autostash: \w+\n/m, '')
    .replace(
      /When finished, apply stashed changes with `git stash pop`\n?/,
      'Your uncommitted changes were stashed; they come back once you commit or abort.\n',
    );
  throw e;
}

// For operations without `--autostash` (cherry-pick, revert): when local
// changes block `fn`, stash them, run it again and restore them
// ("Auto stash before cherry pick of ...").
// Stash around an operation: the new stash's sha, or null when there was
// nothing git would stash (skip-worktree files, for one). Popping by that sha
// never pops an older, unrelated stash, wherever it is in the list by then.
async function stashPushed(repo, message) {
  const tip = () => git(repo, ['rev-parse', '-q', '--verify', 'refs/stash'], { okCodes: [0, 1] }).then((o) => o.trim());
  const before = await tip();
  await git(repo, ['stash', 'push', '--include-untracked', ...(message ? ['-m', String(message)] : [])]);
  const after = await tip();
  return after && after !== before ? after : null;
}

async function popStash(repo, stash) {
  const list = (await git(repo, ['log', '-g', '--format=%H', 'refs/stash'], { okCodes: [0, 128] })).split('\n');
  const i = list.indexOf(sha(stash));
  if (i < 0) throw new Error('That stash is no longer in the stash list');
  return git(repo, ['stash', 'pop', `stash@{${i}}`]);
}

async function withAutoStash(repo, message, fn) {
  try {
    return await fn();
  } catch (e) {
    if (!BLOCKED_BY_CHANGES.test(e.message)) throw e;
  }
  const stash = await stashPushed(repo, message);
  let result;
  try {
    result = await fn();
  } catch (e) {
    if (!stash) throw e;
    if ((await ops.status(repo)).operation) {
      e.message += `\n\nYour uncommitted changes were stashed as "${message}". Pop that stash once you've finished.`;
    } else {
      await popStash(repo, stash).catch(() => {});
    }
    throw e;
  }
  if (!stash) return result;
  try {
    await popStash(repo, stash);
  } catch (e) {
    throw new Error(
      `Done, but reapplying your uncommitted changes caused conflicts. Resolve them; the changes are also kept in the stash.\n\n${e.message}`,
      { cause: e },
    );
  }
  return result;
}

async function takeSide(repo, file, side) {
  const spec = literal([file]);
  try {
    await git(repo, ['checkout', side, '--', ...spec]);
  } catch (e) {
    if (!/does not have (our|their) version/.test(e.message)) throw e;
    return git(repo, ['rm', '-q', '--', ...spec]);
  }
  return git(repo, ['add', '--', ...spec]);
}

const shq = (s) => `'${s.replace(/'/g, `'\\''`)}'`;

// Signing fails without a usable key or a way to ask for its passphrase.
function signHint(e) {
  if (
    /gpg failed to sign|failed to write commit object|signing failed|Couldn't load public key|No such file or directory.*\.pub|incorrect passphrase|agent refused/i.test(
      e.message,
    )
  ) {
    e.message +=
      '\n\nThe commit could not be signed. Check the signing key in Preferences > Commit Signing. For a GPG key with a passphrase, gpg-agent asks for it with its own (pinentry) window.';
  }
  throw e;
}

// What git's %G? letters mean, in words.
const VERIFICATION = {
  G: 'Good signature',
  B: 'Bad signature: the commit does not match it',
  U: 'Signed, but the key is not trusted',
  X: 'Signed, but the signature has expired',
  Y: 'Signed, but the key has expired',
  R: 'Signed with a key that has been revoked',
  E: "Can't check the signature: the signing key isn't on this computer",
};

async function emptyTree(repo) {
  return (await git(repo, ['hash-object', '-t', 'tree', '/dev/null'])).trim();
}

async function hasHead(repo) {
  return Boolean((await git(repo, ['rev-parse', '-q', '--verify', 'HEAD'], { okCodes: [0, 1] })).trim());
}

async function parentsOf(repo, commit) {
  const out = await git(repo, ['rev-list', '--parents', '-n', '1', sha(commit)]);
  return out.trim().split(' ').slice(1);
}

async function branchExists(repo, branch) {
  return Boolean(
    (await git(repo, ['rev-parse', '-q', '--verify', `refs/heads/${branch}`], { okCodes: [0, 1] })).trim(),
  );
}

async function validBranch(repo, branch, what) {
  name(branch);
  await git(repo, ['check-ref-format', '--branch', branch]).catch(() => {
    throw new Error(`"${branch}" is not a valid ${what}`);
  });
  return branch;
}

function parseNameStatus(out) {
  const t = out.split('\0');
  const result = [];
  for (let i = 0; i < t.length;) {
    const s = t[i++];
    if (!s) continue;
    if (s[0] === 'R' || s[0] === 'C') {
      const orig = t[i++];
      result.push({ status: s[0], path: t[i++], orig });
    } else {
      result.push({ status: s[0], path: t[i++] });
    }
  }
  return result;
}

// Leading/trailing whitespace changes left out of a diff
// ("Ignore Whitespace at Line Ends").
const wsArgs = (ignoreWs) => (ignoreWs ? ['--ignore-space-change'] : []);
const unifiedArg = (context) => `-U${Math.max(0, Math.min(Number(context) || 3, 1e6))}`;
// Files shown whole in the File View and edited in the app.
const FILE_TEXT_LIMIT = 2 * 1024 * 1024;

// The error when what a delete was agreed for changed since: `what` was at
// `expected` and is now at `now` ('' when it's gone). Nothing was deleted.
function moved(what, expected, now) {
  const short = (/** @type {string} */ s) => s.slice(0, 8);
  return new Error(
    now
      ? `${what} changed from ${short(expected)} to ${short(now)} since it was checked, so nothing was deleted.`
      : `${what} is gone since it was checked, so nothing was deleted.`,
  );
}

module.exports = {
  TERMINAL_TOOLS,
  moved,
  options,
  setOptions,
  quietRun,
  pruneArg,
  keepSubmodulesUpdated,
  identityFor,
  BLOB_PREVIEW,
  autostashHint,
  withAutoStash,
  stashPushed,
  popStash,
  takeSide,
  shq,
  signHint,
  VERIFICATION,
  emptyTree,
  hasHead,
  parentsOf,
  branchExists,
  validBranch,
  parseNameStatus,
  wsArgs,
  unifiedArg,
  FILE_TEXT_LIMIT,
};
