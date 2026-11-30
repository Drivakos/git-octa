// The interface's preferences: kept in settings.json (electron/settings.js
// setUi) and read and written by the page through src/storage.js, which
// carries over what versions up to 0.10 kept in localStorage.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('settings.setUi replaces each key whole, removes null keys and leaves other settings alone', () => {
  const settings = require('../../electron/settings.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octa-ui-'));
  try {
    settings.useDir(dir);
    settings.update({ favorites: ['/r'] });
    settings.setUi({ graphHover: { highlightRows: false, fadedRefs: true }, zoom: 1.2 });
    settings.setUi({ graphHover: { highlightRows: true }, zoom: null });
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    assert.deepEqual(saved.ui, { graphHover: { highlightRows: true } });
    assert.deepEqual(saved.favorites, ['/r']);
    assert.deepEqual(settings.get().ui, { graphHover: { highlightRows: true } });
  } finally {
    settings.useDir(null);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A page with the preload bridge and a localStorage, as storage.js sees it.
function fakePage({ saved = {}, local = {} } = {}) {
  const store = new Map(Object.entries(local).map(([k, v]) => [`octa.${k}`, JSON.stringify(v)]));
  const sent = [];
  const listeners = {};
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    removeItem: (k) => store.delete(k),
    setItem: (k, v) => store.set(k, String(v)),
  };
  // Object.keys(localStorage) lists its items.
  globalThis.localStorage = new Proxy(globalThis.localStorage, {
    ownKeys: () => [...store.keys()],
    getOwnPropertyDescriptor: (t, k) =>
      store.has(k) ? { enumerable: true, configurable: true, value: store.get(k) } : undefined,
  });
  globalThis.window = {
    octa: {
      uiPrefs: async () => ({ ok: true, data: structuredClone(saved) }),
      setUiPrefs: async (patch) => {
        sent.push(patch);
        return { ok: true };
      },
    },
    addEventListener: (name, fn) => (listeners[name] = fn),
  };
  return { store, sent, listeners };
}

test('storage.js: carries localStorage over once, keeps settings.json first, then saves changes a moment later', async () => {
  const page = fakePage({
    saved: { theme: 'light' },
    local: {
      theme: 'dark',
      smartBranches: true,
      graphHover: { ghostRefs: false, highlightRows: true },
      'refView:/r': { solo: ['refs/heads/main'], smart: true, hide: [] },
      zoom: 1.1,
    },
  });
  page.store.set('octa.broken', '{not json');
  page.store.set('other.key', '"kept"');
  const storage = await import('../../src/storage.js');
  try {
    await storage.init();
    // settings.json wins over the old copy; the old names become today's.
    assert.equal(storage.load('theme', 'x'), 'light');
    assert.equal(storage.load('autoFocusBranches', false), true);
    assert.equal(storage.load('smartBranches', 'gone'), 'gone');
    assert.deepEqual(storage.load('graphHover', {}), { fadedRefs: false, highlightRows: true });
    assert.deepEqual(storage.load('refView:/r', {}), { focus: ['refs/heads/main'], auto: true, hide: [] });
    // Only what settings.json didn't have is sent, once; the old copies go.
    assert.equal(page.sent.length, 1);
    assert.equal('theme' in page.sent[0], false);
    assert.equal(page.sent[0].zoom, 1.1);
    assert.deepEqual(
      [...page.store.keys()].sort(),
      ['octa.broken', 'other.key'],
      'what could not be read, and keys of others, stay',
    );

    // Each load is a copy.
    storage.load('graphHover', {}).fadedRefs = true;
    assert.equal(storage.load('graphHover', {}).fadedRefs, false);
    assert.equal(storage.load('missing', 7), 7);

    // Changes go out together a moment later; an unchanged value doesn't.
    page.sent.length = 0;
    storage.save('zoom', 1.1);
    storage.save('diffView', 'split');
    storage.save('panelWidths', { left: 200 });
    storage.save('panelWidths', { left: 260 });
    assert.equal(page.sent.length, 0, 'nothing sent yet');
    await sleep(400);
    assert.deepEqual(page.sent, [{ diffView: 'split', panelWidths: { left: 260 } }]);
    // Closing or reloading the page sends what is still waiting.
    storage.save('zoom', 1.3);
    page.listeners.pagehide();
    assert.deepEqual(page.sent.at(-1), { zoom: 1.3 });
  } finally {
    delete globalThis.window;
    delete globalThis.localStorage;
  }
});
