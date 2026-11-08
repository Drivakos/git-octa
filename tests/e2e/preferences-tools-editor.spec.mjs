// Preferences: External Tools, Editor (seen in the diff), General, UI
// Customization, Privacy and Conflict Warnings.
import fs from 'node:fs';
import path from 'node:path';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, openPrefs } = h;
let fixture;
test.beforeAll(() => ({ fixture } = h));

const toast = (text) => `$t('.toast, .sb-note', ${JSON.stringify(text)})`;
const ui = (expr) => `(await window.octa.uiPrefs()).data.${expr}`;
const settings = (expr) => `(await window.octa.settingsGet()).data.${expr}`;
const row = (label) =>
  `$all('.pref-row').find((r) => r.querySelector('.pref-label')?.textContent === ${JSON.stringify(label)})`;
const control = (label, sel = 'input') => `${row(label)}.querySelector(${JSON.stringify(sel)})`;
const click = (label, sel = 'input') => run(`${control(label, sel)}.click()`);
// A text box that saves on Enter (SavedInput).
const enter = (el, value) => run(`const i = ${el}; $type(i, ${JSON.stringify(value)}); $enter(i)`);

test('External Tools: an installed merge and diff tool, an editor found on PATH (its commands shown), a custom editor and a custom terminal command, each saved', async () => {
  // Stand-ins on the app's PATH: git lists meld as a merge and diff tool, zed is an editor.
  const bin = path.join(fixture, 'tool-bin');
  fs.mkdirSync(bin, { recursive: true });
  for (const name of ['meld', 'zed']) fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  await h.app.evaluate(
    (_e, [dir, sep]) => {
      process.env.PATH = dir + sep + process.env.PATH;
    },
    [bin, path.delimiter],
  );
  await openPrefs('External Tools');
  await waitFor(
    `$t('[data-test=merge-tool] option', 'Meld') && $t('[data-test=editor] option', 'Zed')`,
    'tools found on PATH',
    60000,
  );
  await run(`$select('[data-test=merge-tool]', 'meld')`);
  await waitFor(`${settings('tools.mergeTool')} === 'meld'`, 'merge tool saved');
  await waitFor(toast('Saved'), 'saved toast');
  await run(`$select('[data-test=diff-tool]', 'meld')`);
  await waitFor(`${settings('tools.diffTool')} === 'meld'`, 'diff tool saved');
  await run(`$select('[data-test=diff-tool]', '')`);
  await waitFor(`${settings('tools.diffTool')} === ''`, 'diff tool from git config');
  // A preset editor shows the commands it runs.
  await run(`$select('[data-test=editor]', 'zed')`);
  await waitFor(`$t('.mono-help', 'zed %f') && $t('.mono-help', 'zed %d')`, 'editor commands shown');
  await waitFor(
    `${settings('tools.editor')} === 'zed %f' && ${settings('tools.editorRepo')} === 'zed %d'`,
    'editor saved',
  );
  // A custom editor: both commands.
  await run(`$select('[data-test=editor]', 'custom')`);
  await waitFor(`document.querySelector('[data-test=editor-file]')`, 'custom editor fields');
  await enter(`document.querySelector('[data-test=editor-file]')`, 'my-editor --line %f');
  await waitFor(`${settings('tools.editor')} === 'my-editor --line %f'`, 'open file command saved');
  await enter(control('Open Repo Command'), 'my-editor %d');
  await waitFor(`${settings('tools.editorRepo')} === 'my-editor %d'`, 'open repo command saved');
  // A custom terminal.
  await run(`$select('[data-test=terminal]', 'custom')`);
  await waitFor(control('Terminal Command'), 'terminal command field');
  await enter(control('Terminal Command'), 'my-term --dir %d');
  await waitFor(
    `${settings('tools.terminal')} === 'my-term --dir %d' && ${settings('tools.terminalId')} === 'custom'`,
    'terminal saved',
  );
  // Back to the defaults.
  await run(`$select('[data-test=merge-tool]', '')`);
  await waitFor(`${settings('tools.mergeTool')} === ''`, 'merge tool from git config');
  await run(`$select('[data-test=diff-tool]', 'merge')`);
  await run(`$select('[data-test=editor]', '')`);
  await waitFor(
    `${settings('tools.editor')} === '' && $t('.pref-row', 'Files open in the system default application')`,
    'no editor',
  );
  await run(`$select('[data-test=terminal]', '')`);
  await waitFor(`${settings('tools.terminal')} === '' && $t('.pref-row', 'Uses $TERMINAL')`, 'automatic terminal');
});

