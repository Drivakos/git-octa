import { useEffect, useState } from 'react';

// Per-viewer UI preferences; storage can be unavailable, so never rely on it.
export function load(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(`octa.${key}`));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(`octa.${key}`, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

// Carry over settings saved under the names earlier versions used.
function migrate() {
  try {
    const auto = localStorage.getItem('octa.smartBranches');
    if (auto !== null) {
      if (localStorage.getItem('octa.autoFocusBranches') === null) localStorage.setItem('octa.autoFocusBranches', auto);
      localStorage.removeItem('octa.smartBranches');
    }
    const hover = load('graphHover', null);
    if (hover && 'ghostRefs' in hover) {
      const { ghostRefs, ...rest } = hover;
      save('graphHover', { fadedRefs: ghostRefs, ...rest });
    }
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith('octa.refView:')) continue;
      const { solo, smart, ...rest } = load(key.slice(5), {});
      if (solo !== undefined || smart !== undefined) save(key.slice(5), { focus: solo ?? [], auto: !!smart, ...rest });
    }
  } catch {
    /* ignore */
  }
}
migrate();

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
