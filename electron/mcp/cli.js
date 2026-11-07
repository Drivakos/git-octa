// @ts-check
// `git-octa --json <tool> [--argument value]…`: one tool from a terminal or a
// script, for agents without MCP support. Same tools, permissions and recovery
// points as the server; prints the result as JSON, or {"error": …} with exit
// code 1 (2 for a wrong command line). `git-octa --json` lists the tools.
const TOOLS = require('./tools');
const { runTool } = require('./tool');
const { setAgentName } = require('./access');

/** The tool a command-line name means: show-commit or show_commit. @param {string} name */
const toolNamed = (name) => TOOLS.find((t) => t.name === name.replace(/-/g, '_'));

/** What `git-octa --json` lists: each tool, what it does and its arguments. */
function toolList() {
  return TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    arguments: Object.fromEntries(
      Object.entries(t.inputSchema.properties).map(([k, p]) => [
        k,
        {
          type: p.type === 'array' ? `${p.items.type}[]` : p.type,
          ...(t.inputSchema.required.includes(k) ? { required: true } : {}),
          description: p.description,
        },
      ]),
    ),
  }));
}

/**
 * The tool's arguments from words like `--limit 50`, `--limit=50`, `--staged`
 * (true), `--staged=false` and, for lists, `--files a --files b`. Names may use
 * dashes for underscores.
 * @param {import('./tool').Tool} t @param {string[]} words @returns {Record<string, unknown>}
 */
function parseArgs(t, words) {
  const { properties } = t.inputSchema;
  /** @type {Record<string, any>} */
  const args = {};
  for (let i = 0; i < words.length; i++) {
    const m = /^--([^=]+)(?:=(.*))?$/s.exec(words[i]);
    if (!m) throw new Error(`Unexpected argument: ${words[i]}. Arguments are --name value.`);
    const key = m[1].replace(/-/g, '_');
    const p = properties[key];
    if (!p) throw new Error(`Unknown argument for ${t.name}: --${m[1]}`);
    let value = m[2];
    if (value === undefined) {
      if (p.type === 'boolean' && !/^(true|false)$/.test(words[i + 1] ?? '')) value = 'true';
      else if (i + 1 < words.length) value = words[++i];
      else throw new Error(`--${m[1]} needs a value`);
    }
    const type = p.type === 'array' ? p.items.type : p.type;
    let v = /** @type {unknown} */ (value);
    if (type === 'integer') {
      if (!/^-?\d+$/.test(value)) throw new Error(`--${m[1]} must be an integer`);
      v = Number(value);
    } else if (type === 'boolean') {
      if (!/^(true|false)$/.test(value)) throw new Error(`--${m[1]} must be true or false`);
      v = value === 'true';
    }
    if (p.type === 'array') (args[key] ??= []).push(v);
    else args[key] = v;
  }
  return args;
}

/**
 * Runs `git-octa --json …` (`words`: what follows --json) and prints to `out`.
 * Returns the exit code.
 * @param {string[]} words @param {{ write: (s: string) => unknown, isTTY?: boolean }} out
 */
async function cli(words, out) {
  const print = (/** @type {unknown} */ value) => out.write(`${JSON.stringify(value, null, out.isTTY ? 2 : 0)}\n`);
  const [name, ...rest] = words;
  if (!name || name === 'tools' || name === 'help' || name === '--help') {
    print(toolList());
    return 0;
  }
  const t = toolNamed(name);
  let args;
  try {
    if (!t) throw new Error(`Unknown tool: ${name}. git-octa --json lists them.`);
    args = parseArgs(t, rest);
  } catch (e) {
    print({ error: e instanceof Error ? e.message : String(e) });
    return 2;
  }
  setAgentName('A git-octa --json command');
  try {
    print(await runTool(t, args));
    return 0;
  } catch (e) {
    print({ error: e instanceof Error ? e.message : String(e) });
    return 1;
  }
}

module.exports = { cli };
