// Preferences: the Commit Signing dialog's Create a GPG Key, the Commit
// Signing page's Browse, key list and Copy Public Key, and the Browse buttons
// of SSH, Git Hooks and the git executable (the native Open dialog is
// answered in the main process).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from '@playwright/test';
import { useApp, gitc } from './harness.mjs';

const h = useApp();
const { run, waitFor, key, openPrefs, palette } = h;
let fixture, demo, keyFile, gnupg;
const toast = (text) => `$t('.toast, .sb-note', ${JSON.stringify(text)})`;
const settings = (expr) => `(await window.octa.settingsGet()).data.${expr}`;
const copied = () => h.app.evaluate(() => globalThis.copied);
const globalGit = (k) => {
  try {
    return gitc(fixture, 'config', '--global', '--get', k);
  } catch {
    return '';
  }
};

test.beforeAll(async () => {
  ({ fixture, demo } = h);
  // An SSH key pair of the test's own.
  const keys = path.join(fixture, 'keys');
  fs.mkdirSync(keys);
  keyFile = path.join(keys, 'id_test');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'test@example.com', '-f', keyFile]);
  // Copies are recorded, not put on the system clipboard other test runs share.
  await h.app.evaluate(({ clipboard }) => {
    globalThis.copied = [];
    clipboard.writeText = (t) => void globalThis.copied.push(t);
  });
  // A private GPG home with a short path: gpg-agent's socket path must fit in
  // 104 bytes on macOS, which a deep checkout's fixture folder can exceed.
  gnupg = fs.mkdtempSync(path.join(os.tmpdir(), 'octa-gpg-'));
  fs.chmodSync(gnupg, 0o700);
  await h.app.evaluate((_e, dir) => void (process.env.GNUPGHOME = dir), gnupg);
});

test.afterAll(() => {
  if (!gnupg) return;
  try {
    execFileSync('gpgconf', ['--kill', 'gpg-agent'], { env: { ...process.env, GNUPGHOME: gnupg }, stdio: 'ignore' });
  } catch {
    // no gpg here
  }
  fs.rmSync(gnupg, { recursive: true, force: true });
});

test('Commit Signing dialog: Create a GPG Key fills in the new key, saved for this repository; Copy Public Key copies it; Cancel', async () => {
  await key('P', { ctrl: true, shift: true });
  await palette('Set Up Commit Signing');
  await waitFor(`$t('.signing-dialog h3', 'Commit Signing')`, 'signing dialog');
  await run(`$click('.signing-dialog .seg button', 'OpenPGP')`);
  await run(`$click('.signing-dialog button', 'Create a GPG Key')`);
  await waitFor(
    `$t('.signing-dialog .ok-text', 'Save to sign with it') || document.querySelector('.signing-dialog .error-text')`,
    'gpg key generated',
    90000,
  );
  const error = await run(`return document.querySelector('.signing-dialog .error-text')?.textContent`);
  if (error) throw new Error('key generation: ' + error);
  const id = await run(`return $t('.signing-dialog .field', 'Signing key').querySelector('input').value`);
  if (!/^[0-9A-F]{16}$/.test(id)) throw new Error('generated key id ' + id);
  await waitFor(
    `document.querySelector('[data-test=signing-key-choices] .key-choice.on')?.title === ${JSON.stringify(id)}`,
    'new key listed and picked',
  );
  await run(`$click('.signing-dialog .seg button', 'This repository')`);
  await run(`$click('.signing-dialog button[type=submit]')`);
  await waitFor(toast('Saved commit signing settings for this repository'), 'saved for the repository');
  if (gitc(demo, 'config', '--local', 'user.signingkey') !== id) throw new Error('key not in the repository config');
  if (globalGit('user.signingkey') === id) throw new Error('key written to the global config');
  // Copy Public Key: the repository's key, armored.
  await key('P', { ctrl: true, shift: true });
  await palette('Set Up Commit Signing');
  await waitFor(`$t('.signing-dialog h3', 'Commit Signing')`, 'signing dialog again');
  await run(`$click('.signing-dialog .dialog-actions button', 'Copy Public Key')`);
  await waitFor(toast('Public key copied to clipboard'), 'copied');
  if (!(await copied()).some((t) => t.includes('BEGIN PGP PUBLIC KEY BLOCK'))) throw new Error('no public key copied');
  await run(`$click('.signing-dialog .dialog-actions button', 'Cancel')`);
  await waitFor(`!document.querySelector('.signing-dialog')`, 'dialog closed');
  gitc(demo, 'config', '--local', '--unset', 'user.signingkey');
});

