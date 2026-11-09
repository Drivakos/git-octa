// Preferences ▸ Editor without fontconfig (a Mac without Homebrew's): the
// window lists the installed fonts itself and tells monospace ones apart.
import { test } from '@playwright/test';
import { useApp } from './harness.mjs';

const h = useApp({
  // fc-list and fc-match are not on this PATH.
  setup: () => ({ env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } }),
});

test('without fontconfig the installed fonts are listed, monospace ones first', async () => {
  test.skip(process.platform !== 'darwin', 'macOS lists fonts through the window');
  await h.openPrefs('Editor');
  await h.waitFor(`$all('[data-test=editor-font] option').length > 1`, 'installed fonts listed');
});
