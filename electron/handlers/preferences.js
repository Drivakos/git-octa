// @ts-check
// Preferences: the interface's own preferences, the sections the page may
// write, external tools and fonts,
// profiles, SSH keys, the git executable, commit signing and the global git
// config.
const { dialog } = require('electron');
const os = require('node:os');
const path = require('node:path');
const ai = require('../ai');
const engine = require('../engine');
const tools = require('../external-tools');
const fonts = require('../fonts');
const git = require('../git');
const gitExecutable = require('../git-executable');
const hosting = require('../hosting');
const profiles = require('../profiles');
const reporting = require('../reporting');
const settings = require('../settings');
const sshKeys = require('../ssh-keys');
const window = require('../window');
const { handle } = require('./channel');

// What Preferences shows.
const prefs = async () => ({
  ...ai.describe(),
  tools: settings.get().tools,
  general: settings.get().general,
  ssh: settings.get().ssh,
  reporting: settings.get().reporting,
  agents: settings.get().agents,
  reportingAvailable: reporting.available(),
  credentialHelpers: await git.credentialHelpers(),
});

/** Only these sections can be written from the page. @param {any} patch */
function allowedPatch(patch) {
  /** @type {Record<string, any>} */
  const allowed = {};
  for (const k of ['ai', 'tools', 'general', 'ssh', 'reporting'])
    if (patch && typeof patch[k] === 'object') allowed[k] = patch[k];
  const askFirst = patch?.agents?.askFirst;
  if (typeof askFirst === 'boolean') allowed.agents = { askFirst };
  // Only the switches Preferences > Privacy has.
  if (allowed.reporting) {
    const r = allowed.reporting;
    const fields = Object.fromEntries(
      reporting.DETAILS.filter((k) => typeof r.fields?.[k] === 'boolean').map((k) => [k, r.fields[k]]),
    );
    allowed.reporting = {
      ...(typeof r.enabled === 'boolean' ? { enabled: r.enabled } : {}),
      ...(typeof r.choose === 'boolean' ? { choose: r.choose } : {}),
      ...(Object.keys(fields).length ? { fields } : {}),
    };
  }
  return allowed;
}

// The interface's preferences: keys are short names (or `refView:<path>`).
const UI_KEY_MAX = 4096;
/** @param {unknown} patch */
function uiPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Invalid preferences');
  for (const key of Object.keys(patch))
    if (!key || key.length > UI_KEY_MAX || /[\0\r\n]/.test(key)) throw new Error(`Invalid preference: ${key}`);
  return /** @type {Record<string, unknown>} */ (patch);
}

function register() {
  handle('ui:get', () => settings.get().ui);
  handle('ui:set', (patch) => {
    settings.setUi(uiPatch(patch));
  });
  handle('settings:get', () => prefs());
  handle('settings:update', (patch) => {
    settings.update(allowedPatch(patch));
    engine.applyGeneral(settings.get());
    return prefs();
  });
  handle('tools:detect', () => tools.detect());
  handle('fonts:list', () => fonts.list());
  handle('dialog:folder', async (title, defaultPath) => {
    const r = await dialog.showOpenDialog(window.dialogParent(), {
      title: String(title || 'Choose a folder'),
      defaultPath: typeof defaultPath === 'string' ? defaultPath : undefined,
      properties: ['openDirectory', 'showHiddenFiles'],
    });
    return r.canceled ? null : r.filePaths[0];
  });

  handle('profiles:get', () => profiles.get());
  handle('profiles:save', (next) => profiles.save(next));

  handle('ssh:generate', () => sshKeys.generate());
  handle('ssh:browse', async (kind) => {
    const r = await dialog.showOpenDialog(window.dialogParent(), {
      title: kind === 'public' ? 'Choose your SSH public key' : 'Choose your SSH private key',
      defaultPath: sshKeys.dir(),
      properties: ['openFile', 'showHiddenFiles'],
    });
    return r.canceled ? settings.get().ssh : sshKeys.choose(kind, r.filePaths[0]);
  });
  handle('ssh:publicKey', () => sshKeys.publicKey());
  // Preferences > SSH > Add to GitHub / Bitbucket: the public key on the connected account.
  handle('ssh:addToHost', async (provider) => {
    await hosting.addSshKey(provider, await sshKeys.publicKeyForHost(), `Git Octa (${os.hostname()})`);
  });

  handle('gitexe:get', () => gitExecutable.get());
  handle('gitexe:set', (p) => gitExecutable.set(p));
  handle('gitexe:browse', async () => {
    const r = await dialog.showOpenDialog(window.dialogParent(), {
      title: 'Choose a git executable',
      properties: ['openFile', 'showHiddenFiles'],
    });
    return r.canceled ? null : gitExecutable.set(r.filePaths[0]);
  });

  // Preferences > Commit Signing: the global git config.
  const home = os.homedir();
  handle('signing:get', () => git.ops.signingConfig(home, true));
  handle('signing:set', async (values) => {
    await git.ops.setSigningConfig(home, values, true);
    return git.ops.signingConfig(home, true);
  });
  handle('signing:keys', (format) => git.ops.signingKeys(home, format));
  handle('signing:generate', (passphrase) => git.ops.gpgGenerateKey(home, passphrase));
  handle('signing:publicKey', () => git.ops.publicKey(home));
  handle('signing:browse', async (kind) => {
    const r = await dialog.showOpenDialog(window.dialogParent(), {
      title: kind === 'key' ? 'Choose an SSH public key' : 'Choose the signing program',
      defaultPath: kind === 'key' ? path.join(home, '.ssh') : undefined,
      properties: ['openFile', 'showHiddenFiles'],
    });
    return r.canceled ? null : r.filePaths[0];
  });

  handle('gitconfig:get', () => git.globalConfig());
  handle('gitconfig:set', (key, value) => git.setGlobalConfig(key, value));
  handle('gitconfig:trust', (dir) => git.trustFolder(dir));
}

module.exports = { register };
