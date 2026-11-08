// Settings the main process needs (AI provider, external tools, per-repo
// commit preferences), kept in userData/settings.json. API keys live apart in
// secrets.json, encrypted with the OS keychain through safeStorage, and are
// never sent back to the renderer.
//
// The MCP server (mcp.js) reads these settings in plain node mode, where
// Electron isn't there: it calls useDir() and never writes or reads keys.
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
  // look for a new Git Octa release at launch and then every 4 hours.
  // lastVersion: the version that ran last, so the next start can say what's
  // new in a release (electron/updates.js).
  general: { autoPrune: true, updateSubmodules: false, deleteOrig: true, checkUpdates: true, lastVersion: '' },
  ssh: { useAgent: true, privateKey: '', publicKey: '' },
  // Preferences > Privacy (electron/reporting.js). enabled: send reports of
  // errors at all; choose: show each one first; fields: the optional details
  // a report includes.
  reporting: { enabled: false, choose: true, fields: { git: true, stack: true, settings: true, activity: false } },
  profiles: { list: [], active: '', syncGitconfig: true },
  // Preferences > Experimental: the git binary to run ('bundled' = the git
  // shipped with Git Octa, '' = `git` on PATH, or a path). Up to 0.4 the
  // choice was `git.path`; main moves a chosen binary over.
  git: { executable: 'bundled' },
  // Starred repositories, shown first on the dashboard.
  favorites: [],
  // Preferences > Coding Agents. askFirst: before an agent discards or
  // rewrites, the MCP server asks the user in the app (agent-approval.js).
  agents: { askFirst: true },
  // Keyed by repository path: { template: { summary, body, apply },
  // skipHooks, squashMerge, stripComments, conflict, agents, agentsWrite,
  // agentsRemote, agentsRewrite }. `agents`: coding agents may read it through
  // the MCP server (mcp.js); the others let them change it, use its remotes,
  // and discard and rewrite (each needs agentsWrite).
  repos: {},
  // The interface's own preferences (theme, columns, panel widths, tabs,
  // views...), by key, as the page saved them (src/storage.js). The page
  // reads them once at start and writes them back as they change.
  ui: {},
};

let dir = null;
const file = (name) => path.join(dir ?? require('electron').app.getPath('userData'), name);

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
// Drops the cache, for a reader whose file the app may have changed since.
const reload = () => {
  cached = null;
};
/** @param {string} folder */
const useDir = (folder) => {
  dir = folder;
  reload();
};

function save(next) {
  writeJson('settings.json', next);
  cached = next;
  return structuredClone(next);
}

const update = (patch) => save(merge(get(), patch));

// Sets one top-level setting to `value` as it is, in one write, where
// update() would merge an object into what is there (a map losing an entry).
const replace = (key, value) => save({ ...get(), [key]: value });

// The interface's preferences: each key in `patch` replaces that key's value
// whole (null removes it), unlike update(), which merges objects.
/** @param {Record<string, unknown>} patch */
function setUi(patch) {
  const ui = { ...get().ui };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined) delete ui[key];
    else ui[key] = value;
  }
  return replace('ui', ui);
}

// --- API keys --------------------------------------------------------------

// On Linux without a keyring (no gnome-keyring / kwallet) Electron falls back
// to a fixed password, which only obfuscates; the settings page says so.
function keyStorage() {
  const { safeStorage } = require('electron');
  const encrypted = safeStorage.isEncryptionAvailable();
  const backend =
    process.platform === 'linux' && safeStorage.getSelectedStorageBackend
      ? safeStorage.getSelectedStorageBackend()
      : null;
  return { encrypted: encrypted && backend !== 'basic_text', backend };
}

function getKey(provider) {
  const { safeStorage } = require('electron');
  const stored = readJson('secrets.json', {})[provider];
  if (!stored) return '';
  try {
    return stored.enc ? safeStorage.decryptString(Buffer.from(stored.enc, 'base64')) : (stored.plain ?? '');
  } catch {
    return '';
  }
}

function setKey(provider, key) {
  const { safeStorage } = require('electron');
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

module.exports = { get, update, replace, setUi, reload, useDir, getKey, setKey, keyStatus, keyStorage };
