// @ts-check
// Agent tasks: a coding agent's command line tool (Claude Code, Codex) started
// in a terminal in a worktree made for the task, with the task as its first
// prompt. Git Octa remembers which worktree runs which agent (settings
// agentTasks, by the worktree's folder) to show it in the left panel and on
// the worktree's uncommitted changes row; nothing is tracked once the
// terminal is open.
//
// The terminal runs a small script Git Octa writes to a temporary folder: it
// reads the task from a file next to it (so no quoting can change it),
// removes that folder, goes to the worktree, runs the agent with the task,
// then leaves a shell open there.
//   macOS    a .command file, opened with `open`: Terminal, or the app the
//            user picked for .command files
//   Linux    a .sh file, run by the first terminal found that takes a command
//   Windows  a .ps1 file, in Windows Terminal or else a PowerShell window
// GITOCTA_AGENT_TERMINAL names a program that gets the script's path instead
// of a terminal (the UI tests run it without a window).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const settings = require('./settings');
const agents = require('./agents');

const shQuote = (/** @type {string} */ s) => `'${s.replace(/'/g, `'\\''`)}'`;
const psQuote = (/** @type {string} */ s) => `'${s.replace(/'/g, "''")}'`;

/**
 * The script that runs `bin` in `dir` with the prompt in `promptFile`, after
 * removing `folder`, where both files are (a running script can be removed).
 * @param {NodeJS.Platform} platform @param {{ dir: string, bin: string, promptFile: string, folder: string }} o
 * @returns {{ ext: string, text: string }}
 */
function script(platform, { dir, bin, promptFile, folder }) {
  if (platform === 'win32')
    return {
      ext: '.ps1',
      text: [
        `$task = Get-Content -Raw -LiteralPath ${psQuote(promptFile)}`,
        `Remove-Item -LiteralPath ${psQuote(folder)} -Recurse -Force -ErrorAction SilentlyContinue`,
        `Set-Location -LiteralPath ${psQuote(dir)}`,
        `& ${psQuote(bin)} $task`,
        '',
      ].join('\r\n'),
    };
  return {
    ext: platform === 'darwin' ? '.command' : '.sh',
    text: [
      '#!/bin/sh',
      `task="$(cat ${shQuote(promptFile)})"`,
      `rm -rf ${shQuote(folder)}`,
      `cd ${shQuote(dir)} || exit 1`,
      `${shQuote(bin)} "$task"`,
      // A shell in the worktree once the agent quits, when there is someone to use it.
      'if [ -t 0 ]; then exec "${SHELL:-/bin/sh}" -l; fi',
      '',
    ].join('\n'),
  };
}

// Linux terminals that run a command: id and its argv for the script.
/** @type {[string, (dir: string, file: string) => string[]][]} */
const LINUX = [
  ['konsole', (d, f) => ['konsole', '--workdir', d, '-e', 'sh', f]],
  ['gnome-terminal', (d, f) => ['gnome-terminal', `--working-directory=${d}`, '--', 'sh', f]],
  ['xfce4-terminal', (d, f) => ['xfce4-terminal', `--working-directory=${d}`, '-x', 'sh', f]],
  ['alacritty', (d, f) => ['alacritty', '--working-directory', d, '-e', 'sh', f]],
  ['kitty', (d, f) => ['kitty', '--directory', d, 'sh', f]],
  ['wezterm', (d, f) => ['wezterm', 'start', '--cwd', d, '--', 'sh', f]],
  ['foot', (d, f) => ['foot', `--working-directory=${d}`, 'sh', f]],
  ['xterm', (_d, f) => ['xterm', '-e', 'sh', f]],
];

/**
 * The command that opens a terminal running `file` in `dir`, or null when
 * there is none. `which` finds a program on PATH (or null).
 * @param {NodeJS.Platform} platform @param {string} dir @param {string} file
 * @param {(bin: string) => Promise<string | null>} which @param {NodeJS.ProcessEnv} env
 * @returns {Promise<string[] | null>}
 */
async function terminalCommand(platform, dir, file, which, env = process.env) {
  if (env.GITOCTA_AGENT_TERMINAL) return [env.GITOCTA_AGENT_TERMINAL, file];
  if (platform === 'darwin') return ['open', file];
  if (platform === 'win32') {
    const ps = ['powershell.exe', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', file];
    if (await which('wt')) return ['wt', '-d', dir, ...ps];
    // Started detached, a console program gets a window of its own.
    return ps;
  }
  if (env.TERMINAL && (await which(env.TERMINAL))) return [env.TERMINAL, '-e', 'sh', file];
  for (const [id, argv] of LINUX) if (await which(id)) return argv(dir, file);
  return null;
}

/**
 * @typedef {{ agent: string, name: string, task: string, branch: string | null, started: number }} AgentTask
 */

/** Tasks by worktree folder, leaving out folders that are gone. @returns {Record<string, AgentTask>} */
function list() {
  const all = settings.get().agentTasks ?? {};
  return Object.fromEntries(Object.entries(all).filter(([dir]) => fs.existsSync(dir)));
}

/** Forgets the task in `dir` (its worktree was removed). @param {string} dir */
function forget(dir) {
  const all = settings.get().agentTasks ?? {};
  if (!(dir in all)) return;
  delete all[dir];
  settings.replace('agentTasks', all);
}

/**
 * Starts `agent` in a terminal in the worktree `dir` with `task` as its
 * prompt, and remembers it.
 * @param {{ dir: string, agent: string, task: string, branch?: string | null,
 *   which: (bin: string) => Promise<string | null>,
 *   spawnDetached: (file: string, args: string[], cwd: string) => void }} o
 * @returns {Promise<AgentTask>}
 */
async function start({ dir, agent, task, branch = null, which, spawnDetached }) {
  if (!Object.hasOwn(agents.AGENTS, agent)) throw new Error(`Unknown agent: ${agent}`);
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory())
    throw new Error(`No folder at ${dir}`);
  const text = String(task ?? '').trim();
  if (!text) throw new Error('Describe the task first');
  const bin = await agents.find(agent);
  const { name } = agents.AGENTS[agent];
  if (!bin) throw new Error(`${name} isn't installed, or Git Octa couldn't find it`);
  const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'git-octa-task-'));
  try {
    const promptFile = path.join(folder, 'task.txt');
    await fs.promises.writeFile(promptFile, text);
    const s = script(process.platform, { dir, bin, promptFile, folder });
    const file = path.join(folder, `start-${agent}${s.ext}`);
    await fs.promises.writeFile(file, s.text, { mode: 0o755 });
    const command = await terminalCommand(process.platform, dir, file, which);
    if (!command) throw new Error('No terminal found to run the agent in. Set the TERMINAL environment variable.');
    const [program, ...args] = command;
    spawnDetached(program, args, dir);
  } catch (e) {
    // The script removes the folder once it runs; nothing will run it now.
    await fs.promises.rm(folder, { recursive: true, force: true });
    throw e;
  }
  /** @type {AgentTask} */
  const entry = { agent, name, task: text.slice(0, 500), branch, started: Date.now() };
  settings.update({ agentTasks: { [dir]: entry } });
  return entry;
}

module.exports = { script, terminalCommand, list, forget, start };
