// Gravatar consent and the commit panel.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, shot, openPrefs } = h;
const refresh = () => h.refresh();
let demo;
test.beforeAll(() => ({ demo } = h));

// A commit with a co-author, by someone other than its committer.
test.beforeAll(async () => {
  fs.writeFileSync(path.join(demo, 'README.md'), 'main version\n');
  gitc(
    demo,
    'commit',
    '-q',
    '-m',
    'Main README',
    '-m',
    'Co-authored-by: Ann Lee <ann@example.com>',
    '--author',
    'Rae Author <rae@example.com>',
    '--',
    'README.md',
  );
  await refresh();
  await waitFor(`$t('.graph-scroll .graph-row', 'Main README')`, 'commit in the graph');
});

test('Preferences gear: Gravatar pictures are opt-in behind a consent prompt', async () => {
  await openPrefs('UI Customization');
  await run(`$t('.pref-control .check', 'Show Gravatar profile pictures').querySelector('input').click()`);
  await waitFor(`$t('.modal .dialog-msg', 'gravatar.com')`, 'gravatar consent dialog');
  await run(`$click('.modal button', 'Turn on')`);
  await waitFor(
    `$t('.pref-control .check', 'Show Gravatar profile pictures').querySelector('input').checked`,
    'gravatar enabled',
  );
  await key('Escape');
  await waitFor(`!document.querySelector('.prefs')`, 'preferences closed');
});

test('commit context menu, commit panel with change counts and Path/Tree toggle', async () => {
  await run(`$click('.graph-scroll .graph-row', 'Merge branch')`);
  await waitFor(`$t('.commit-subject', 'Merge branch') && document.querySelector('.change-counts')`, 'commit panel');
  await run(`$click('.seg button', 'Tree')`);
  await shot('08-commit-panel');
  await run(`$click('.seg button', 'Path')`);
});

test('commit panel: co-author avatars and a committer row', async () => {
  await run(`$click('.graph-scroll .graph-row', 'Main README')`);
  await waitFor(
    `$t('.commit-subject', 'Main README') && $t('.coauthors', 'Co-authors:') && $all('.coauthors .avatar').length === 1
    && $t('.coauthors .coauthor-name', 'Ann Lee') && $t('.author-people .person', 'committed')`,
    'co-author and committer rows',
  );
  await shot('08b-commit-coauthors');
});
