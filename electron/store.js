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

// The same write off the main thread, for files saved often (the recent
// list, on every tab switch). Writes to one file run one at a time, in call
// order, so they never share the temporary file.
const queues = new Map();
function writeJsonAsync(file, value, mode = 0o600) {
  const text = JSON.stringify(value, null, 2);
  const write = async () => {
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    const fh = await fs.promises.open(tmp, 'w', mode);
    try {
      await fh.writeFile(text);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fs.promises.rename(tmp, file);
  };
  const next = (queues.get(file) ?? Promise.resolve()).then(write, write);
  const settle = () => {
    if (queues.get(file) === next) queues.delete(file);
  };
  next.then(settle, settle);
  queues.set(file, next);
  return next;
}

module.exports = { readJson, writeJson, writeJsonAsync, corrupted };
