// JSON files in userData (settings, secrets, recent repositories). Writes go
// to a temporary file that is then renamed over the old one, so a crash or a
// full disk mid-write leaves the previous file whole. A file that can't be
// parsed is moved aside as <name>.corrupt-<time> (reported through
// `corrupted`), never overwritten with defaults by the next write.
const fs = require('node:fs');
const path = require('node:path');

const corrupted = [];

function readJson(file, fallback) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return fallback;
  }
  try {
    return JSON.parse(text);
  } catch {
    const backup = `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    fs.renameSync(file, backup);
    corrupted.push({ file, backup });
    return fallback;
  }
}

function writeJson(file, value, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  const fd = fs.openSync(tmp, 'w', mode);
  try {
    fs.writeFileSync(fd, JSON.stringify(value, null, 2));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

module.exports = { readJson, writeJson, corrupted };
