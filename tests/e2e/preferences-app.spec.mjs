// App-wide preferences: UI, General, Experimental, External Tools, Editor, SSH, Profiles.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, never, until, waitFor, key, shot, openPrefs } = h;
let fixture, demo, shotsDir;
test.beforeAll(() => ({ fixture, demo, shotsDir } = h));

test('UI Customization: notification location, date locale + formats with live preview (graph and commit panel use them), toolbar labels, graph columns and description mode', async () => {
  // Preferences > UI Customization
  {
    await openPrefs('UI Customization');
    await waitFor(`document.querySelector('[data-test=toast-position]') && $t('.pref-sub', 'Date/Time')`, 'ui page');
    await run(`$select('[data-test=toast-position]', 'top-left')`);
    await run(`$select('[data-test=date-locale]', 'el')`);
    await run(
      `const i = document.querySelector('[data-test=date-dateTime]'); $type(i, 'YYYY-MM-DD [at] HH:mm'); $enter(i)`,
    );
    await waitFor(
      `/^[0-9]{4}-[0-9]{2}-[0-9]{2} at [0-9]{2}:[0-9]{2}$/.test(document.querySelector('[data-test=date-dateTime-preview]').textContent)`,
      'live date preview',
    );
    await run(
      `$type(document.querySelector('[data-test=date-word]'), 'D MMMM YYYY'); $enter(document.querySelector('[data-test=date-word]'))`,
    );
    await waitFor(
      `/^[0-9]+ [^ ]*ου [0-9]{4}$/.test(document.querySelector('[data-test=date-word-preview]').textContent)`,
      'Greek month name in the genitive',
    );
    await run(
      `document.querySelector('[data-test=toolbar-labels]').click(); document.querySelector('[data-test=col-date]').click(); document.querySelector('[data-test=col-refs]').click()`,
    );
    await run(`$select('[data-test=col-desc]', 'never')`);
    await shot('28-ui-prefs');
    await run(`$click('.pref-exit')`);
    await waitFor(
      `document.querySelector('.toolbar.no-labels') && !document.querySelector('.graph-header .c-refs') && !document.querySelector('.msg-desc')`,
      'labels, refs and descriptions hidden',
    );
    await waitFor(
      `/^[0-9]{4}-[0-9]{2}-[0-9]{2} at [0-9]{2}:[0-9]{2}$/.test($all('.graph-row:not(.wip) .c-date')[0]?.textContent ?? '')`,
      'graph dates use the format',
    );
    await run(`$click('.graph-row:not(.wip)')`);
    await waitFor(
      `/authored [0-9]{4}-[0-9]{2}-[0-9]{2} at/.test(document.querySelector('aside.right')?.textContent ?? '')`,
      'commit panel date uses the format',
    );
    await run(`$click('.graph-row.wip')`).catch(() => {});
    await run(`$prefs()`);
    await waitFor(`document.querySelector('.pref-exit')`, 'prefs');
    await run(`$click('.pref-exit')`);
    await waitFor(`document.querySelector('.toasts.top-left')`, 'toasts at the top left');
    // back to the defaults for the rest of the run
    await openPrefs('UI Customization');
    await waitFor(`document.querySelector('[data-test=toast-position]')`, 'ui page again');
    await run(
      `$select('[data-test=toast-position]', 'bottom-right'); $select('[data-test=date-locale]', ''); $select('[data-test=col-desc]', 'always')`,
    );
    await run(
      `const i = document.querySelector('[data-test=date-dateTime]'); $type(i, ''); $enter(i); const w = document.querySelector('[data-test=date-word]'); $type(w, ''); $enter(w)`,
    );
    await run(
      `document.querySelector('[data-test=toolbar-labels]').click(); document.querySelector('[data-test=col-date]').click(); document.querySelector('[data-test=col-refs]').click()`,
    );
    await run(`$click('.pref-exit')`);
    await waitFor(
      `!document.querySelector('.toolbar.no-labels') && document.querySelector('.graph-header .c-refs')`,
      'defaults back',
    );
  }
});

