// @ts-check
// Activity Log ▸ Agents: what coding agents did through the MCP server and
// `git-octa --json`. Those run apart from the app, so each tool call is
// appended as one line of JSON to agent-activity.jsonl in the app's userData
// folder, and the app reads it from there, also when it was closed at the
// time. A call keeps the git commands it ran, masked as in the Activity Log
// (activity.js); its arguments and results are never kept. Past MAX_BYTES the
// file moves to agent-activity.1.jsonl, replacing the one before.
const fs = require('node:fs');
const path = require('node:path');

const NAME = 'agent-activity.jsonl';
const OLD = 'agent-activity.1.jsonl';
const MAX_BYTES = 1024 * 1024;
// Calls the app reads at most, newest kept.
const MAX_ENTRIES = 2000;

/**
 * @typedef {{ text: string, read: boolean, ms: number | null, error: string | null }} AgentCommand
 * @typedef {{ time: number, agent: string, tool: string, title: string, repo: string, read: boolean,
 *   ms: number, error: string | null, commands: AgentCommand[] }} AgentEntry
 */

/**
 * Adds a call to the log. Never throws: the log never stands in the way of the tool.
 * @param {string} userData @param {AgentEntry} entry @param {number} [maxBytes]
 */
function record(userData, entry, maxBytes = MAX_BYTES) {
  const file = path.join(userData, NAME);
  try {
    fs.mkdirSync(userData, { recursive: true });
    if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) > maxBytes)
      fs.renameSync(file, path.join(userData, OLD));
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  } catch {
    // a full disk or a read-only folder: the call still happened
  }
}

/** @param {any} e @returns {e is AgentEntry} */
const valid = (e) =>
  !!e &&
  typeof e.time === 'number' &&
  typeof e.agent === 'string' &&
  typeof e.tool === 'string' &&
  typeof e.repo === 'string' &&
  Array.isArray(e.commands);

/**
 * The newest `limit` calls, oldest first, each with an id. Lines that aren't
 * a call (cut off by a crash) are skipped.
 * @param {string} userData @param {number} [limit]
 * @returns {(AgentEntry & { id: number })[]}
 */
function read(userData, limit = MAX_ENTRIES) {
  /** @type {AgentEntry[]} */
  const out = [];
  for (const name of [OLD, NAME]) {
    let text;
    try {
      text = fs.readFileSync(path.join(userData, name), 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line) continue;
      try {
        const e = JSON.parse(line);
        if (valid(e)) out.push(e);
      } catch {
        // a line cut short
      }
    }
  }
  return out.slice(-limit).map((e, id) => ({ ...e, id }));
}

/**
 * Calls `onChange` when an agent adds to the log, until the returned stop().
 * @param {string} userData @param {() => void} onChange
 */
function watch(userData, onChange) {
  try {
    const watcher = fs.watch(userData, (_event, name) => {
      if (!name || name === NAME) onChange();
    });
    watcher.on('error', () => watcher.close());
    return () => watcher.close();
  } catch {
    return () => {};
  }
}

module.exports = { record, read, watch, NAME, OLD };
