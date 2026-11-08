// Commit signing preferences, per repository and global.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, until, waitFor, shot, openPrefs } = h;
let fixture, demo, shotsDir;
test.beforeAll(() => ({ fixture, demo, shotsDir } = h));
let sshKey, signError, genError, genKey, globalGit;

test('Commit Signing preferences (SSH key picked from the list, sign by default, this repository), Preferences search → signed commit; badge goes from Signed to Verified with signature details', async () => {
  // commit signing: set up SSH signing for this repository, commit signed by default
  // In the SSH folder (GITOCTA_SSH_DIR), so the dialog lists it to pick.
  sshKey = path.join(path.dirname(shotsDir), 'ssh', 'signing-key');
  fs.mkdirSync(path.dirname(sshKey), { recursive: true });
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'ada@example.com', '-f', sshKey]);
  await openPrefs('Commit Signing');
  await waitFor(`$t('.pref-control button', 'Settings for demo')`, 'signing page');
  await run(`$click('.pref-control button', 'Settings for demo')`);
  await waitFor(`$t('.modal h3', 'Commit Signing')`, 'signing dialog');
  await run(`$click('.modal .seg button', 'SSH')`);
  await waitFor(`$t('.modal .warn-text', 'SSH signing needs a key')`, 'key required');
  // The listed key fills the field when picked.
  await waitFor(`$t('.modal .key-choice', 'signing-key.pub (ada@example.com)')`, 'ssh key listed');
  await run(`$click('.modal .key-choice', 'signing-key.pub')`);
  await waitFor(
    `$t('.modal .field', 'Signing key').querySelector('input').value === ${JSON.stringify(sshKey + '.pub')} && $t('.modal .key-choice.on', 'signing-key.pub')`,
    'ssh key picked',
  );
  await run(
    `$t('.modal .check', 'Sign every commit').querySelector('input').click(); $click('.modal .seg button', 'This repository')`,
  );
  await shot('13-signing-dialog');
  await run(`$click('.modal button[type=submit]')`);
  await waitFor(`$t('.toast, .sb-note', 'Saved commit signing settings for this repository')`, 'signing saved');
  // Preferences search keeps the matching sections and marks the setting.
  await run(`$type('[data-test=prefs-search]', 'word wrap')`);
  await waitFor(
    `$all('.pref-nav').map((b) => b.textContent.trim()).join() === 'Editor' && $t('.prefs-page h2', 'Editor') && $t('.pref-row.pref-hit', 'Word Wrap')`,
    'search finds Word Wrap',
  );
  await run(`$type('[data-test=prefs-search]', 'no such setting')`);
  await waitFor(`$t('.pref-none', 'No settings match') && !$all('.pref-nav').length`, 'search without matches');
  await run(`$type('[data-test=prefs-search]', '')`);
  await waitFor(`$all('.pref-nav').length > 10 && !document.querySelector('.pref-hit')`, 'search cleared');
  await run(`$click('.pref-exit')`);
  if (gitc(demo, 'config', 'gpg.format') !== 'ssh' || gitc(demo, 'config', 'commit.gpgsign') !== 'true')
    throw new Error('signing config not written');
  await waitFor(
    `$commitOptions() && $t('.commit-options .check', 'Sign commit (SSH)')?.querySelector('input').checked`,
    'sign commit on by default',
  );
  fs.writeFileSync(path.join(demo, 'signed.txt'), 'signed\n');
  gitc(demo, 'add', 'signed.txt');
  await waitFor(`$t('.file-row', 'signed.txt')`, 'staged file');
  await waitFor(`!document.querySelector('.toast')`, 'earlier toasts gone', 15000);
  await waitFor(`$commitOptions() && $t('.commit-options label', 'Push after committing')`, 'commit options open');
  await run(
    `const push = $t('.commit-options label', 'Push after committing').querySelector('input'); if (push.checked) push.click();`,
  );
  await run(`$type('.summary', 'Signed from Git Octa')`);
  await waitFor(
    `$t('.commit-btn', 'Commit Changes to 1 File') && !document.querySelector('.commit-btn').disabled`,
    'commit button ready',
  );
  await run(`$click('.commit-btn')`);
  await waitFor(
    `$all('.graph-scroll .msg-text')[0]?.textContent === 'Signed from Git Octa' || document.querySelector('.toast.error')`,
    'signed commit',
  );
  signError = await run(`return document.querySelector('.toast.error')?.textContent`);
  if (signError) throw new Error('signing failed: ' + signError);
  if (!gitc(demo, 'cat-file', 'commit', 'HEAD').includes('BEGIN SSH SIGNATURE')) throw new Error('commit not signed');
  await run(`$click('.graph-scroll .graph-row', 'Signed from Git Octa')`);
  await waitFor(`$t('.sig-badge', 'Signed')`, 'unverified badge');
  fs.writeFileSync(
    path.join(fixture, 'allowed-signers'),
    `ada@example.com ${fs.readFileSync(sshKey + '.pub', 'utf8')}`,
  );
  gitc(demo, 'config', 'gpg.ssh.allowedSignersFile', path.join(fixture, 'allowed-signers'));
  await run(`$click('.graph-scroll .graph-row', 'Merge branch')`);
  await run(`$click('.graph-scroll .graph-row', 'Signed from Git Octa')`);
  await waitFor(`$t('.sig-badge', 'Verified')`, 'verified badge');
  await run(`$click('.sig-badge')`);
  await waitFor(
    `$t('.sig-details', 'SSH Signature Details') && $t('.sig-details', 'Good signature')`,
    'signature details',
  );
  await shot('14-signature');
  for (const k of ['gpg.format', 'user.signingkey', 'commit.gpgsign', 'tag.gpgSign', 'gpg.ssh.allowedSignersFile']) {
    try {
      execFileSync('git', ['config', '--unset', k], { cwd: demo, stdio: 'ignore' });
    } catch {
      /* not set */
    }
  }
});

