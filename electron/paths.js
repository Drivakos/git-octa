// @ts-check
// Whether paths exist, checked off the main thread: a folder on a network
// drive that has gone away can be slow to answer.
const fs = require('node:fs');

/** @param {string} p */
const exists = (p) =>
  fs.promises.access(p).then(
    () => true,
    () => false,
  );

/** The paths still on disk. @param {string[]} paths */
async function existing(paths) {
  const found = await Promise.all(paths.map(exists));
  return paths.filter((_, i) => found[i]);
}

module.exports = { exists, existing };
