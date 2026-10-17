// Preferences > Editor > End of Line Character, used when the app writes a
// file you edited (the conflict editor's output). 'auto' keeps the endings
// the text already has.
let eol = 'auto';
export const setEol = (v) => {
  eol = v || 'auto';
};
export function withEol(text) {
  if (eol === 'lf') return text.replace(/\r\n/g, '\n');
  if (eol === 'crlf') return text.replace(/\r?\n/g, '\r\n');
  return text;
}
