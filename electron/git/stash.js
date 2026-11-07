// Stashes.
const { git } = require('./run');
const { moved, popStash, stashPushed } = require('./shared');
const { files, literal, sha, stashRef } = require('./validate');

module.exports = {
  async stashes(repo) {
    const out = await git(repo, ['stash', 'list', '--format=%gd%x1f%H%x1f%ct%x1f%P%x1f%gs%x1f%B%x1e']);
    return out
      .split('\x1e')
      .map((r) => r.replace(/^\n/, ''))
      .filter(Boolean)
      .map((rec) => {
        const [ref, hash, time, parents, subject, full] = rec.split('\x1f');
        // The stash list flattens a multi-line message onto one line; while it
        // still matches the stash commit's message (it wasn't renamed), take
        // the first line as the message and the rest as its description.
        const lines = full.trimEnd().split('\n');
        const whole =
          lines
            .map((l) => l.trim())
            .filter(Boolean)
            .join(' ') === subject.trim();
        const message = whole ? lines[0] : subject;
        // The first parent is the commit the stash was made on. `name` drops
        // git's "On <branch>: " prefix.
        return {
          ref,
          sha: hash,
          time: Number(time),
          base: parents.split(' ')[0],
          index: parents.split(' ')[1],
          message,
          name: /^On [^:]+: (.*)$/.exec(message)?.[1] ?? message,
          body: whole ? lines.slice(1).join('\n').trim() : '',
        };
      });
  },

  // The new stash's sha, or null when git saved nothing (see stashPushed).
  stashPush(repo, message) {
    return stashPushed(repo, message);
  },

  // Pop the stash with this sha, wherever it is in the list now.
  stashPopSha(repo, stash) {
    return popStash(repo, stash);
  },

  // Stash only the given files ("Stash file").
  stashFiles(repo, list, message) {
    return git(repo, [
      'stash',
      'push',
      '--include-untracked',
      ...(message ? ['-m', String(message)] : []),
      '--',
      ...literal(list),
    ]);
  },

  // git can't reword a stash in place. The stash list is the reflog of
  // refs/stash, so rebuild it with the new message: every stash keeps its
  // commit and its place in the list, and the "On <branch>:" prefix stays.
  async stashRename(repo, ref, message) {
    if (typeof message !== 'string' || !message.trim() || /[\n\r\0]/.test(message))
      throw new Error('Enter a stash message');
    const index = Number(/\d+/.exec(stashRef(ref))[0]);
    const entries = await stashEntries(repo);
    if (index >= entries.length) throw new Error(`${ref} no longer exists`);
    const prefix = /^(?:WIP on|On) [^:]+: /.exec(entries[index].message)?.[0] ?? '';
    entries[index] = { oid: entries[index].oid, message: prefix.replace(/^WIP on/, 'On') + message.trim() };
    await rebuild(repo, entries);
  },

  // Bring one file back from a stash; untracked files live in its third parent.
  async stashApplyFile(repo, ref, file) {
    stashRef(ref);
    files([file]);
    try {
      return await git(repo, ['restore', `--source=${ref}`, '--worktree', '--', ...literal([file])]);
    } catch (e) {
      if (!/did not match/.test(e.message)) throw e;
      return git(repo, ['restore', `--source=${ref}^3`, '--worktree', '--', ...literal([file])]);
    }
  },

  stashApply(repo, ref) {
    return git(repo, ['stash', 'apply', stashRef(ref)]);
  },

  stashPop(repo, ref) {
    return git(repo, ['stash', 'pop', stashRef(ref)]);
  },

  // Resolves with what stashRestore needs to bring the stash back.
  async stashDrop(repo, ref) {
    const index = Number(/\d+/.exec(stashRef(ref))[0]);
    const entry = (await stashEntries(repo))[index];
    await git(repo, ['stash', 'drop', stashRef(ref)]);
    return entry && { ...entry, index };
  },

  // Drop the stash with this sha, wherever it is in the list now: stashes
  // made since it was picked move it down.
  async stashDropSha(repo, stash) {
    const index = (await stashEntries(repo)).findIndex((e) => e.oid === sha(stash));
    if (index < 0) throw moved('That stash', stash, '');
    await git(repo, ['stash', 'drop', `stash@{${index}}`]);
    return { index };
  },

  // A dropped stash back in its place in the list, with its message.
  async stashRestore(repo, { oid, message, index }) {
    sha(oid);
    if (typeof message !== 'string' || /[\n\r\0]/.test(message)) throw new Error('Invalid stash message');
    const entries = await stashEntries(repo);
    entries.splice(Math.min(Math.max(0, Number(index) || 0), entries.length), 0, { oid, message });
    await rebuild(repo, entries);
  },
};

// The stash list (newest first) as stash commits and reflog messages.
async function stashEntries(repo) {
  return (await git(repo, ['log', '-g', '--format=%H%x1f%gs', 'refs/stash'], { okCodes: [0, 128] }))
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [oid, message] = l.split('\x1f');
      return { oid, message };
    });
}

// Writes the stash list again, newest first.
async function rebuild(repo, entries) {
  await git(repo, ['update-ref', '-d', 'refs/stash']);
  try {
    for (const { oid, message } of [...entries].reverse()) await git(repo, ['stash', 'store', '-m', message, oid]);
  } catch (e) {
    throw new Error(
      `${e.message}\n\nThe stashes are safe as commits ${entries.map(({ oid }) => oid.slice(0, 10)).join(', ')}; "git stash store <commit>" brings one back.`,
      { cause: e },
    );
  }
}
