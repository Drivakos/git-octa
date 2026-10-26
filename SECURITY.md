# Security policy

## Reporting a vulnerability

Please report security problems privately, not in a public issue: use
**Report a vulnerability** on the repository's
[Security tab](https://github.com/Drivakos/git-octa/security/advisories/new),
or email <help@gitocta.com> with "Security" in the subject. Include what you found, how to reproduce it and which version and OS you
used. You'll get an answer within a week; once a fix is out, the advisory is
published with credit to you unless you'd rather stay anonymous.

Only the latest release gets security fixes.

## What Git Octa protects

- **Your tokens and keys.** GitHub and Bitbucket tokens and AI keys are stored encrypted
  with the operating system's keychain (Electron `safeStorage`). On Linux
  without a keyring (gnome-keyring or KWallet) they are only obfuscated, and
  Preferences says so. They are only sent to the service they belong to,
  over https (a self-hosted server must use it, except on your own computer),
  and never pass through a Git Octa server (there is none).
- **The app's interface.** The window runs sandboxed with context
  isolation and a strict Content Security Policy. Pull request and issue
  descriptions are sanitized before they are shown, and links open in your
  browser. The main process answers only the app's own page in its window,
  and the page gets one web permission, desktop notifications; camera,
  microphone, location and the rest are denied.
- **The app binary.** Release builds turn off Electron's `NODE_OPTIONS`
  and `--inspect` switches and load the app only from its `app.asar`, so
  they can't be used to run other code inside Git Octa.
- **The commands it runs.** Git Octa runs git with argument lists (no
  shell) and refuses repository URLs, paths and names that could be read as
  options.
- **Coding agents.** Agents reach only the repositories you allow in
  Preferences ▸ Coding Agents, can't discard changes, rewrite history or
  push, and add worktrees only inside the repository (not in `.git`) or in a
  new folder next to it named after it.
- **The bundled git.** It is downloaded from a pinned dugite-native release
  and checked against a SHA-256 checksum before it is packaged.

## Known limits

- **Untrusted repositories.** A repository's own `.git/config` can make git
  run programs (for example `core.fsmonitor`, `core.sshCommand` or hooks), as
  with any git client. Cloning is safe, because a clone doesn't copy that
  config. A repository folder you copied or unpacked from somewhere else is
  not: check its `.git/config` and `.git/hooks` before opening it. A
  `git-octa://` link asks before opening a folder Git Octa hasn't opened
  before, says so, and never opens a network share.
- **Node mode.** The app binary still runs as plain Node.js when
  `ELECTRON_RUN_AS_NODE` is set, because git and ssh ask for credentials
  through a helper that runs that way. A program already running as you
  could use it to run code as Git Octa, for example with macOS permissions
  you granted Git Octa.
- **Other programs running as you.** A program running under your user
  account can read what you can, including Git Octa's settings. Git Octa's
  credential helper only answers git's own requests, which carry a key made
  at each launch, but such a program could read that key from a git process
  while it runs and then ask for a connected account's token. Git Octa does
  not defend against malware already running on your computer.