test('Editor: font size, tab size, word wrap and the default diff view show in the diff; syntax highlighting and line endings saved', async () => {
  await run(`$click('.pref-exit')`);
  await run(`$click('.graph-row.wip')`);
  await h.clickUntil(`$click('.file-row', 'app.txt')`, `$all('.diff-table').length`, 'app.txt diff');
  await openPrefs('Editor');
  await waitFor(`document.querySelector('[data-test=editor-font-size]')`, 'editor page');
  await run(`$type('[data-test=editor-font-size]', '16')`);
  await run(`$type(${control('Tab Size')}, '2')`);
  await run(`document.querySelector('[data-test=word-wrap]').click()`);
  await run(`document.querySelector('[data-test=syntax-highlighting]').click()`);
  await run(`$select('[data-test=editor-eol]', 'lf')`);
  await run(`$select(${control('Default Diff View', 'select')}, 'split')`);
  await waitFor(
    `${ui('editor.fontSize')} === 16 && ${ui('editor.tabSize')} === 2 && ${ui('editor.syntaxHighlighting')} === false && ${ui('editor.eol')} === 'lf' && ${ui('diffWrap')} === false && ${ui('diffView')} === 'split'`,
    'editor preferences saved',
  );
  // Out of range: kept within 9–24 and 1–8.
  await run(`$type('[data-test=editor-font-size]', '40')`);
  await waitFor(`document.querySelector('[data-test=editor-font-size]').value === '24'`, 'font size at most 24');
  await run(`$type('[data-test=editor-font-size]', '16')`);
  await run(`$click('.pref-exit')`);
  await waitFor(
    `(() => { const t = document.querySelector('.diff-table.split'); if (!t) return false; const s = getComputedStyle(t); return s.fontSize === '16px' && s.tabSize === '2'; })()`,
    'split diff in 16px with 2-space tabs',
  );
  await waitFor(`document.querySelector('.diff-body.nowrap')`, 'diff without word wrap');
  // Back to the defaults.
  await openPrefs('Editor');
  await run(`$type('[data-test=editor-font-size]', '12')`);
  await run(`$type(${control('Tab Size')}, '4')`);
  await run(`document.querySelector('[data-test=word-wrap]').click()`);
  await run(`document.querySelector('[data-test=syntax-highlighting]').click()`);
  await run(`$select('[data-test=editor-eol]', 'auto')`);
  await run(`$select(${control('Default Diff View', 'select')}, 'hunk')`);
  await waitFor(
    `${ui('editor.fontSize')} === 12 && ${ui('diffView')} === 'hunk' && ${ui('diffWrap')} === true`,
    'defaults back',
  );
});

