// @ts-check
// The settings that change how git runs, applied to the git layer. main.js
// applies them at start-up and when they change; the MCP server (mcp.js) at
// start-up, from the same settings file.
const git = require('./git');

/** Preferences > General options, and SSH. @param {any} s the settings */
function applyGeneral(s) {
  const { general: g, tools: t } = s;
  git.setOptions({
    prune: g.autoPrune !== false,
    submodules: !!g.updateSubmodules,
    deleteOrig: g.deleteOrig !== false,
    mergeTool: t.mergeTool || '',
    diffTool: t.diffTool ?? 'merge',
  });
  git.setSsh(s.ssh);
}

/**
 * Which git runs (Preferences > Experimental), and the bundled git's link to
 * the system git config.
 * @param {any} s the settings @param {string} userData
 */
async function applyGit(s, userData) {
  await git.linkSystemConfig(userData).catch(() => {});
  // A git chosen in Preferences that has since gone away falls back to PATH.
  const chosen = s.git.executable;
  if (chosen === git.BUNDLED || (chosen && (await git.gitVersion(chosen)))) git.setGitPath(chosen);
}

module.exports = { applyGeneral, applyGit };
