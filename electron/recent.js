const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const file = () => path.join(app.getPath('userData'), 'recent.json');

function read() {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8'));
  } catch {
    return [];
  }
}

function write(list) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(list, null, 2));
}

exports.list = () => read().filter((p) => fs.existsSync(p));
exports.add = (p) => write([p, ...read().filter((x) => x !== p)].slice(0, 15));
exports.remove = (p) => write(read().filter((x) => x !== p));