test('General: background fetch, update checks, submodules, default pull, initial branch, .orig files, lazy loading, remember tabs, conflict warnings (Conflict Warnings links back here)', async () => {
  await openPrefs('General');
  await waitFor(`document.querySelector('[data-test=check-updates]')`, 'general page');
  await run(`$type(${control('Background fetch (minutes)')}, '75')`);
  await waitFor(`${ui('autoFetch')} === 60`, 'background fetch at most 60');
  await run(`$type(${control('Background fetch (minutes)')}, '7')`);
  await waitFor(`${ui('autoFetch')} === 7`, 'background fetch saved');
  await run(`document.querySelector('[data-test=check-updates]').click()`);
  await waitFor(`${settings('general.checkUpdates')} === false`, 'update checks off');
  await click('Update submodules automatically');
  await waitFor(`${settings('general.updateSubmodules')} === true`, 'submodule updates on');
  await run(`$select(${control('Default Pull', 'select')}, 'rebase')`);
  await waitFor(`${ui('pullMode')} === 'rebase'`, 'default pull saved');
  await enter(control('Initial branch for new repositories'), 'trunk');
  await waitFor(toast('Saved to your global git config'), 'initial branch saved');
  if (gitc(fixture, 'config', '--global', 'init.defaultBranch') !== 'trunk')
    throw new Error('init.defaultBranch not set');
  await click('Delete ".orig" files after merging');
  await waitFor(`${settings('general.deleteOrig')} === false`, '.orig files kept');
  await click('Load older commits while scrolling');
  await waitFor(`${ui('commitLoading.lazy')} === false`, 'lazy loading off');
  await click('Remember tabs');
  await waitFor(`${ui('rememberTabs')} === false`, 'remember tabs off');
  await click('Warn about conflicts with the target branch');
  await waitFor(`${ui('conflictDetection')} === false`, 'conflict warnings off');
  // The repository's Conflict Warnings page says so and links back.
  await openPrefs('Conflict Warnings');
  await waitFor(`$t('.pref-warn', 'Turned off for all repositories in General preferences')`, 'turned off everywhere');
  await run(`$click('.pref-row button.link', 'Open General preferences')`);
  await waitFor(`document.querySelector('[data-test=check-updates]')`, 'back on General');
  // Back to the defaults.
  await click('Warn about conflicts with the target branch');
  await click('Remember tabs');
  await click('Load older commits while scrolling');
  await click('Delete ".orig" files after merging');
  await click('Update submodules automatically');
  await run(`document.querySelector('[data-test=check-updates]').click()`);
  await run(`$select(${control('Default Pull', 'select')}, 'ff')`);
  await run(`$type(${control('Background fetch (minutes)')}, '10')`);
  await waitFor(
    `${ui('conflictDetection')} && ${ui('rememberTabs')} && ${ui('commitLoading.lazy')} && ${settings('general.deleteOrig')} !== false && ${settings('general.updateSubmodules')} === false && ${settings('general.checkUpdates')} !== false && ${ui('pullMode')} === 'ff' && ${ui('autoFetch')} === 10`,
    'general defaults back',
  );
});

test('Conflict Warnings: the repository switch is saved', async () => {
  await openPrefs('Conflict Warnings');
  const check = `$t('.pref-row .check', 'Warn about conflicts in demo').querySelector('input')`;
  await waitFor(`${check}?.checked`, 'on for demo');
  await run(`${check}.click()`);
  await waitFor(
    `(await window.octa.repoSettings(${JSON.stringify(h.demo)})).data.conflict?.enabled === false && !${check}.checked`,
    'off for demo',
  );
  await run(`${check}.click()`);
  await waitFor(
    `(await window.octa.repoSettings(${JSON.stringify(h.demo)})).data.conflict?.enabled === true`,
    'on again',
  );
});

