// @ts-check
// What coding agents may do in a repository, from its settings
// (settings.repos[path]): the one rule the MCP server enforces and
// Preferences ▸ Coding Agents shows. Reading needs `agents`; changing it
// `agentsWrite` too; using remotes, and discarding and rewriting, each need
// changing as well as their own setting.

// What each level adds to reading: its setting, what it lets agents do, and
// its label in Preferences ▸ Coding Agents.
const LEVELS = {
  write: { key: 'agentsWrite', what: 'change', label: 'Let coding agents change this repository' },
  remote: { key: 'agentsRemote', what: 'fetch, pull or push in', label: 'Let coding agents use remotes' },
  rewrite: {
    key: 'agentsRewrite',
    what: 'discard changes or rewrite history in',
    label: 'Let coding agents discard and rewrite',
  },
};

/** @typedef {keyof typeof LEVELS} Level */

/**
 * What agents may do with a repository whose settings are `prefs`.
 * @param {Record<string, any> | null | undefined} prefs
 * @returns {{ read: boolean } & Record<Level, boolean>}
 */
function agentAccess(prefs) {
  const read = !!prefs?.agents;
  const write = read && !!prefs?.agentsWrite;
  return { read, write, remote: write && !!prefs?.agentsRemote, rewrite: write && !!prefs?.agentsRewrite };
}

module.exports = { LEVELS, agentAccess };
