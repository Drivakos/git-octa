const fs = require('node:fs');

// Watches a repository's .git folder and calls onChange(scope) 250 ms after
// the last change: 'status' when only the index changed (staging, or another
// tool refreshing it), so the status alone is read again; 'full' for anything
// else (refs, HEAD, config…). Objects and lock files are skipped: git writes
// them on the way to a change that shows up anyway. Returns a stop function.
function watchGitDir(dir, onChange) {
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
  // The recursive watcher can miss files that git renames into place (it
  // may report only "config.lock"), so the top level (config, HEAD, index,
  // packed-refs) is also watched directly.
  const watchers = [];
  for (const recursive of [true, false]) {
    try {
      const w = fs.watch(dir, { recursive }, changed);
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

module.exports = { watchGitDir };
