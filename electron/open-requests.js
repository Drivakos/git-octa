// @ts-check
// Repositories asked for on the command line or by a git-octa:// link, until
// the page takes them (app:takeOpens). The page may not be listening yet at
// startup, so 'app:open' only tells it to come and take them.
const window = require('./window');

/** @type {import('./launch').OpenTarget[]} */
const pending = [];

/** @param {import('./launch').OpenTarget[]} targets */
function queue(targets) {
  if (!targets.length) return;
  pending.push(...targets);
  window.emit('app:open');
  window.show();
}

/** Hands the waiting targets over, each marked with whether `known` has its folder. @param {Set<string>} known */
function take(known) {
  return pending.splice(0).map((t) => ({ ...t, known: known.has(t.path) }));
}

module.exports = { queue, take };