test('UI Customization: theme, logo, spell-check, initials, avatars (Gravatar asks first), auto-focus branches, every graph column, hover options, left panel and zoom', async () => {
  await openPrefs('UI Customization');
  await waitFor(`document.querySelector('[data-test=logo]')`, 'ui page');
  await run(`$select(${control('Theme', 'select')}, 'light')`);
  await waitFor(`document.documentElement.dataset.theme === 'light' && ${ui('theme')} === 'light'`, 'light theme');
  await run(`$select(${control('Theme', 'select')}, 'dark')`);
  await waitFor(`document.documentElement.dataset.theme === 'dark'`, 'dark theme');
  await run(`$select('[data-test=logo]', 'light')`);
  await waitFor(`${ui('logo')} === 'light'`, 'logo saved');
  await run(`$select('[data-test=logo]', 'theme')`);
  await click('Spell-check commit messages');
  await waitFor(`${ui('spellcheck')} === false`, 'spell-check off');
  await run(`document.querySelector('[data-test=initials-only]').click()`);
  await waitFor(`${ui('initialsOnly')} === true`, 'initials only');
  await run(`$t('.check', 'Show GitHub profile pictures').querySelector('input').click()`);
  await waitFor(`${ui('githubAvatars')} === false`, 'github avatars off');
  await run(`$t('.check', 'Show Gravatar profile pictures').querySelector('input').click()`);
  await waitFor(`$t('.modal h3', 'Show Gravatar profile pictures')`, 'gravatar asks first');
  await run(`$click('.modal button', 'Turn on')`);
  await waitFor(`${ui('gravatar')} === true`, 'gravatar on');
  await run(`$t('.check', 'Show Gravatar profile pictures').querySelector('input').click()`);
  await waitFor(`${ui('gravatar')} === false`, 'gravatar off without asking');
  await run(`$select('[data-test=branch-visibility]', 'auto')`);
  await waitFor(`${ui('autoFocusBranches')} === true`, 'auto-focus branches');
  await run(`$select('[data-test=branch-visibility]', 'all')`);
  for (const [label, key] of [
    ['Author column', 'author'],
    ['Message column', 'message'],
    ['SHA column', 'sha'],
    ['Changes column', 'changes'],
    ['Graph lines column', 'graph'],
    ['Slim graph column', 'compactGraph'],
  ]) {
    const before = await run(`return !!${control(label)}.checked`);
    await click(label);
    await waitFor(`${ui(`columns?.${key}`)} === ${!before}`, `${label} saved`);
    await click(label);
    await waitFor(`${ui(`columns?.${key}`)} === ${before}`, `${label} back`);
  }
  await run(
    `document.querySelector('[data-test=highlight-rows]').click(); document.querySelector('[data-test=faded-refs]').click()`,
  );
  await waitFor(
    `${ui('graphHover.highlightRows')} === false && ${ui('graphHover.fadedRefs')} === false`,
    'hover options off',
  );
  await click('Show the left panel');
  await waitFor(`${ui('sidebarCollapsed')} === true`, 'left panel hidden');
  const dpr = await run(`return window.devicePixelRatio`);
  await run(`$select(${control('Zoom', 'select')}, '1.2')`);
  await waitFor(`${ui('zoom')} === 1.2 && Math.abs(window.devicePixelRatio / ${dpr} - 1.2) < 0.01`, 'zoomed to 120%');
  // Back to the defaults.
  await run(`$select(${control('Zoom', 'select')}, '1')`);
  await waitFor(`Math.abs(window.devicePixelRatio - ${dpr}) < 0.01`, 'zoom back');
  await click('Show the left panel');
  await run(
    `document.querySelector('[data-test=highlight-rows]').click(); document.querySelector('[data-test=faded-refs]').click()`,
  );
  await run(`$t('.check', 'Show GitHub profile pictures').querySelector('input').click()`);
  await run(`document.querySelector('[data-test=initials-only]').click()`);
  await click('Spell-check commit messages');
  await waitFor(
    `${ui('spellcheck')} && !${ui('initialsOnly')} && ${ui('githubAvatars')} && !${ui('sidebarCollapsed')} && ${ui('graphHover.highlightRows')} && ${ui('autoFocusBranches')} === false`,
    'ui defaults back',
  );
});

test('Privacy: reports on, Choose what to send, each detail saved; Open Logs Folder opens the logs folder', async () => {
  await openPrefs('Privacy');
  await waitFor(`document.querySelector('[data-test=report-enabled]')?.disabled === false`, 'privacy page');
  await waitFor(`document.querySelector('[data-test=report-choose]').disabled`, 'choose is off while reports are off');
  await run(`document.querySelector('[data-test=report-enabled]').click()`);
  await waitFor(
    `${settings('reporting.enabled')} === true && !document.querySelector('[data-test=report-choose]').disabled`,
    'reports on',
  );
  await run(`document.querySelector('[data-test=report-choose]').click()`);
  await waitFor(`${settings('reporting.choose')} === false`, 'reports sent without asking');
  for (const [key, label] of [
    ['git', 'Which git Git Octa uses'],
    ['stack', "Where in Git Octa's code"],
    ['settings', 'Settings that change how git talks'],
    ['activity', 'The last commands Git Octa ran'],
  ]) {
    const before = await run(`return $t('.check', ${JSON.stringify(label)}).querySelector('input').checked`);
    await run(`$t('.check', ${JSON.stringify(label)}).querySelector('input').click()`);
    await waitFor(`!!${settings(`reporting.fields?.${key}`)} === ${!before}`, `${key} saved`);
  }
  await run(`document.querySelector('[data-test=open-logs]').click()`);
  const logs = await h.app.evaluate(({ app }) => app.getPath('logs'));
  await h.until(async () => (await h.opened()).includes(logs), 'logs folder opened');
  // Back to the defaults.
  await run(`document.querySelector('[data-test=report-choose]').click()`);
  await run(`document.querySelector('[data-test=report-enabled]').click()`);
  await waitFor(
    `${settings('reporting.enabled')} === false && ${settings('reporting.choose')} !== false`,
    'reports off',
  );
  await run(`$click('.pref-exit')`);
});
