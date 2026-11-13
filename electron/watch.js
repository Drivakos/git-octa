const fs = require('node:fs');
const path = require('node:path');

// Watches a repository's .git folder and calls onChange(scope) 250 ms after
// the last change: 'status' when only the index changed (staging, or another
// tool refreshing it), so the status alone is read again; 'full' for anything
// else (refs, HEAD, config…). Objects and lock files are skipped: git writes
// them on the way to a change that shows up anyway. Returns a stop function.
//
// What is watched, as [folder, recursive] pairs. The recursive watcher can
// miss files that git renames into place (it may report only "config.lock"),
// so the top level (config, HEAD, index, packed-refs) is also watched
// directly. Recursive watching is native on macOS and Windows; on Linux Node
// walks the whole tree synchronously and adds an inotify watch per folder,
// which for objects/, lfs/objects/ (up to 65,536 folders) and modules/ blocks
// the main process and can use up the user's inotify limit. There only refs/
// is watched below the top level.
const watchTargets = (dir, platform = process.platform) =>
  platform === 'linux'
    ? [
        [dir, false],
        [path.join(dir, 'refs'), true],
      ]
    : [
        [dir, true],
        [dir, false],
      ];

/**
 * @param {string} dir
 * @param {(scope: 'status' | 'full') => void} onChange 'status': only the index changed.
 */
function watchGitDir(dir, onChange, platform = process.platform) {
  let timer = null;
  let full = false;
  const changed = (_evt, file) => {
    if (file && (file.startsWith('objects') || file.endsWith('.lock'))) return;
    if (file !== 'index') full = true;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const scope = full ? 'full' : 'status';
      full = false;
      onChange(scope);
    }, 250);
  };
  const watchers = [];
  for (const [folder, recursive] of watchTargets(dir, platform)) {
    try {
      const w = fs.watch(folder, { recursive }, changed);
      w.on('error', () => {});
      watchers.push(w);
    } catch {
      // Watching is a convenience; the UI also refreshes on focus.
    }
  }
  return () => {
    clearTimeout(timer);
    for (const w of watchers) w.close();
  };
}

module.exports = { watchGitDir, watchTargets };
