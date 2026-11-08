// Image diffs.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc, png } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, shot } = h;
let demo;
test.beforeAll(() => ({ demo } = h));
let dims;

test('image diff shows the old and new image (…) and a difference overlay', async () => {
  // image diff: old and new side by side, then the difference overlay
  fs.writeFileSync(path.join(demo, 'logo.png'), png(4, 4, [200, 30, 30]));
  gitc(demo, 'add', 'logo.png');
  gitc(demo, 'commit', '-qm', 'Add logo');
  fs.writeFileSync(path.join(demo, 'logo.png'), png(6, 3, [30, 30, 200]));
  await waitFor(`$t('.file-row', 'logo.png')`, 'changed image listed', 10000);
  await h.clickUntil(
    `$click('.file-row', 'logo.png')`,
    `$all('.image-pane img').length === 2 && $all('.image-pane img').every((i) => i.naturalWidth > 0)`,
    'old and new images',
  );
  dims = await run(`return $all('.image-pane .small').map((e) => e.textContent)`);
  if (!/^4 × 4 px/.test(dims[0]) || !/^6 × 3 px/.test(dims[1])) throw new Error('image sizes: ' + dims);
  await shot('12-image-diff');
  await run(`$t('.image-diff label', 'Show the difference').querySelector('input').click()`);
  await waitFor(`document.querySelector('.image-frame.overlay img.blend')`, 'overlay');
  await key('Escape');
  gitc(demo, 'checkout', '--', 'logo.png');
});
