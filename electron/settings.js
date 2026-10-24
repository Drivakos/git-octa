// Settings the main process needs (AI provider, external tools, per-repo
// commit preferences), kept in userData/settings.json. API keys live apart in
// secrets.json, encrypted with the OS keychain through safeStorage, and are
// never sent back to the renderer.
const { app, safeStorage } = require('electron');
const path = require('node:path');
const store = require('./store');

const DEFAULTS = {
  ai: {
    enabled: true,
    provider: 'openai',
    // Per provider: { baseUrl, model }. Empty values mean the provider's defaults.
    providers: {},
    instructions: { global: '', commitMessage: '', stashMessage: '', regroup: '' },
    // Ask once before the first request sends code to a provider.
    consent: false,
  },
  // External Tools. `editor` opens a file (%f) and `editorRepo` a folder (%d);
  // the *Id fields remember which preset was picked ('' = none / automatic,
  // 'custom'). mergeTool / diffTool '' mean git's own config; diffTool
  // 'merge' means the same tool as for merges.
  tools: { editor: '', editorRepo: '', editorId: '', terminal: '', terminalId: '', mergeTool: '', diffTool: 'merge' },
  // Preferences > General settings the main process needs. checkUpdates:
  // look for a new Git Octa release at launch and then every minute.
  general: { autoPrune: true, updateSubmodules: false, deleteOrig: true, checkUpdates: true },
  ssh: { useAgent: true, privateKey: '', publicKey: '' },
  profiles: { list: [], active: '', syncGitconfig: true },
  // Preferences > Experimental: the git binary to run ('bundled' = the git
  // shipped with Git Octa, '' = `git` on PATH, or a path). Up to 0.4 the
  // choice was `git.path`; main moves a chosen binary over.
  git: { executable: 'bundled' },
  // Starred repositories, shown first on the dashboard.
  favorites: [],
  // Keyed by repository path: { template: { summary, body, apply },
  // skipHooks, squashMerge, stripComments, conflict }.
  repos: {},
};

const file = (name) => path.join(app.getPath('userData'), name);

const readJson = (name, fallback) => store.readJson(file(name), fallback);
const writeJson = (name, value) => store.writeJson(file(name), value);

const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);

// Objects merge key by key; anything else replaces.
function merge(base, patch) {
  if (!isObject(base) || !isObject(patch)) return patch === undefined ? base : patch;
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) out[k] = merge(base[k], v);
  return out;
}

// Read once and kept in memory (main is the only writer); every caller gets
// its own copy, so changing one never changes the cache.
let cached = null;
const get = () => structuredClone((cached ??= merge(DEFAULTS, readJson('settings.json', {}))));

function update(patch) {
  const next = merge(get(), patch);
  writeJson('settings.json', next);
  cached = next;
  return structuredClone(next);
}

// --- API keys --------------------------------------------------------------

// On Linux without a keyring (no gnome-keyring / kwallet) Electron falls back
// to a fixed password, which only obfuscates; the settings page says so.
function keyStorage() {
  const encrypted = safeStorage.isEncryptionAvailable();
  const backend =
    process.platform === 'linux' && safeStorage.getSelectedStorageBackend
      ? safeStorage.getSelectedStorageBackend()
      : null;
  return { encrypted: encrypted && backend !== 'basic_text', backend };
}

function getKey(provider) {
  const stored = readJson('secrets.json', {})[provider];
  if (!stored) return '';
  try {
    return stored.enc ? safeStorage.decryptString(Buffer.from(stored.enc, 'base64')) : (stored.plain ?? '');
  } catch {
    return '';
  }
}

function setKey(provider, key) {
  const all = readJson('secrets.json', {});
  const value = String(key ?? '').trim();
  if (!value) delete all[provider];
  else if (safeStorage.isEncryptionAvailable())
    all[provider] = { enc: safeStorage.encryptString(value).toString('base64') };
  else all[provider] = { plain: value };
  writeJson('secrets.json', all);
}

// Which providers have a key saved (never the keys themselves).
const keyStatus = () => Object.fromEntries(Object.keys(readJson('secrets.json', {})).map((p) => [p, true]));

module.exports = { get, update, getKey, setKey, keyStatus, keyStorage };
