// @ts-check
// What every MCP tool is made of: how it is declared (tool, writeTool,
// remoteTool, rewriteTool: what it needs and how clients should treat it),
// the argument schemas the tools share, their helpers, and runTool, which
// checks a call, runs it and adds it to Activity Log ▸ Agents (agent-log.js).
const path = require('node:path');
const git = require('../git');
const activity = require('../activity');
const agentLog = require('../agent-log');
const { access, agentName, userData } = require('./access');

// Characters in one tool result. Longer ones are cut, saying so.
const MAX_TEXT = 100_000;

/** @param {string} repo @param {unknown} revision */
const commitOf = (repo, revision) => git.ops.resolveCommit(repo, typeof revision === 'string' ? revision : 'HEAD');

/** HEAD with its author, message and files. @param {string} repo */
async function headCommit(repo) {
  const sha = await commitOf(repo, 'HEAD');
  const [info, files] = await Promise.all([git.ops.commitInfo(repo, sha), git.ops.commitFiles(repo, sha)]);
  return { ...info, files };
}

const day = (/** @type {number} */ time) => new Date(time * 1000).toISOString().slice(0, 10);

/**
 * Full ref names for `log`: the branches given (local, or remote such as
 * origin/main), else the current branch. An empty list (detached HEAD) is
 * the whole graph.
 * @param {string} repo @param {unknown} names
 */
async function branchRefs(repo, names) {
  const refs = await git.ops.refs(repo);
  if (!Array.isArray(names) || !names.length) {
    const current = refs.local.find((b) => b.current);
    return current ? [`refs/heads/${current.name}`] : [];
  }
  return names.map((n) => {
    if (refs.local.some((b) => b.name === n)) return `refs/heads/${n}`;
    if (refs.remote.some((b) => b.name === n)) return `refs/remotes/${n}`;
    throw new Error(`No branch named ${n}`);
  });
}

/**
 * One diff per file, one after another, until they reach MAX_TEXT.
 * @param {{ path: string, orig?: string }[]} list
 * @param {(f: { path: string, orig?: string }) => Promise<string>} diff
 */
async function diffs(list, diff) {
  let out = '';
  for (let i = 0; i < list.length; i++) {
    if (out.length >= MAX_TEXT) {
      out += `\n… ${list.length - i} more files not shown; ask for one with \`file\`.\n`;
      break;
    }
    out += await diff(list[i]);
  }
  return out || 'No changes.';
}

const REPO = {
  type: 'string',
  description: 'The repository, or any folder in it. Default: the folder the agent runs in.',
};
const COMMIT = { type: 'string', description: 'A sha, branch, tag or expression such as HEAD~2.' };
const FILE = { type: 'string', description: 'A path relative to the repository root.' };
const FILES = { type: 'array', items: { type: 'string' }, description: 'Paths relative to the repository root.' };
const ALL = (/** @type {string} */ what) => ({ type: 'boolean', description: `Every ${what} file, instead of files.` });
const LINES = (/** @type {string} */ what) => ({ type: 'array', items: { type: 'integer' }, description: what });

/** The files a stage, unstage or stash call names. @param {Record<string, any>} a */
function filesOf(a) {
  if (!Array.isArray(a.files) || !a.files.length) throw new Error('Name the files, or pass all: true');
  return a.files;
}

const LIMIT = (/** @type {number} */ fallback, /** @type {number} */ max) => ({
  type: 'integer',
  minimum: 1,
  maximum: max,
  description: `How many to return. Default ${fallback}.`,
});

/**
 * @typedef {{ name: string, title: string, description: string,
 *   inputSchema: { type: 'object', properties: Record<string, any>, required: string[], additionalProperties: false },
 *   annotations: { readOnlyHint: boolean, destructiveHint?: boolean, openWorldHint: boolean },
 *   needs: import('../agent-access').Level[],
 *   run: (repo: string, args: Record<string, any>, prefs: Record<string, any>) => Promise<unknown> }} Tool
 */

