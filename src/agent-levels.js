// What coding agents may do in a repository, as Preferences ▸ Coding Agents
// shows it: each setting, the settings it builds on, and its label. The MCP
// server enforces the same rule (electron/agent-access.js); a renderer test
// keeps the two in step.

const READ_HELP = 'Also covers its linked worktrees. Works while Git Octa is closed.';
const WRITE_HELP = 'Stage whole files or single lines, commit, create and switch branches, stash and add worktrees.';
const REMOTE_HELP =
  "Fetch, pull and push. Agents use the logins git finds on its own, such as a credential helper or an SSH agent, not the accounts you connected in Git Octa, and they're never asked for a password.";
const REWRITE_HELP =
  'Discard changes, reset, amend, rebase, abort a merge or rebase, and delete branches, tags and stashes. With remotes allowed too, force push, but only over commits that were on the branch before. Git Octa saves a recovery point first, kept under Recovery Points in the left panel until you delete it.';

// `needs`: the levels a level builds on. Remotes and rewriting both build on
// changing, not on each other.
export const AGENT_LEVELS = [
  { key: 'agents', needs: [], label: 'Let coding agents read this repository', help: READ_HELP, test: 'agents-allow' },
  {
    key: 'agentsWrite',
    needs: ['agents'],
    label: 'Let coding agents change this repository',
    help: WRITE_HELP,
    test: 'agents-write',
  },
  {
    key: 'agentsRemote',
    needs: ['agents', 'agentsWrite'],
    label: 'Let coding agents use remotes',
    help: REMOTE_HELP,
    test: 'agents-remote',
  },
  {
    key: 'agentsRewrite',
    needs: ['agents', 'agentsWrite'],
    label: 'Let coding agents discard and rewrite',
    help: REWRITE_HELP,
    test: 'agents-rewrite',
  },
];
