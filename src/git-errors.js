// Common git failures in plain words, each with the one thing that fixes it.
// Returns { text, action?: { id, label, arg } } or null when git's own
// message is the best there is. The raw message stays under Show details.
const RULES = [
  {
    test: /index\.lock': File exists/,
    text: () =>
      'Another git program is working in this repository, or one stopped part-way and left its lock file behind. If no other git program is running, remove the lock and try again.',
    action: () => ({ id: 'removeLock', label: 'Remove lock' }),
  },
  {
    test: /detected dubious ownership in repository at '([^']+)'/,
    text: () =>
      "Git doesn't trust this folder because it belongs to another user on this computer. Trust it only if you know where it came from.",
    action: (m) => ({ id: 'trustFolder', label: 'Trust this folder', arg: m[1] }),
  },
  {
    test: /Permission denied \(publickey[^)]*\)/,
    text: () =>
      "The server didn't accept your SSH key. Add your public key to your account on the Git host, or pick another key.",
    action: () => ({ id: 'prefs', label: 'SSH settings', arg: 'ssh' }),
  },
  {
    test: /Authentication failed for|could not read Username|could not read Password|The requested URL returned error: 403|Invalid username or (password|token)/i,
    text: () =>
      "The Git host didn't accept your login. Connect your account again, or check its access to this repository.",
    action: () => ({ id: 'prefs', label: 'Integrations', arg: 'integrations' }),
  },
  {
    test: /Need to specify how to reconcile divergent branches|Not possible to fast-forward, aborting/,
    text: () =>
      'Your branch and its upstream both have new commits, so a fast-forward is not possible. Pull with a merge to combine them.',
    action: () => ({ id: 'pullMerge', label: 'Pull with merge' }),
  },
  {
    test: /Could not resolve host(?:name)?:? '?([^'\s:]+)/,
    text: (m) => `Can't reach ${m[1]}. Check your internet connection, VPN or proxy, and the remote's URL.`,
  },
  {
    test: /untracked working tree files would be (?:overwritten|removed) by/,
    text: () =>
      "Files that aren't in git yet would be overwritten. Stash your changes (untracked files included), then try again.",
    action: () => ({ id: 'stash', label: 'Stash changes' }),
  },
  {
    // git apply, and git am (Apply Patch, which aborts it).
    test: /patch does not apply|^Patch failed at /m,
    text: () =>
      "The patch doesn't match the files as they are now, so nothing was changed. It was probably made from a different version of them.",
  },
];

export function explainGitError(message) {
  for (const r of RULES) {
    const m = r.test.exec(String(message ?? ''));
    if (m) return { text: r.text(m), action: r.action?.(m) };
  }
  return null;
}
