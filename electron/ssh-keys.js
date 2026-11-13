// @ts-check
// Preferences > SSH: the key pair git connects with when the SSH agent is
// off. Keys are made in ~/.ssh (GITOCTA_SSH_DIR in tests) or picked there.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const engine = require('./engine');
const git = require('./git');
const settings = require('./settings');

const execFileP = promisify(execFile);

const dir = () => process.env.GITOCTA_SSH_DIR || path.join(os.homedir(), '.ssh');

// Saves the key choice and makes git use it from now on.
/** @param {object} patch */
function use(patch) {
  settings.update({ ssh: patch });
  engine.applyGeneral(settings.get());
  return settings.get().ssh;
}

/** Create an SSH key pair: an ed25519 pair, used from then on instead of the agent. */
async function generate() {
  const folder = dir();
  await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 });
  let file = path.join(folder, 'git_octa_ed25519');
  for (let n = 2; fs.existsSync(file) || fs.existsSync(`${file}.pub`); n++)
    file = path.join(folder, `git_octa_ed25519_${n}`);
  const config = /** @type {Record<string, string>} */ (await git.globalConfig().catch(() => ({})));
  const email = config['user.email'] || 'git-octa';
  try {
    await execFileP('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', email, '-f', file], { encoding: 'utf8' });
  } catch (e) {
    const why = e instanceof Error ? ('stderr' in e && String(e.stderr ?? '').trim()) || e.message : String(e);
    throw new Error(`Couldn't generate the key: ${why}`, { cause: e });
  }
  return use({ useAgent: false, privateKey: file, publicKey: `${file}.pub` });
}

/**
 * A key file the user picked. Picking one half fills in the other when it
 * sits next to it.
 * @param {string} kind 'public' or 'private' @param {string} file
 */
function choose(kind, file) {
  return use(
    kind === 'public'
      ? {
          publicKey: file,
          ...(file.endsWith('.pub') && fs.existsSync(file.slice(0, -4)) ? { privateKey: file.slice(0, -4) } : {}),
        }
      : { privateKey: file, ...(fs.existsSync(`${file}.pub`) ? { publicKey: `${file}.pub` } : {}) },
  );
}

async function publicKey() {
  const file = settings.get().ssh.publicKey;
  if (!file) throw new Error('Choose or generate an SSH public key first');
  return (await fs.promises.readFile(file, 'utf8')).trim();
}

/** The public key, checked to be one, for adding it to a hosting account. */
async function publicKeyForHost() {
  const key = await publicKey();
  if (!/^(ssh-|ecdsa-|sk-)\S+ \S+/.test(key)) throw new Error('That file is not an OpenSSH public key');
  return key;
}

module.exports = { dir, generate, choose, publicKey, publicKeyForHost };