test('Commit Signing page (SSH): Browse for a key and for the program, Reload keys, Copy Public Key', async () => {
  await openPrefs('Commit Signing');
  await waitFor(`document.querySelector('[data-test=signing-format]')`, 'signing page');
  await run(`$select('[data-test=signing-format]', 'ssh')`);
  await waitFor(`$t('[data-test=signing-key] option', 'Browse for a key')`, 'ssh keys');
  await waitFor(
    `document.querySelector('.pref-row button:disabled')?.textContent === 'Copy Public Key'`,
    'nothing to copy yet',
  );
  await h.pickNextFile(`${keyFile}.pub`);
  await run(`$select('[data-test=signing-key]', '__browse')`);
  await h.until(() => globalGit('user.signingkey') === `${keyFile}.pub`, 'browsed key saved');
  await waitFor(
    `document.querySelector('[data-test=signing-key]').value === ${JSON.stringify(`${keyFile}.pub`)}`,
    'browsed key shown',
  );
  const program = execFileSync('which', ['ssh-keygen'], { encoding: 'utf8' }).trim();
  await h.pickNextFile(program);
  await run(`$t('.pref-row', 'SSH Program').querySelector('button').click()`);
  await h.until(() => globalGit('gpg.ssh.program') === program, 'browsed program saved');
  await waitFor(
    `document.querySelector('[data-test=signing-program]').value === ${JSON.stringify(program)}`,
    'program shown',
  );
  await run(`document.querySelector('.pref-row button[title="Reload keys"]').click()`);
  await waitFor(
    `document.querySelector('[data-test=signing-key]').value === ${JSON.stringify(`${keyFile}.pub`)}`,
    'key kept after reload',
  );
  await run(`$click('.pref-row button', 'Copy Public Key')`);
  await waitFor(toast('Public key copied to clipboard'), 'copied');
  const pub = fs.readFileSync(`${keyFile}.pub`, 'utf8').trim();
  if (!(await copied()).includes(pub)) throw new Error('ssh public key not copied');
  // Back to the defaults.
  await run(`$type('[data-test=signing-program]', ''); $enter(document.querySelector('[data-test=signing-program]'))`);
  await h.until(() => globalGit('gpg.ssh.program') === '', 'program cleared');
  await run(`$select('[data-test=signing-format]', 'openpgp')`);
  await h.until(() => globalGit('user.signingkey') === '' && globalGit('gpg.format') !== 'ssh', 'openpgp again');
});

test('SSH: with the agent off, Browse picks the private key (and its .pub) and the public key; Copy Public Key', async () => {
  await openPrefs('SSH');
  await waitFor(`document.querySelector('[data-test=ssh-agent]')`, 'ssh page');
  await waitFor(`document.querySelector('[data-test=ssh-private]').disabled`, 'Browse off while the agent is used');
  await run(`document.querySelector('[data-test=ssh-agent]').click()`);
  await waitFor(
    `!document.querySelector('[data-test=ssh-private]').disabled && ${toast('Using the SSH key below')}`,
    'agent off',
  );
  await h.pickNextFile(keyFile);
  await run(`document.querySelector('[data-test=ssh-private]').click()`);
  await waitFor(
    `${settings('ssh.privateKey')} === ${JSON.stringify(keyFile)} && ${settings('ssh.publicKey')} === ${JSON.stringify(`${keyFile}.pub`)}`,
    'private key and its .pub saved',
  );
  await waitFor(`$t('.ssh-file', ${JSON.stringify(keyFile)})`, 'key shown');
  // The public key on its own.
  const other = path.join(fixture, 'keys', 'other.pub');
  fs.copyFileSync(`${keyFile}.pub`, other);
  await h.pickNextFile(other);
  await run(`document.querySelector('[data-test=ssh-public]').click()`);
  await waitFor(`${settings('ssh.publicKey')} === ${JSON.stringify(other)}`, 'public key saved');
  await run(`$click('.pref-row button', 'Copy Public Key')`);
  await waitFor(toast('Public key copied to clipboard'), 'ssh key copied');
  if (!(await copied()).includes(fs.readFileSync(other, 'utf8').trim())) throw new Error('ssh public key not copied');
  await run(`document.querySelector('[data-test=ssh-agent]').click()`);
  await waitFor(`${settings('ssh.useAgent')} === true`, 'agent on again');
});

test('Git Hooks: Browse picks the hooks folder (core.hooksPath); clearing the field goes back to the default', async () => {
  const hooks = path.join(fixture, 'my-hooks');
  fs.mkdirSync(hooks);
  fs.writeFileSync(path.join(hooks, 'pre-commit'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  await openPrefs('Git Hooks');
  await waitFor(`document.querySelector('[data-test=hooks-path]')`, 'hooks page');
  await h.pickNextFile(hooks);
  await run(`$t('.pref-row', 'Hooks folder').querySelector('button').click()`);
  await waitFor(toast(`Hooks now run from ${hooks}`), 'hooks folder set');
  if (gitc(demo, 'config', 'core.hooksPath') !== hooks) throw new Error('core.hooksPath not set');
  await waitFor(`document.querySelector('[data-test=hooks-list]').textContent === 'pre-commit'`, 'hooks listed');
  await run(`$type('[data-test=hooks-path]', ''); $enter(document.querySelector('[data-test=hooks-path]'))`);
  await waitFor(toast('Hooks run from the default folder'), 'default folder');
});

test('Experimental: Browse for a git executable uses the one picked; the earlier choice can be restored', async () => {
  await openPrefs('Experimental');
  await waitFor(`document.querySelector('[data-test=git-executable]:not(:disabled)')`, 'git executable picker');
  const before = await run(`return document.querySelector('[data-test=git-executable]').value`);
  const git = fs.realpathSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim());
  await h.pickNextFile(git);
  await run(`$select('[data-test=git-executable]', '__browse')`);
  await waitFor(toast(`: ${git}`), 'picked git used');
  await waitFor(
    `document.querySelector('[data-test=git-executable]').value === ${JSON.stringify(git)}`,
    'picked git selected',
  );
  // The bundled git is listed only in builds that have one (or while it is the choice).
  const listed = await run(
    `return $all('[data-test=git-executable] option').some((o) => o.value === ${JSON.stringify(before)})`,
  );
  if (listed) await run(`$select('[data-test=git-executable]', ${JSON.stringify(before)})`);
  else await run(`await window.octa.setGitExecutable(${JSON.stringify(before)})`);
  await waitFor(`(await window.octa.gitExecutables()).data.path === ${JSON.stringify(before)}`, 'restored');
  await run(`$click('.pref-exit')`);
});
