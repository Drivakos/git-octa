// @ts-check
// `git-octa mcp`: a Model Context Protocol server, so coding agents (Claude
// Code, Codex, …) read repositories through Git Octa's git layer instead of
// running git and parsing its output. The terminal command starts it with the
// app's own binary in node mode (ELECTRON_RUN_AS_NODE, see cli.js), so it
// needs no window and works while the app is closed.
//
// It speaks JSON-RPC over stdin / stdout, one message per line (the MCP stdio
// transport); anything else it prints goes to stderr. Agents only reach
// repositories the user allowed in Preferences > Coding Agents, and their
// linked worktrees: reading needs settings.repos[path].agents, the write
// tools (stage, commit, branch, stash, worktree) agentsWrite too, the remote
// tools (fetch, pull, push) agentsRemote as well, and the tools that discard
// or rewrite agentsRewrite, each saving a recovery point first (recovery.js).
// While settings.agents.askFirst is on (the default), those first ask the
// user in the running app (agent-approval.js), and refuse when it's closed.
// The commands it runs aren't in the app's Activity Log, which lives in the
// app's process. `git-octa --json <tool>` runs one tool the same way (mcp/cli.js).
//
// This file is the protocol and the entry point; the rest is under mcp/:
//   access.js    who may do what, asking first, recovery points
//   tool.js      how a tool is declared, checked and run
//   tools/       the tools: read, write, remote, rewrite
//   cli.js       git-octa --json

// git's children (hooks, editors, credential helpers) must not inherit node mode.
delete process.env.ELECTRON_RUN_AS_NODE;

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const engine = require('./engine');
const settings = require('./settings');
const { userData, worktreeFolder, setAgentName } = require('./mcp/access');
const { runTool, text } = require('./mcp/tool');
const { cli } = require('./mcp/cli');
const TOOLS = require('./mcp/tools');
const { productName, version } = require('../package.json');

// Newest first; an initialize asking for another version gets the first.
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS =
  'Git repositories through Git Octa. Every tool takes `repo`, a path to the repository or any folder in it (default: the folder the agent runs in). Commits can be a sha, a branch, a tag or an expression such as HEAD~2. Git Octa only lets agents read repositories the user allowed in Preferences ▸ Coding Agents, change those the user also allowed changes in, and fetch, pull and push, or discard and rewrite history, only where the user allowed that too. Agents can use Git Octa to keep recovery points: save_recovery_point keeps the working copy, untracked files included, and the current commit before risky work, and before a tool discards or rewrites anything Git Octa saves one on its own. recovery_points lists them; they stay until the user deletes them. Unless the user turned it off, Git Octa also asks the user in its window before a tool discards or rewrites anything, and refuses while Git Octa is closed. Remote tools use the credentials git finds on its own (a credential helper, an SSH agent) and never ask for a password.';

/** @type {{ src: string, mimeType: string, sizes: string[], theme: string }[] | undefined} */
let iconList;
/**
 * The app icon for clients that show one, inline so it needs no network: the
 * dark tile for light backgrounds, the light tile for dark ones. A missing file
 * leaves it out rather than failing initialize.
 */
function icons() {
  if (iconList) return iconList;
  try {
    iconList = [
      ['icon-64.png', 'light'],
      ['icon-light-64.png', 'dark'],
    ].map(([file, theme]) => ({
      src: `data:image/png;base64,${fs.readFileSync(path.join(__dirname, '..', 'assets', file)).toString('base64')}`,
      mimeType: 'image/png',
      sizes: ['64x64'],
      theme,
    }));
  } catch {
    iconList = [];
  }
  return iconList;
}

/** An error the client gets as a JSON-RPC error, not as a failed tool call. */
class RpcError extends Error {
  /** @param {number} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** @param {any} params */
async function call(params) {
  const t = TOOLS.find((x) => x.name === params?.name);
  if (!t) throw new RpcError(-32602, `Unknown tool: ${params?.name}`);
  try {
    return { content: [{ type: 'text', text: text(await runTool(t, params.arguments ?? {})) }] };
  } catch (e) {
    return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true };
  }
}

/**
 * The reply to one message, or null for a notification or a response.
 * @param {any} msg
 */
async function handle(msg) {
  const isObject = msg && typeof msg === 'object' && !Array.isArray(msg);
  const id = isObject ? msg.id : undefined;
  const fail = (/** @type {number} */ code, /** @type {string} */ message) => ({
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message },
  });
  if (!isObject || typeof msg.method !== 'string') {
    // Responses to requests this server never sends are ignored.
    return isObject && ('result' in msg || 'error' in msg) ? null : fail(-32600, 'Invalid request');
  }
  // notifications/initialized, notifications/cancelled: nothing to do.
  if (id === undefined) return null;
  const reply = (/** @type {unknown} */ result) => ({ jsonrpc: '2.0', id, result });
  try {
    switch (msg.method) {
      case 'initialize': {
        const asked = msg.params?.protocolVersion;
        const client = msg.params?.clientInfo;
        const name = [client?.title, client?.name].find((n) => typeof n === 'string' && /^\P{Cc}{1,100}$/u.test(n));
        if (name) setAgentName(name);
        return reply({
          protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'git-octa', title: productName, version, icons: icons() },
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: TOOLS.map(({ run, needs, ...t }) => t) }); // eslint-disable-line no-unused-vars
      case 'tools/call':
        return reply(await call(msg.params));
      default:
        return fail(-32601, `Unknown method: ${msg.method}`);
    }
  } catch (e) {
    return fail(e instanceof RpcError ? e.code : -32603, e instanceof Error ? e.message : String(e));
  }
}

/** Serves one client until its input ends. @param {NodeJS.ReadableStream} input @param {NodeJS.WritableStream} output */
function serve(input, output) {
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  lines.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      output.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`,
      );
      return;
    }
    handle(msg).then((out) => out && output.write(`${JSON.stringify(out)}\n`));
  });
}

async function start() {
  try {
    settings.useDir(userData());
    const s = settings.get();
    engine.applyGeneral(s);
    // The bundled git's link to the system config (linkSystemConfig) goes in a
    // folder of this process: the app's copy in userData follows the app's
    // PATH, which can differ from the agent's.
    const own = fs.mkdtempSync(path.join(os.tmpdir(), 'git-octa-mcp-'));
    process.on('exit', () => fs.rmSync(own, { recursive: true, force: true }));
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(0));
    await engine.applyGit(s, own);
    const json = process.argv.indexOf('--json');
    if (json === -1) return serve(process.stdin, process.stdout);
    const code = await cli(process.argv.slice(json + 1), process.stdout);
    // Exit once the output is written: a pipe on macOS is written asynchronously.
    process.stdout.write('', () => process.exit(code));
  } catch (e) {
    process.stderr.write(`${e instanceof Error ? e.stack : e}\n`);
    process.exit(1);
  }
}

module.exports = { start, handle, cli, userData, worktreeFolder, TOOLS };

if (require.main === module) start();