test('Commit Signing page (global): GPG format, program, key list, Create a GPG Key sets the new 4096-bit key (…), sign tags by default', async () => {
  // The Commit Signing page edits the global git config:
  // Create a GPG Key (in the test's private GNUPGHOME) becomes the key.
  await openPrefs('Commit Signing');
  await waitFor(
    `document.querySelector('[data-test=signing-format]')?.value === 'openpgp' && document.querySelector('[data-test=gpg-generate]')`,
    'signing page',
  );
  await run(`document.querySelector('[data-test=gpg-generate]').click()`);
  await waitFor(
    `$t('.toast, .sb-note', 'Created Ada Lovelace <ada@example.com>') || document.querySelector('.toast.error')`,
    'gpg key generated',
    60000,
  );
  genError = await run(`return document.querySelector('.toast.error')?.textContent`);
  if (genError) throw new Error('key generation: ' + genError);
  await waitFor(
    `/^[0-9A-F]{16}$/.test(document.querySelector('[data-test=signing-key]').value)`,
    'generated key selected',
  );
  genKey = await run(`return document.querySelector('[data-test=signing-key]').value`);
  if (!execFileSync('gpg', ['--list-secret-keys', '--with-colons', genKey], { encoding: 'utf8' }).includes(':4096:'))
    throw new Error('generated key ' + genKey);
  globalGit = (k) => {
    try {
      return execFileSync('git', ['config', '--global', '--get', k], { encoding: 'utf8' }).trim();
    } catch {
      return '';
    }
  };
  if (globalGit('user.signingkey') !== genKey) throw new Error('key not in the global config');
  await run(`document.querySelector('[data-test=sign-tags]').click()`);
  await until(() => !(globalGit('tag.gpgSign') !== 'true'), 'sign tags saved', 5000);
  if (globalGit('tag.gpgSign') !== 'true') throw new Error('sign tags not saved');
  await run(`$select('[data-test=signing-format]', 'ssh')`);
  await waitFor(
    `document.querySelector('[data-test=signing-key]').value === '' && $t('[data-test=signing-key] option', 'Browse for a key')`,
    'ssh keys',
  );
  await until(() => !(globalGit('gpg.format') !== 'ssh'), 'SSH format saved', 5000);
  if (globalGit('gpg.format') !== 'ssh' || globalGit('user.signingkey')) throw new Error('format change not saved');
  await run(`$select('[data-test=signing-format]', 'openpgp')`);
  await waitFor(`$t('[data-test=signing-key] option', ${JSON.stringify(genKey)})`, 'gpg keys again');
  await shot('14b-gpg-generated');
  await run(`document.querySelector('[data-test=sign-tags]').click()`);
  await until(() => !(globalGit('tag.gpgSign') !== 'false'), 'sign tags off saved', 5000);
  await run(`$click('.pref-exit')`);
});