test('General: Auto-Prune (saved for the main process), submodules, .orig files, Show All / Initial (min 500) / Lazy Load commits, credential helper info', async () => {
  // Preferences > General
  {
    await openPrefs('General');
    await waitFor(
      `document.querySelector('[data-test=auto-prune]')?.disabled === false && $t('.pref-label', 'Commits to load at first') && $t('.pref-label', 'Saved credentials')`,
      'general page',
    );
    const labels = await run(`return $all('.pref-label').map((l) => l.textContent)`);
    for (const l of [
      'Background fetch (minutes)',
      'Auto-Prune',
      'Update submodules automatically',
      'Initial branch for new repositories',
      'Delete ".orig" files after merging',
      'Load the whole history',
      'Load older commits while scrolling',
      'Remember tabs',
    ]) {
      if (!labels.includes(l)) throw new Error('missing ' + l + ' in ' + labels);
    }
    await run(`document.querySelector('[data-test=auto-prune]').click()`);
    const settingsFile = path.join(path.dirname(shotsDir), 'userdata', 'settings.json');
    await until(
      () => !(JSON.parse(fs.readFileSync(settingsFile, 'utf8')).general?.autoPrune !== false),
      'auto-prune saved',
      5000,
    );
    if (JSON.parse(fs.readFileSync(settingsFile, 'utf8')).general?.autoPrune !== false)
      throw new Error('auto-prune not saved');
    await run(`document.querySelector('[data-test=auto-prune]').click()`);
    await run(
      `const i = document.querySelector('[data-test=initial-commits]'); $type(i, '100'); i.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`,
    );
    await waitFor(`document.querySelector('[data-test=initial-commits]').value === '500'`, 'minimum 500 commits');
    await run(`document.querySelector('[data-test=show-all-commits]').click()`);
    await waitFor(`document.querySelector('[data-test=initial-commits]').disabled`, 'show all disables the limit');
    await shot('27-general-prefs');
    await run(`document.querySelector('[data-test=show-all-commits]').click()`);
    await run(`$click('.pref-exit')`);
  }
});

