// Character encodings for repositories that don't use UTF-8.

// Preferences > Encoding: each repository's file encoding, used to read
// diffs, blame and files. Git's own output (paths, messages) stays UTF-8.
const encodings = new Map();
const setEncoding = (repo, enc) => {
  if (enc && enc.toLowerCase() !== 'utf-8') encodings.set(repo, enc);
  else encodings.delete(repo);
};
const textOf = (repo) => ({ decode: encodings.get(repo) });
function decodeText(buf, enc) {
  try {
    return new TextDecoder(enc).decode(buf);
  } catch {
    return buf.toString('utf8');
  }
}
// The way back for single-byte encodings (Windows 125x, ISO 8859, KOI8):
// each of the 256 bytes decodes to its own character.
const byteMaps = new Map();
function byteMap(enc) {
  if (!byteMaps.has(enc)) {
    let map = null;
    try {
      const chars = [...new TextDecoder(enc).decode(Uint8Array.from({ length: 256 }, (_, i) => i))];
      if (chars.length === 256) map = new Map(chars.map((c, i) => [c, i]));
    } catch {
      /* unknown encoding */
    }
    byteMaps.set(enc, map);
  }
  return byteMaps.get(enc);
}
// A patch made from decoded diff text, with its content lines turned back
// into the file's bytes so `git apply` matches them.
function encodePatch(patch, enc) {
  const map = byteMap(enc);
  if (!map)
    throw new Error(
      `Staging parts of a file isn't possible in ${enc}. Stage the whole file, or set the encoding to UTF-8.`,
    );
  const parts = patch.split(/(?<=\n)/).map((line) => {
    if (!/^[ +-]/.test(line) || /^(\+\+\+|---) /.test(line)) return Buffer.from(line, 'utf8');
    const bytes = [];
    for (const c of line) {
      const b = map.get(c);
      if (b === undefined) throw new Error(`"${c}" can't be written in ${enc}`);
      bytes.push(b);
    }
    return Buffer.from(bytes);
  });
  return Buffer.concat(parts);
}
// Text edited in the app, written back in the file's encoding.
function encodeText(text, enc) {
  if (!enc) return Buffer.from(text, 'utf8');
  const map = byteMap(enc);
  if (!map) throw new Error(`Saving files isn't possible in ${enc}. Set the encoding to UTF-8 to edit this file.`);
  const bytes = [];
  for (const c of text) {
    const b = map.get(c);
    if (b === undefined) throw new Error(`"${c}" can't be written in ${enc}`);
    bytes.push(b);
  }
  return Buffer.from(bytes);
}

module.exports = {
  encodings,
  setEncoding,
  textOf,
  decodeText,
  encodePatch,
  encodeText,
};
