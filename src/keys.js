// Shortcut labels are written once, as on Windows and Linux ("Ctrl+Shift+P").
// On macOS, where ⌘ does what Ctrl does, they show as the Mac does: modifier
// symbols in the system's order (⌃ ⌥ ⇧ ⌘), no plus signs ("⇧⌘P").
export const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent);

// Redo as each system has it (both work everywhere).
export const REDO_KEYS = isMac ? 'Ctrl+Shift+Z' : 'Ctrl+Y';

const MAC_MODS = [
  ['Alt', '⌥'],
  ['Shift', '⇧'],
  ['Ctrl', '⌘'],
];
const MAC_KEYS = { Enter: '↩' };

// Every "Ctrl+…" / "Alt+…" / "Shift+…" combination in `text`.
export function keyLabel(text, mac = isMac) {
  return String(text).replace(/\b((?:(?:Ctrl|Alt|Shift)\+)+)(\S+?)(?=$|[\s),])/g, (_, mods, key) => {
    const k = key.length === 1 ? key.toUpperCase() : key;
    if (!mac) return mods + k;
    const has = mods.split('+');
    return (
      MAC_MODS.filter(([m]) => has.includes(m))
        .map(([, sym]) => sym)
        .join('') + (MAC_KEYS[k] ?? k)
    );
  });
}
