// Submodules.
const fs = require('node:fs/promises');
const path = require('node:path');
const ops = require('./ops');
const { git } = require('./run');
const { files, inside, insideReal, name } = require('./validate');

module.exports = {
  // Submodules: { path, sha, state: 'ok' | 'uninitialized' | 'changed' | 'conflict' }
  async submodules(repo) {
    const out = await git(repo, ['submodule', 'status'], { okCodes: [0, 1, 128] }).catch(() => '');
    return out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const m = /^([ +\-U])([0-9a-f]+) (.+?)(?: \(.*\))?$/.exec(l);
        if (!m) return null;
        return {
          path: m[3],
          sha: m[2],
          state: { ' ': 'ok', '-': 'uninitialized', '+': 'changed', U: 'conflict' }[m[1]],
        };
      })
      .filter(Boolean);
  },

  // One submodule in detail, for its panel: name and URL from .gitmodules,
  // the commit HEAD records (`recorded`), the one checked out (`head`), and
  // what state it is in. `isNew`: not in HEAD yet; `isDeleted`: its folder is
  // gone; `isOutOfSync`: a different commit is checked out; `isDirty`:
  // uncommitted changes inside it.
  async submoduleInfo(repo, sub) {
    const p = files([sub])[0];
    const dir = inside(repo, p);
    const found = (await ops.submodules(repo)).find((m) => m.path === p);
    if (!found) throw new Error(`There is no submodule at ${p}`);
    const config = await git(repo, ['config', '-f', '.gitmodules', '--get-regexp', '^submodule\\..*\\.(path|url)$'], {
      okCodes: [0, 1],
    }).catch(() => '');
    const entries = {};
    for (const line of config.split('\n')) {
      const m = /^submodule\.(.+)\.(path|url) (.*)$/.exec(line);
      if (m) (entries[m[1]] ??= {})[m[2]] = m[3];
    }
    const [subName, entry] = Object.entries(entries).find(([, e]) => e.path === p) ?? [p, {}];
    const treeSha = async (args) =>
      (/\b160000 commit ([0-9a-f]+)\t/.exec(await git(repo, args, { okCodes: [0, 128] })) ?? [])[1] ?? null;
    const recorded = await treeSha(['ls-tree', 'HEAD', '--', p]);
    const indexed = (/^160000 ([0-9a-f]+) /m.exec(await git(repo, ['ls-files', '-s', '--', p])) ?? [])[1] ?? null;
    const exists = await fs.stat(dir).then(
      (s) => s.isDirectory(),
      () => false,
    );
    const initialized =
      exists &&
      found.state !== 'uninitialized' &&
      (await fs.stat(path.join(dir, '.git')).then(
        () => true,
        () => false,
      ));
    const head = initialized
      ? (await git(dir, ['rev-parse', '-q', '--verify', 'HEAD'], { okCodes: [0, 1] })).trim() || null
      : null;
    const dirty = initialized && (await git(dir, ['status', '--porcelain'])).trim() !== '';
    const commit = async (id) => {
      if (!id || !initialized) return null;
      const out = (await git(dir, ['log', '-1', '--format=%H%x1f%s%x1f%ct', id, '--'], { okCodes: [0, 128] })).trim();
      if (!out) return { sha: id, subject: null, time: null };
      const [hash, subject, time] = out.split('\x1f');
      return { sha: hash, subject, time: Number(time) };
    };
    return {
      path: p,
      name: subName,
      url: entry.url ?? '',
      recorded,
      indexed,
      head,
      isNew: !recorded,
      isUninitialized: !initialized,
      isDeleted: !exists,
      isOutOfSync: Boolean(initialized && recorded && head !== recorded),
      isDirty: dirty,
      headCommit: await commit(head),
      recordedCommit: recorded && recorded !== head ? await commit(recorded) : null,
    };
  },

  // "Edit Submodule": point it at another URL (.gitmodules and its config).
  submoduleSetUrl(repo, sub, url) {
    if (typeof url !== 'string' || !url.trim() || url.trim().startsWith('-') || /[\0\n\r]/.test(url))
      throw new Error('Enter a URL');
    return git(repo, ['submodule', 'set-url', '--', files([sub])[0], url.trim()]);
  },

  // "Discard Submodule Changes": back to the commit HEAD records, with
  // its uncommitted changes and untracked files gone. A deleted folder comes back.
  async submoduleReset(repo, sub) {
    const p = files([sub])[0];
    const recorded = (/\b160000 commit ([0-9a-f]+)\t/.exec(
      await git(repo, ['ls-tree', 'HEAD', '--', p], { okCodes: [0, 128] }),
    ) ?? [])[1];
    if (recorded) await git(repo, ['reset', '-q', '--', p]);
    await git(repo, ['submodule', 'update', '--init', '--force', '--', p]);
    await git(await insideReal(repo, p), ['clean', '-fdq']);
  },

  // "Commit Changes": record the submodule's checked-out commit (and
  // .gitmodules), with `message` (the pending summary, if any) above the
  // "Updated submodule <name>" line.
  async submoduleCommit(repo, sub, message = '') {
    const info = await ops.submoduleInfo(repo, sub);
    await git(repo, ['add', '--', '.gitmodules', info.path]);
    const line = `${info.isNew ? 'Added' : 'Updated'} submodule ${info.name}`;
    return ops.commit(repo, `${String(message ?? '').trim()}\n${line}`.trim());
  },

  // "Delete this submodule": its folder, .gitmodules entry, config and
  // .git/modules copy. `commit` also commits the removal (only that).
  async submoduleRemove(repo, sub, commit) {
    const info = await ops.submoduleInfo(repo, sub);
    await git(repo, ['rm', '-q', '-f', '--', info.path]);
    await git(repo, ['config', '--remove-section', `submodule.${info.name}`], { okCodes: [0, 128] });
    const modules = (await git(repo, ['rev-parse', '--git-path', `modules/${info.name}`])).trim();
    const full = path.resolve(repo, modules);
    if (full.includes(`${path.sep}modules${path.sep}`)) await fs.rm(full, { recursive: true, force: true });
    if (commit)
      await git(repo, [
        'commit',
        '-q',
        '-m',
        `Removed submodule ${info.name}`,
        '--only',
        '--',
        '.gitmodules',
        info.path,
      ]);
  },

  // Init and check out submodules at the commits this repository records.
  submoduleUpdate(repo, list) {
    return git(repo, ['submodule', 'update', '--init', '--recursive', ...(list?.length ? ['--', ...files(list)] : [])]);
  },

  // "Add a new submodule": clone `url` into `dir` and record it.
  submoduleAdd(repo, url, dir) {
    name(url);
    return git(repo, ['submodule', 'add', '--', url, ...(dir ? [name(dir)] : [])]);
  },
};
