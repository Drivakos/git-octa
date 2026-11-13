// @ts-check
// Setting up coding agents to use Git Octa's MCP server (Preferences ▸ Coding
// Agents): finds each agent's command line tool, reads whether Git Octa is
// added to it, and adds it with the agent's own `mcp add`, so its config is
// written the way the agent expects. The server is registered by the full path
// of the git-octa launcher (cli.js), so it starts whatever PATH the agent has.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const NAME = 'git-octa';
const home = os.homedir();
const win = process.platform === 'win32';
const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');

/**
 * `env`: a variable that names the tool's path instead of looking for it ('none':
 * not installed), for tests. `paths`: where installers put it.
 * @type {Record<string, { name: string, bin: string, env: string, paths: string[] }>}
 */
const AGENTS = {
  claude: {
    name: 'Claude Code',
    bin: 'claude',
    env: 'GITOCTA_CLAUDE_BIN',
    paths: win
      ? [path.join(home, '.local', 'bin', 'claude.exe'), path.join(appData, 'npm', 'claude.cmd')]
      : [
          path.join(home, '.local', 'bin', 'claude'),
          path.join(home, '.claude', 'local', 'claude'),
          '/opt/homebrew/bin/claude',
          '/usr/local/bin/claude',
        ],
  },
  codex: {
    name: 'Codex',
    bin: 'codex',
    env: 'GITOCTA_CODEX_BIN',
    paths: win
      ? [path.join(appData, 'npm', 'codex.cmd')]
      : [
          // The ChatGPT and Codex desktop apps carry the command line tool.
          '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex',
          '/Applications/Codex.app/Contents/Resources/codex',
          path.join(home, '.local', 'bin', 'codex'),
          '/opt/homebrew/bin/codex',
          '/usr/local/bin/codex',
        ],
  },
};

/**
 * Runs an agent's tool. Its folder goes first on PATH: a tool installed with
 * npm starts with `#!/usr/bin/env node`, and node sits next to it.
 * @param {string} bin @param {string[]} args @param {number} [timeout]
 * @returns {Promise<{ code: number, out: string }>}
 */
function exec(bin, args, timeout = 30000) {
  const env = { ...process.env, PATH: [path.dirname(bin), process.env.PATH].filter(Boolean).join(path.delimiter) };
  // A .cmd needs the command interpreter (Node won't start one directly).
  const [file, argv] = win && /\.cmd$/i.test(bin) ? ['cmd.exe', ['/d', '/c', bin, ...args]] : [bin, args];
  return new Promise((resolve) => {
    execFile(file, argv, { cwd: home, env, timeout, windowsHide: true }, (e, stdout, stderr) => {
      const code = e ? (typeof e.code === 'number' ? e.code : -1) : 0;
      resolve({ code, out: `${stdout}${code ? stderr : ''}` });
    });
  });
}

// A tool on PATH as the user's terminal sets it: an app opened from the Dock
// or a desktop launcher doesn't get the shell's PATH, so ask an interactive
// login shell, which reads the same startup files a terminal does.
/** @param {string} bin @returns {Promise<string | null>} */
async function fromShell(bin) {
  /* c8 ignore start: Windows */
  if (win) {
    const { code, out } = await exec('where.exe', [bin], 5000);
    return code === 0 ? (out.split(/\r?\n/).find((l) => l.trim()) ?? '').trim() || null : null;
  } /* c8 ignore stop */

  const shell = process.env.SHELL || '/bin/sh';
  const { code, out } = await exec(shell, ['-ilc', `command -v ${bin}`], 5000);
  if (code !== 0) return null;
  return (
    out
      .split('\n')
      .map((l) => l.trim())
      .reverse()
      .find((l) => path.isAbsolute(l)) ?? null
  );
}

const isFile = (/** @type {string} */ p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

/** Where an agent's tool is, or null. @param {string} id @returns {Promise<string | null>} */
async function find(id) {
  const a = AGENTS[id];
  if (!a) throw new Error(`Unknown agent: ${id}`);
  const forced = process.env[a.env];
  if (forced) return forced === 'none' ? null : forced;
  return a.paths.find(isFile) ?? (await fromShell(a.bin));
}

/**
 * The command an agent starts the server with: the launcher and `mcp`.
 * @param {string} launcher @returns {string[]}
 */
const serverCommand = (launcher) => (win ? ['cmd', '/c', launcher, 'mcp'] : [launcher, 'mcp']);

/**
 * What an agent has registered as git-octa: the command and its arguments, or
 * null when it has none.
 * @param {string} id @param {string} bin @returns {Promise<string[] | null>}
 */
async function registered(id, bin) {
  if (id === 'codex') {
    const { code, out } = await exec(bin, ['mcp', 'get', NAME, '--json']);
    if (code !== 0) return null;
    try {
      const t = JSON.parse(out).transport;
      return t?.command ? [t.command, ...(t.args ?? [])] : [];
    } catch {
      return [];
    }
  }
  // Claude Code prints "Command: …" and "Args: …" lines (it has no JSON output).
  const { code, out } = await exec(bin, ['mcp', 'get', NAME]);
  if (code !== 0) return null;
  const line = (/** @type {string} */ key) => new RegExp(`^\\s*${key}:[ \\t]*(.*)$`, 'm').exec(out)?.[1].trim() ?? '';
  const command = line('Command');
  return command ? [command, ...line('Args').split(/\s+/).filter(Boolean)] : [];
}

/**
 * @typedef {{ id: string, name: string, found: boolean, added: boolean, current: boolean }} AgentStatus
 * `added`: the agent has a git-octa server; `current`: it is this app's launcher.
 */

/** @param {string} id @param {string} launcher @returns {Promise<AgentStatus>} */
async function status(id, launcher) {
  const bin = await find(id);
  const base = { id, name: AGENTS[id].name, found: !!bin, added: false, current: false };
  if (!bin) return base;
  const command = await registered(id, bin);
  return {
    ...base,
    added: command !== null,
    current: !!command && command.join('\u0000') === serverCommand(launcher).join('\u0000'),
  };
}

/**
 * Adds (or points again) git-octa to an agent, for every folder: Claude Code's
 * user scope, Codex's global config.
 * @param {string} id @param {string} launcher @returns {Promise<AgentStatus>}
 */
async function add(id, launcher) {
  const bin = await find(id);
  if (!bin) throw new Error(`${AGENTS[id].name} isn't installed, or Git Octa couldn't find it`);
  const command = serverCommand(launcher);
  let result;
  if (id === 'claude') {
    // Claude Code refuses to add a name it already has.
    await exec(bin, ['mcp', 'remove', NAME, '--scope', 'user']);
    result = await exec(bin, ['mcp', 'add', '--scope', 'user', NAME, '--', ...command]);
  } else {
    result = await exec(bin, ['mcp', 'add', NAME, '--', ...command]);
  }
  if (result.code !== 0)
    throw new Error(`${AGENTS[id].name} couldn't add Git Octa: ${result.out.trim() || `exit code ${result.code}`}`);
  return status(id, launcher);
}

module.exports = { AGENTS, find, status, add, serverCommand };
