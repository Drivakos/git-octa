// @ts-check
// Preferences ▸ Coding Agents and Activity Log ▸ Agents: the agents' command
// line tools, adding the MCP server to them (installing the git-octa command
// first when it isn't there or is out of date), agent tasks, the
// repositories agents may use, what they did, and asking the user before
// they discard or rewrite.
const { app, dialog } = require('electron');
const path = require('node:path');
const activity = require('../activity');
const tools = require('../external-tools');
const git = require('../git');
const reporting = require('../reporting');
const settings = require('../settings');
const window = require('../window');
const { handle } = require('./channel');

const launcherArgs = () => {
  const cli = require('../cli');
  return /** @type {const} */ ([cli.appCommand(process, app.getAppPath()), cli.mcpCommand(process, app.getAppPath())]);
};

// Coding agents ask here before they discard or rewrite, while Preferences ▸
// Coding Agents ▸ Ask before agents discard or rewrite is on (the MCP server
// checks the setting; agent-approval.js). The answer goes in the Activity Log.
function startApproval() {
  const approval = require('../agent-approval');
  approval
    .serve(app.getPath('userData'), async ({ agent, repo, action }, signal) => {
      const entry = activity.add({ kind: 'request', text: `${agent} asks to go ahead with ${action}`, repo });
      window.show();
      const options = {
        type: /** @type {const} */ ('question'),
        message: `${agent} wants to discard or rewrite something in ${path.basename(repo)}`,
        detail: `What it's about to do: ${action}.\n\nIf you allow it, Git Octa saves a recovery point first, so you can put things back from Recovery Points in the left panel.\n\n${repo}`,
        buttons: ['Allow', "Don't Allow"],
        defaultId: 1,
        cancelId: 1,
        signal,
      };
      const win = window.get();
      const { response } =
        win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
      const allow = response === 0 && !signal.aborted;
      entry.done(allow ? undefined : signal.aborted ? 'The agent stopped waiting' : 'Not allowed');
      return allow;
    })
    .then((s) => app.on('will-quit', s.stop))
    .catch((e) => reporting.report({ kind: 'main', message: `Agent approval: ${e?.message ?? e}`, stack: e?.stack }));
}

function register() {
  // Activity Log ▸ Agents: what coding agents did, from the file the MCP
  // server appends to (agent-log.js). Watched once the log first asks.
  /** @type {(() => void) | null} */
  let stopLogWatch = null;
  /** @type {NodeJS.Timeout | null} */
  let logTimer = null;
  handle('agents:log', () => {
    const agentLog = require('../agent-log');
    stopLogWatch ??= agentLog.watch(app.getPath('userData'), () => {
      logTimer ??= setTimeout(() => {
        logTimer = null;
        window.emit('agents:logChanged');
      }, 300);
    });
    return agentLog.read(app.getPath('userData'));
  });
  app.on('will-quit', () => stopLogWatch?.());
  handle('agents:status', async () => {
    const cli = require('../cli');
    const agents = require('../agents');
    const launcher = cli.target(process.platform, process.env);
    return {
      launcher,
      installed: cli.current(...launcherArgs()),
      agents: await Promise.all(Object.keys(agents.AGENTS).map((id) => agents.status(id, launcher))),
    };
  });
  handle('agents:add', async (id) => {
    const agents = require('../agents');
    if (!Object.hasOwn(agents.AGENTS, id)) throw new Error(`Unknown agent: ${id}`);
    const launcher = await require('../cli').ensure(...launcherArgs());
    return launcher ? agents.add(id, launcher) : null;
  });
  // Agent tasks (agent-tasks.js): an agent started in a terminal in a worktree.
  handle('agents:tasks', () => require('../agent-tasks').list());
  handle('agents:startTask', async (dir, agent, task, branch) => {
    // Only a repository's top folder: the worktree the task was made in.
    if ((await git.toplevel(dir).catch(() => null)) !== dir) throw new Error(`${dir} is not a repository's folder`);
    return require('../agent-tasks').start({
      dir,
      agent,
      task,
      branch: typeof branch === 'string' ? branch : null,
      which: tools.which,
      spawnDetached: tools.spawnDetached,
    });
  });
  handle('agents:forgetTask', (dir) => require('../agent-tasks').forget(dir));
  handle('agents:repos', () => {
    const { agentAccess } = require('../agent-access');
    return Object.entries(settings.get().repos)
      .map(([dir, r]) => ({ path: dir, ...agentAccess(r) }))
      .filter((r) => r.read)
      .map(({ read, ...r }) => r); // eslint-disable-line no-unused-vars
  });
}

module.exports = { register, startApproval };
