// Commit and tag signing: settings, keys, and the hint shown when signing
// fails.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const ops = require('./ops');
const { git, run } = require('./run');

// The Commit Signing preferences, as git config keys.
const SIGNING = {
  format: 'gpg.format',
  key: 'user.signingkey',
  signCommits: 'commit.gpgsign',
  signTags: 'tag.gpgSign',
  program: 'gpg.program',
  sshProgram: 'gpg.ssh.program',
};

module.exports = {
  // The signing settings in effect here (repository config wins over global),
  // or with `global` only the global ones.
  async signingConfig(repo, global) {
    const get = async (key, bool) =>
      (
        await git(repo, ['config', ...(global ? ['--global'] : []), ...(bool ? ['--type=bool'] : []), '--get', key], {
          okCodes: [0, 1],
        })
      ).trim();
    const v = Object.fromEntries(
      await Promise.all(Object.entries(SIGNING).map(async ([k, key]) => [k, await get(key, k.startsWith('sign'))])),
    );
    return {
      ...v,
      format: v.format || 'openpgp',
      signCommits: v.signCommits === 'true',
      signTags: v.signTags === 'true',
    };
  },

  // Save signing settings for every repository (`global`) or just this one.
  // Empty values are removed so git's defaults apply.
  async setSigningConfig(repo, values, global) {
    const where = global ? '--global' : '--local';
    if (values.format && !['openpgp', 'ssh', 'x509'].includes(values.format))
      throw new Error(`Unknown signing format: ${values.format}`);
    for (const [k, key] of Object.entries(SIGNING)) {
      if (!(k in values)) continue;
      const v = values[k];
      if (typeof v === 'boolean') await git(repo, ['config', where, '--type=bool', key, String(v)]);
      else if (typeof v === 'string' && v.trim() && !/[\n\0]/.test(v))
        await git(repo, ['config', where, key, v.trim()]);
      else await git(repo, ['config', where, '--unset', key], { okCodes: [0, 5] });
    }
  },

  // Keys to sign with: GPG secret keys, or SSH public key files in ~/.ssh.
  async signingKeys(repo, format) {
    if (format === 'ssh') {
      // GITOCTA_SSH_DIR: the tests' own folder, as for Preferences > SSH.
      const dir = process.env.GITOCTA_SSH_DIR || path.join(os.homedir(), '.ssh');
      const names = (await fs.readdir(dir).catch(() => [])).filter((f) => f.endsWith('.pub')).sort();
      return Promise.all(
        names.map(async (f) => {
          const comment = (await fs.readFile(path.join(dir, f), 'utf8').catch(() => ''))
            .trim()
            .split(/\s+/)
            .slice(2)
            .join(' ');
          return { id: path.join(dir, f), label: comment ? `${f} (${comment})` : f };
        }),
      );
    }
    const program = (await git(repo, ['config', '--get', 'gpg.program'], { okCodes: [0, 1] })).trim() || 'gpg';
    if (program.startsWith('-')) throw new Error(`Invalid GPG program: ${program}`);
    const out = await run(program, repo, ['--list-secret-keys', '--with-colons']).catch(() => '');
    const keys = [];
    for (const line of out.split('\n')) {
      const f = line.split(':');
      if (f[0] === 'sec')
        keys.push({ id: f[4], usable: !/[erd]/.test(f[1]), expires: Number(f[6]) || null, label: f[4] });
      else if (f[0] === 'uid' && keys.length && keys[keys.length - 1].label === keys[keys.length - 1].id) {
        keys[keys.length - 1].label = `${f[9]} (${keys[keys.length - 1].id})`;
      }
    }
    return keys.filter((k) => k.usable);
  },

  // "Generate new GPG Key": a 4096-bit key for the commit name
  // and email that expires in 2 years. Returns the new key ({ id, label }).
  async gpgGenerateKey(repo, passphrase = '') {
    if (typeof passphrase !== 'string' || /[\n\0]/.test(passphrase)) throw new Error('Invalid passphrase');
    const ident = /^(.*) <(.*)> \d+/.exec((await git(repo, ['var', 'GIT_COMMITTER_IDENT']).catch(() => '')).trim());
    if (!ident?.[1] || !ident[2]) throw new Error('Unable to generate GPG key: Profile name and email required');
    const program = (await ops.signingConfig(repo)).program || 'gpg';
    if (program.startsWith('-')) throw new Error(`Invalid GPG program: ${program}`);
    const before = new Set((await ops.signingKeys(repo, 'openpgp')).map((k) => k.id));
    // The passphrase goes through stdin, never the command line.
    await run(
      program,
      repo,
      [
        '--batch',
        '--yes',
        '--pinentry-mode',
        'loopback',
        '--passphrase-fd',
        '0',
        '--quick-gen-key',
        `${ident[1]} <${ident[2]}>`,
        'rsa4096',
        'sign',
        '2y',
      ],
      { input: `${passphrase}\n` },
    ).catch((e) => {
      throw new Error(`GPG Key Generation Failed\n\n${e.message}`);
    });
    const key = (await ops.signingKeys(repo, 'openpgp')).find((k) => !before.has(k.id));
    if (!key) throw new Error('GPG Key Generation Failed');
    return key;
  },

  // The public half of the signing key, to paste into GitHub or GitLab.
  async publicKey(repo) {
    const cfg = await ops.signingConfig(repo);
    if (cfg.format === 'ssh') {
      if (!cfg.key) throw new Error('A key is required for SSH signing.');
      if (cfg.key.startsWith('key::')) return cfg.key.slice(5);
      const file = cfg.key.replace(/^~(?=\/)/, os.homedir());
      return (await fs.readFile(file.endsWith('.pub') ? file : `${file}.pub`, 'utf8')).trim();
    }
    const program = cfg.program || 'gpg';
    const who = cfg.key || (await git(repo, ['config', '--get', 'user.email'], { okCodes: [0, 1] })).trim();
    if (!who || who.startsWith('-') || program.startsWith('-')) throw new Error('No GPG key configured');
    const text = await run(program, repo, ['--armor', '--export', who]);
    if (!text.trim()) throw new Error(`No public GPG key found for ${who}`);
    return text;
  },
};
