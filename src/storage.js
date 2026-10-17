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
