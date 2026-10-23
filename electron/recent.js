const { app } = require('electron');
const path = require('node:path');
const store = require('./store');

const file = () => path.join(app.getPath('userData'), 'recent.json');

// Read once and kept in memory (main is the only writer), so a save still
// being written never loses an earlier one.
let cached = null;
const read = () => (cached ??= store.readJson(file(), []));
const write = (list) => {
  cached = list;
  return store.writeJsonAsync(file(), list);
};

// Every repository in the list, including ones no longer on disk.
exports.paths = () => [...read()];
exports.add = (p) => write([p, ...read().filter((x) => x !== p)].slice(0, 15));
exports.remove = (p) => write(read().filter((x) => x !== p));
