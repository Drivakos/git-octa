const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const store = require('./store');

const file = () => path.join(app.getPath('userData'), 'recent.json');

const read = () => store.readJson(file(), []);
const write = (list) => store.writeJson(file(), list);

exports.list = () => read().filter((p) => fs.existsSync(p));
exports.add = (p) => write([p, ...read().filter((x) => x !== p)].slice(0, 15));
exports.remove = (p) => write(read().filter((x) => x !== p));
