# Security policy

## Reporting a vulnerability

Please report security problems privately, not in a public issue: use
**Report a vulnerability** on the repository's
[Security tab](https://github.com/Drivakos/git-octa/security/advisories/new).
Include what you found, how to reproduce it and which version and OS you
used. You'll get an answer within a week; once a fix is out, the advisory is
published with credit to you unless you'd rather stay anonymous.

Only the latest release gets security fixes.

## What Git Octa protects

- **Your tokens and keys.** GitHub and Bitbucket tokens and AI keys are stored encrypted
  with the operating system's keychain (Electron `safeStorage`). On Linux
  without a keyring (gnome-keyring or KWallet) they are only obfuscated, and
  Preferences says so. They are only sent to the service they belong to and
  never pass through a Git Octa server (there is none).
- **The app's interface.** The window runs sandboxed with context
  isolation and a strict Content Security Policy. Pull request and issue
  descriptions are sanitized before they are shown, and links open in your
  browser.
- **The commands it runs.** Git Octa runs git with argument lists (no
  shell) and refuses repository URLs, paths and names that could be read as
  options.
- **The bundled git.** It is downloaded from a pinned dugite-native release
  and checked against a SHA-256 checksum before it is packaged.

## Known limits

- **Untrusted repositories.** A repository's own `.git/config` can make git
  run programs (for example `core.fsmonitor`, `core.sshCommand` or hooks), as
  with any git client. Cloning is safe, because a clone doesn't copy that
  config. A repository folder you copied or unpacked from somewhere else is
  not: check its `.git/config` and `.git/hooks` before opening it.
- **Other programs running as you.** A program running under your user
  account can read what you can, including Git Octa's settings, and can ask
  Git Octa's credential helper for the connected GitHub or Bitbucket token. Git Octa does
  not defend against malware already running on your computer.