/**
 * @param {string} name @param {string} title @param {string} description
 * @param {Record<string, any>} properties @param {string[]} required @param {Tool['run']} run
 * @returns {Tool}
 */
const tool = (name, title, description, properties, required, run) => ({
  name,
  title,
  description,
  inputSchema: { type: 'object', properties: { repo: REPO, ...properties }, required, additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
  needs: [],
  run,
});

/** A tool that changes the repository, without losing anything. @type {typeof tool} */
const writeTool = (...args) => ({
  ...tool(...args),
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  needs: ['write'],
});

/** A tool that talks to a remote, without overwriting anything there. @type {typeof tool} */
const remoteTool = (...args) => ({
  ...tool(...args),
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  needs: ['write', 'remote'],
});

/** A tool that discards or rewrites, after a recovery point (guarded). @type {typeof tool} */
const rewriteTool = (...args) => ({
  ...tool(...args),
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  needs: ['write', 'rewrite'],
});

const SAVES = 'A recovery point is saved first.';

const TYPES = { string: 'string', boolean: 'boolean', integer: 'number', array: 'object' };

/** Whether `v` is of schema type `type` (string, boolean, integer). @param {unknown} v @param {string} type */
const isType = (v, type) => typeof v === TYPES[type] && (type !== 'integer' || Number.isInteger(v));

/** Checks arguments against the tool's schema: required, known, of the right type and in range. @param {Tool} t @param {any} args */
function check(t, args) {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) throw new Error('Arguments must be an object');
  const { properties, required } = t.inputSchema;
  for (const k of required) if (args[k] === undefined) throw new Error(`Missing argument: ${k}`);
  for (const [k, v] of Object.entries(args)) {
    const type = properties[k]?.type;
    if (!type) throw new Error(`Unknown argument: ${k}`);
    const items = properties[k].items?.type;
    const ok = type === 'array' ? Array.isArray(v) && v.every((x) => isType(x, items)) : isType(v, type);
    const kind = type === 'array' ? `a list of ${items}s` : type === 'integer' ? 'an integer' : `a ${type}`;
    if (!ok) throw new Error(`${k} must be ${kind}`);
    const { minimum, maximum, enum: one } = properties[k];
    if (one && !one.includes(v)) throw new Error(`${k} must be one of ${one.join(', ')}`);
    if (minimum !== undefined && v < minimum) throw new Error(`${k} must be at least ${minimum}`);
    if (maximum !== undefined && v > maximum) throw new Error(`${k} must be at most ${maximum}`);
  }
}

/** @param {unknown} value */
function text(value) {
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}\n… cut at ${MAX_TEXT} of ${s.length} characters` : s;
}

/**
 * Checks the arguments and the user's permission, then runs the tool, and
 * logs the call with the commands it ran, also when it fails or is refused.
 * @param {Tool} t @param {any} args
 */
async function runTool(t, args) {
  const time = Date.now();
  /** @type {any[]} */
  const commands = [];
  let repo = path.resolve(typeof args?.repo === 'string' && args.repo ? args.repo : process.cwd());
  let error = null;
  try {
    check(t, args);
    const allowed = await access(args.repo, t.needs);
    repo = allowed.repo;
    return await activity.capture(commands, () => t.run(allowed.repo, args, allowed.prefs));
  } catch (e) {
    error = activity.brief(e instanceof Error ? e.message : e);
    throw e;
  } finally {
    agentLog.record(userData(), {
      time,
      agent: agentName(),
      tool: t.name,
      title: t.title,
      repo,
      read: t.annotations.readOnlyHint,
      ms: Date.now() - time,
      error,
      commands: commands.map((c) => ({ text: c.text, read: c.read, ms: c.ms, error: c.error })),
    });
  }
}

module.exports = {
  MAX_TEXT,
  commitOf,
  headCommit,
  day,
  branchRefs,
  diffs,
  COMMIT,
  FILE,
  FILES,
  ALL,
  LINES,
  LIMIT,
  filesOf,
  tool,
  writeTool,
  remoteTool,
  rewriteTool,
  SAVES,
  text,
  runTool,
};