test("Experimental: the git executable picker lists installs with versions and OpenSSH; a chosen git runs the app's commands, and PATH git can be restored", async () => {
  // Preferences > Experimental: choose the git executable
  {
    const bin = path.join(fixture, 'alt-git');
    fs.mkdirSync(bin, { recursive: true });
    const calls = path.join(bin, 'calls.log');
    const wrapper = path.join(bin, 'git');
    // The app puts `-c key=value` pairs before every command; log the command.
    fs.writeFileSync(
      wrapper,
      `#!/bin/sh\ncmd=; skip=\nfor a in "$@"; do\n  if [ -n "$skip" ]; then skip=; continue; fi\n  if [ "$a" = -c ]; then skip=1; continue; fi\n  cmd=$a; break\ndone\necho "$cmd" >> '${calls}'\nexec "$(command -v git)" "$@"\n`,
      { mode: 0o755 },
    );
    await openPrefs('Experimental');
    await waitFor(
      `document.querySelector('[data-test=git-executable]') && $t('.pref-sub', 'Git Executable') && $t('.pref-label', 'OpenSSH')`,
      'experimental page',
    );
    const options = await run(`return $all('[data-test=git-executable] option').map((o) => o.textContent)`);
    if (
      !options.some((o) => o.includes('git on your PATH')) ||
      !options.some((o) => /^\d+\.\d+.*: \//.test(o)) ||
      !options.includes('Browse for a git executable…')
    )
      throw new Error('options ' + options);
    await run(`await window.octa.setGitExecutable(${JSON.stringify(wrapper)})`);
    await run(`$click('.pref-nav', 'General')`);
    await openPrefs('Experimental');
    await waitFor(
      `document.querySelector('[data-test=git-executable]')?.value === ${JSON.stringify(wrapper)}`,
      'custom git selected',
    );
    await shot('26-experimental');
    await run(`$click('.pref-exit')`);
    await run(`$click('.graph-row.wip')`).catch(() => {});
    // the app's status polling and refreshes now go through the wrapper
    await until(
      () => fs.existsSync(calls) && /^status$/m.test(fs.readFileSync(calls, 'utf8')),
      'the chosen git runs status',
      10000,
    );
    if (!fs.existsSync(calls) || !/^status$/m.test(fs.readFileSync(calls, 'utf8')))
      throw new Error('the chosen git was not used');
    await openPrefs('Experimental');
    await waitFor(`document.querySelector('[data-test=git-executable]')`, 'experimental again');
    await run(`$select('[data-test=git-executable]', '')`);
    await waitFor(`$t('.toast, .sb-note', 'Using the git on your PATH')`, 'back to PATH git');
    await run(`$click('.pref-exit')`);
  }
});

test('External Tools: merge, diff, editor and terminal pickers (choices saved); a file opens in the external diff tool from its menu and with Ctrl+D', async () => {
  // Preferences > External Tools, and a file's changes in the external diff
  // tool from its context menu or Ctrl+D
  {
    await openPrefs('External Tools');
    await waitFor(
      `['merge-tool', 'diff-tool', 'editor', 'terminal'].every((t) => document.querySelector('[data-test=' + t + ']')) && $t('.pref-sub', 'Diff Tool')`,
      'external tools page',
    );
    await run(`$select('[data-test=editor]', 'custom')`);
    await waitFor(`document.querySelector('[data-test=editor-file]')`, 'custom editor command');
    const settingsFile = path.join(path.dirname(shotsDir), 'userdata', 'settings.json');
    await until(
      () => !(JSON.parse(fs.readFileSync(settingsFile, 'utf8')).tools?.editorId !== 'custom'),
      'editor choice saved',
      5000,
    );
    if (JSON.parse(fs.readFileSync(settingsFile, 'utf8')).tools?.editorId !== 'custom')
      throw new Error('editor choice not saved');
    await shot('29-external-tools');
    await run(`$select('[data-test=editor]', '')`);
    await run(`$click('.pref-exit')`);

    const seen = path.join(fixture, 'difftool-seen');
    const tool = path.join(fixture, 'fake-difftool.sh');
    fs.writeFileSync(tool, `#!/bin/sh\nprintf '%s|%s\\n' "$(cat "$1")" "$(cat "$2")" >> '${seen}'\n`, { mode: 0o755 });
    gitc(demo, 'config', 'difftool.fake.cmd', `'${tool}' "$LOCAL" "$REMOTE"`);
    await run(`await window.octa.settingsUpdate({ tools: { diffTool: 'fake' } })`);
    fs.writeFileSync(path.join(demo, 'tool.txt'), 'before');
    gitc(demo, 'add', 'tool.txt');
    gitc(demo, 'commit', '-q', '-m', 'add tool.txt');
    fs.writeFileSync(path.join(demo, 'tool.txt'), 'after');
    await run(`$click('.graph-row.wip')`).catch(() => {});
    await waitFor(`$t('.file-row', 'tool.txt')`, 'tool.txt changed');
    await run(`$ctx($t('.file-row', 'tool.txt'))`);
    await waitFor(
      `$t('.menu-item', 'Open in external diff tool')?.querySelector('.menu-keys')?.textContent === '${process.platform === 'darwin' ? '⌘D' : 'Ctrl+D'}'`,
      'diff tool menu item',
    );
    await run(`$click('.menu-item', 'Open in external diff tool')`);
    await until(() => fs.existsSync(seen), 'the diff tool ran', 5000);
    await h.clickUntil(`$click('.file-row', 'tool.txt')`, `$all('.hunk').length >= 1`, 'tool.txt diff');
    await key('d', { ctrl: true });
    await until(
      () => !((fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8') : '').split('\n').length < 3),
      'the diff tool ran twice',
      5000,
    );
    const got = fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8') : '';
    if (got !== 'before|after\nbefore|after\n') throw new Error('diff tool saw ' + JSON.stringify(got));
    await run(`await window.octa.settingsUpdate({ tools: { diffTool: 'merge' } })`);
  }
});

test('Editor: installed fonts (monospace only or all) set the diff font, line numbers can be hidden, end of line saved; Notifications: results go to the desktop while the window is in the background', async () => {
  // Preferences > Editor: font, line numbers, end of line; Notifications
  {
    await openPrefs('Editor');
    await waitFor(`$all('[data-test=editor-font] option').length > 1`, 'installed fonts listed');
    const mono = await run(`return $all('[data-test=editor-font] option').length`);
    await run(`document.querySelector('[data-test=mono-only]').click()`);
    await waitFor(`$all('[data-test=editor-font] option').length > ${mono}`, 'all fonts when not only monospace');
    await run(`document.querySelector('[data-test=mono-only]').click()`);
    const font = await run(`return $all('[data-test=editor-font] option')[1].value`);
    await run(`$select('[data-test=editor-font]', ${JSON.stringify(font)})`);
    await run(`document.querySelector('[data-test=line-numbers]').click()`);
    await run(`$select('[data-test=editor-eol]', 'crlf')`);
    await waitFor(`document.documentElement.classList.contains('no-line-numbers')`, 'line numbers hidden');
    await shot('30-editor-prefs');
    await openPrefs('Notifications');
    await waitFor(`document.querySelector('[data-test=desktop-notifications]')`, 'notifications page');
    await run(`document.querySelector('[data-test=desktop-notifications]').click()`);
    await waitFor(`(await window.octa.uiPrefs()).data.desktopNotifications === true`, 'notifications saved');
    await run(`$click('.pref-exit')`);
    // The tool.txt diff is still open behind Preferences; clicking it again would close it.
    await run(`if (!$t('.file-row.active', 'tool.txt')) $click('.file-row', 'tool.txt')`);
    await waitFor(
      `$all('.diff-table').length && getComputedStyle(document.querySelector('.diff-table')).fontFamily.includes(${JSON.stringify(font)})`,
      'diff uses the chosen font',
    );
    await waitFor(
      `$all('.diff-table td.ln').length && getComputedStyle(document.querySelector('.diff-table td.ln')).display === 'none'`,
      'diff without line numbers',
    );
    // Results reach the desktop while the window is in the background.
    await run(
      `window.__notes = []; window.Notification = class { constructor(title, o) { window.__notes.push(title + ': ' + o.body); } static permission = 'granted'; }; document.hasFocus = () => false`,
    );
    await key('l', { ctrl: true });
    await waitFor(`window.__notes.some((n) => /Fetched/.test(n))`, 'desktop notification for fetch');
    await run(`delete document.hasFocus`);
    await openPrefs('Editor');
    await run(
      `$select('[data-test=editor-font]', ''); document.querySelector('[data-test=line-numbers]').click(); $select('[data-test=editor-eol]', 'auto')`,
    );
    await openPrefs('Notifications');
    await run(`document.querySelector('[data-test=desktop-notifications]').click()`);
    await run(`$click('.pref-exit')`);
  }
});

test('SSH: local agent by default; Generate creates an ed25519 pair and uses it (agent off), public key copied, agent back on', async () => {
  // Preferences > SSH: local agent, or a key pair generated here
  {
    await openPrefs('SSH');
    await waitFor(
      `document.querySelector('[data-test=ssh-agent]')?.checked && document.querySelector('[data-test=ssh-private]').disabled`,
      'ssh page with the agent on',
    );
    await run(`document.querySelector('[data-test=ssh-generate]').click()`);
    await waitFor(`$t('.toast, .sb-note', 'git_octa_ed25519')`, 'ssh key generated', 30000);
    await waitFor(
      `!document.querySelector('[data-test=ssh-agent]').checked && $t('.ssh-file', 'git_octa_ed25519.pub')`,
      'key in use',
    );
    const sshDir = path.join(path.dirname(shotsDir), 'ssh');
    const pub = fs.readFileSync(path.join(sshDir, 'git_octa_ed25519.pub'), 'utf8');
    if (!pub.startsWith('ssh-ed25519 ') || !fs.existsSync(path.join(sshDir, 'git_octa_ed25519')))
      throw new Error('key pair not written');
    const saved = JSON.parse(
      fs.readFileSync(path.join(path.dirname(shotsDir), 'userdata', 'settings.json'), 'utf8'),
    ).ssh;
    if (saved.useAgent !== false || saved.privateKey !== path.join(sshDir, 'git_octa_ed25519'))
      throw new Error('ssh settings ' + JSON.stringify(saved));
    await run(`$click('.pref-control button', 'Copy Public Key')`);
    await waitFor(`$t('.toast, .sb-note', 'Public key copied')`, 'public key copied');
    await shot('31-ssh');
    await run(`document.querySelector('[data-test=ssh-agent]').click()`);
    await waitFor(`$t('.toast, .sb-note', 'Using the local SSH agent')`, 'agent back on');
    await run(`$click('.pref-exit')`);
  }
});

test('Profiles: edit the default profile (written to .gitconfig), add "Work" and switch to it; with .gitconfig updates off switching leaves it alone; delete', async () => {
  // Preferences > Profiles: switch author identities, kept in ~/.gitconfig or not
  {
    const globalGit = (k) => {
      try {
        return execFileSync('git', ['config', '--global', '--get', k], { encoding: 'utf8' }).trim();
      } catch {
        return '';
      }
    };
    const until = (fn, what) => h.until(fn, what, 4000);
    const blur = (sel, value) =>
      run(
        `const i = document.querySelector(${JSON.stringify(sel)}); $type(i, ${JSON.stringify(value)}); i.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`,
      );
    await openPrefs('Profiles');
    await waitFor(
      `$all('[data-test=profile-row]').length === 1 && $t('.profile-item.active', 'Default Profile') && document.querySelector('[data-test=sync-gitconfig]').checked`,
      'default profile',
    );
    await run(`$click('.profile-item.active button', 'Edit')`);
    await waitFor(`document.querySelector('[data-test=profile-author]')`, 'profile form');
    // Two fields edited in quick succession both stick.
    await blur('[data-test=profile-author]', 'Ada Lovelace');
    await blur('[data-test=profile-email]', 'ada@example.com');
    await until(
      () => globalGit('user.name') === 'Ada Lovelace' && globalGit('user.email') === 'ada@example.com',
      'profile not written to .gitconfig',
    );
    await waitFor(
      `$t('.profile-item.active', 'Ada Lovelace') && $t('.profile-item.active', 'ada@example.com')`,
      'both fields kept',
    );
    await run(`document.querySelector('[data-test=add-profile]').click()`);
    await waitFor(
      `$all('[data-test=profile-row]').length === 2 && document.querySelector('[data-test=profile-name]')?.value === 'Profile 2'`,
      'new profile being edited',
    );
    await blur('[data-test=profile-name]', 'Work');
    await waitFor(`$t('.profile-item', 'Work')`, 'profile renamed');
    await blur('[data-test=profile-author]', 'Ada at Work');
    await waitFor(`$t('.profile-item', 'Ada at Work')`, 'work author');
    await blur('[data-test=profile-email]', 'ada@work.example');
    await waitFor(`$t('.profile-item', 'ada@work.example')`, 'work email');
    if (globalGit('user.email') !== 'ada@example.com')
      throw new Error('editing an inactive profile changed .gitconfig');
    await run(`$click('.profile-item:not(.active) button', 'Switch')`);
    await waitFor(`$t('.profile-item.active', 'Work') && $t('.pref-profile-name', 'Work')`, 'switched to Work');
    await until(
      () => globalGit('user.email') === 'ada@work.example' && globalGit('user.name') === 'Ada at Work',
      'switch not written',
    );
    await shot('32-profiles');
    await run(`document.querySelector('[data-test=sync-gitconfig]').click()`);
    await waitFor(`!document.querySelector('[data-test=sync-gitconfig]').checked`, 'sync off');
    await run(`$click('.profile-item:not(.active) button', 'Switch')`);
    await waitFor(`$t('.profile-item.active', 'Default Profile')`, 'switched back');
    await never(() => globalGit('user.email') !== 'ada@work.example', '.gitconfig changed while not kept updated', 300);
    await run(`document.querySelector('[data-test=sync-gitconfig]').click()`);
    await until(() => globalGit('user.email') === 'ada@example.com', 'turning sync back on writes the active profile');
    await run(`$click('.profile-item:not(.active) button', 'Delete')`);
    await waitFor(`$all('[data-test=profile-row]').length === 1`, 'profile deleted');
    await run(`$click('.pref-exit')`);
  }
});
