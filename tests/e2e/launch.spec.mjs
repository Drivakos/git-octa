// Opening from the command line and git-octa:// links.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, never, until, waitFor, mainEval } = h;
const launch = (...args) => h.launch(...args);
let fixture, demo;
test.beforeAll(() => ({ fixture, demo } = h));
let activeTab, appTab, first, demo3;

// A second repository next to the demo one.
test.beforeAll(async () => {
  execFileSync('git', ['init', '-q', '-b', 'main', path.join(fixture, 'demo-two')]);
});

test('git-octa <path> and git-octa:// links open (or switch to) a tab; a link selects its commit, an unknown folder asks first', async () => {
  // --- opening from the command line and links -----------------------------------
  // A second Git Octa hands its arguments to the running one and quits.
  activeTab = `(document.querySelector('.tab.active')?.textContent ?? '')`;
  launch('demo-two');
  await waitFor(`${activeTab}.includes('demo-two')`, 'git-octa demo-two opens a tab');
  // In development Chromium puts its switches before the app's folder, which
  // must not open as a repository.
  appTab = path.basename(path.resolve(import.meta.dirname, '..', '..'));
  if (await run(`return $all('.tab').some((t) => t.textContent.includes(${JSON.stringify(appTab)}))`))
    throw new Error('a second launch opened the app folder as a repository');
  first = gitc(demo, 'log', '--format=%H', '--grep=Commit number 1');
  launch(`git-octa://open?path=${encodeURIComponent(demo)}&commit=${first.slice(0, 7)}`);
  await waitFor(
    `${activeTab}.includes('demo') && !${activeTab}.includes('demo-two') && document.querySelector('.graph-row.selected .msg-text')?.textContent.startsWith('Commit number 1')`,
    'a link selects its commit',
  );
  // A folder Git Octa hasn't opened asks first.
  demo3 = path.join(fixture, 'demo-three');
  execFileSync('git', ['init', '-q', '-b', 'main', demo3]);
  launch(`git-octa://open?path=${encodeURIComponent(demo3)}`);
  await waitFor(`$t('.modal h3', 'Open a repository from a link')`, 'confirmation for an unknown folder');
  await run(`$click('.modal .dialog-actions button', 'Open')`);
  await waitFor(`${activeTab}.includes('demo-three')`, 'confirmed link opens the repository');
});

test('git-octa --json through an outdated launcher opens nothing and offers to update the command', async () => {
  // A git-octa launcher from before `git-octa --json` hands the words to the
  // app: it opens nothing and offers to update the command. The question is
  // answered (Cancel) in the main process, through the inspector run-ui.mjs starts.
  if (!process.env.GITOCTA_APP_BIN) {
    await mainEval(`(() => {
      const { dialog } = process.mainModule.require('electron');
      const real = dialog.showMessageBox;
      globalThis.__asked = null;
      dialog.showMessageBox = async (...a) => {
        dialog.showMessageBox = real;
        globalThis.__asked = (a.length > 1 ? a[1] : a[0]).message;
        return { response: 1, checkboxChecked: false };
      };
    })()`);
    const tabs = await run(`return $all('.tab').length`);
    launch('--json', 'log', '--limit', '20');
    await until(() => mainEval('globalThis.__asked'), 'a question about the outdated git-octa command', 10000);
    if ((await mainEval('globalThis.__asked')) !== 'The git-octa command is out of date')
      throw new Error('asked: ' + (await mainEval('globalThis.__asked')));
    await never(
      `$all('.tab').length !== ${tabs} || $t('.toast', 'Not a Git repository')`,
      'an outdated launcher’s --json words opened as repositories',
    );
  }
});
