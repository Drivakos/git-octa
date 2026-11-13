import { useEffect, useState } from 'react';

// The interface's own preferences (theme, columns, panel widths, tabs,
// views...). They live in the main process's settings.json, next to every
// other setting: read once before the first render (init), kept here, and
// written back a moment after they change.

let prefs = {};
let pending = {};
let timer = null;
const WRITE_DELAY = 300;

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

// Writes the changes not saved yet; resolves once they are.
export function flush() {
  clearTimeout(timer);
  timer = null;
  if (!Object.keys(pending).length) return Promise.resolve();
  const patch = pending;
  pending = {};
  return window.octa.setUiPrefs(patch).catch(() => {});
}

// Up to 0.10 these preferences were kept in the page's localStorage, as
// `octa.<key>`: carried over once, under the names they have today, then
// removed there. Returns them and the localStorage names they came from.
function fromLocalStorage() {
  const found = {};
  const names = [];
  try {
    for (const name of Object.keys(localStorage)) {
      if (!name.startsWith('octa.')) continue;
      try {
        found[name.slice(5)] = JSON.parse(localStorage.getItem(name));
        names.push(name);
      } catch {
        /* not JSON: leave it out */
      }
    }
  } catch {
    return { found, names };
  }
  // Names earlier versions used.
  if ('smartBranches' in found) {
    found.autoFocusBranches ??= found.smartBranches;
    delete found.smartBranches;
  }
  if (found.graphHover && 'ghostRefs' in found.graphHover) {
    const { ghostRefs, ...rest } = found.graphHover;
    found.graphHover = { fadedRefs: ghostRefs, ...rest };
  }
  for (const key of Object.keys(found)) {
    if (!key.startsWith('refView:') || !found[key]) continue;
    const { solo, smart, ...rest } = found[key];
    if (solo !== undefined || smart !== undefined) found[key] = { focus: solo ?? [], auto: !!smart, ...rest };
  }
  return { found, names };
}

function clearLocalStorage(names) {
  try {
    for (const name of names) localStorage.removeItem(name);
  } catch {
    /* ignore */
  }
}

// Reads the saved preferences before the app renders. Never fails: without
// them the app starts with its defaults.
export async function init() {
  try {
    const r = await window.octa.uiPrefs();
    if (r.ok && r.data && typeof r.data === 'object') prefs = r.data;
  } catch {
    /* keep the defaults */
  }
  const { found, names } = fromLocalStorage();
  if (names.length) {
    // What settings.json already has wins over the old copy.
    const carried = Object.fromEntries(
      Object.keys(found)
        .filter((k) => !(k in prefs))
        .map((k) => [k, found[k]]),
    );
    prefs = { ...carried, ...prefs };
    const r = Object.keys(carried).length ? await window.octa.setUiPrefs(carried).catch(() => null) : { ok: true };
    if (r?.ok) clearLocalStorage(names);
  }
  // A reload or closing the window still saves the last change.
  window.addEventListener('pagehide', flush);
}

// A saved value; each call gets its own copy, so changing it changes nothing here.
export function load(key, fallback) {
  const v = prefs[key];
  return v === undefined || v === null ? fallback : structuredClone(v);
}

export function save(key, value) {
  if (same(prefs[key], value)) return;
  prefs[key] = value;
  pending[key] = value ?? null;
  timer ??= setTimeout(flush, WRITE_DELAY);
}

// useState that is saved under `key`. An object default is merged under the
// saved value, so settings added later get their defaults.
export function usePersistedState(key, fallback) {
  const [value, setValue] = useState(() =>
    fallback && typeof fallback === 'object' && !Array.isArray(fallback)
      ? { ...fallback, ...load(key, {}) }
      : load(key, fallback),
  );
  useEffect(() => save(key, value), [key, value]);
  return [value, setValue];
}
