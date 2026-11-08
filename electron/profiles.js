// @ts-check
// Preferences > Profiles: author identities to switch between. The first
// one is made from the global git config. With syncGitconfig the active
// profile is written to ~/.gitconfig; without it the app's own git commands
// use it and ~/.gitconfig is left alone.
const os = require('node:os');
const engine = require('./engine');
const git = require('./git');
const settings = require('./settings');

/** @param {unknown} v */
const clean = (v) =>
  String(v ?? '')
    .trim()
    .replace(/[\0\r\n]/g, '');

async function get() {
  let p = settings.get().profiles;
  if (!p.list.length) {
    const cfg = /** @type {Record<string, string>} */ (await git.globalConfig().catch(() => ({})));
    const first = {
      id: 'default',
      name: 'Default Profile',
      authorName: cfg['user.name'] || '',
      authorEmail: cfg['user.email'] || '',
    };
    settings.update({ profiles: { list: [first], active: first.id } });
    p = settings.get().profiles;
  }
  // Whether git knows a name and email for commits (from any config or the environment).
  const known = await git.requireIdentity(os.homedir()).then(
    () => true,
    () => false,
  );
  return { ...p, known };
}

/** Makes the active profile the app's author; `write` also saves it to ~/.gitconfig when synced. @param {boolean} write */
async function apply(write) {
  const p = await get();
  git.setIdentity(engine.identity(p));
  if (p.syncGitconfig === false || !write) return;
  const active = p.list.find((/** @type {any} */ x) => x.id === p.active) ?? p.list[0];
  if (active.authorName) await git.setGlobalConfig('user.name', active.authorName);
  if (active.authorEmail) await git.setGlobalConfig('user.email', active.authorEmail);
}

/** @param {any} next */
async function save(next) {
  if (!next || !Array.isArray(next.list) || !next.list.length) throw new Error('Keep at least one profile');
  const ids = new Set();
  const list = next.list.map((/** @type {any} */ x) => {
    const id = clean(x.id) || `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    if (ids.has(id)) throw new Error('Duplicate profile');
    ids.add(id);
    const name = clean(x.name);
    if (!name) throw new Error('A profile needs a name');
    return { id, name, authorName: clean(x.authorName), authorEmail: clean(x.authorEmail) };
  });
  const active = ids.has(next.active) ? next.active : list[0].id;
  // Arrays replace in settings.update, so the list is saved whole.
  settings.update({ profiles: { list, active, syncGitconfig: next.syncGitconfig !== false } });
  await apply(true);
  return get();
}

module.exports = { get, apply, save };
