import * as api from '../../api.js';
import { Shape } from '../Loading.jsx';
import { Row, SkBox, SkButton, SkField, useRepoSettings } from './shared.jsx';

// Preferences: the Coding Agents page.

// The Coding Agents page: what agents may do in this repository through the
// MCP server (`git-octa mcp`, electron/mcp.js).
const MCP_SETUP = 'claude mcp add git-octa -- git-octa mcp';

const READ_HELP = 'Also covers its linked worktrees. Works while Git Octa is closed.';
const WRITE_HELP = 'Stage whole files or single lines, commit, create and switch branches, stash and add worktrees.';
const REMOTE_HELP =
  "Fetch, pull and push. Agents use the logins git finds on its own, such as a credential helper or an SSH agent, not the accounts you connected in Git Octa, and they're never asked for a password.";
const REWRITE_HELP =
  'Discard changes, reset, amend, rebase, abort a merge or rebase, and delete branches, tags and stashes. With remotes allowed too, force push, but only over commits that were on the branch before. Git Octa saves a recovery point first, kept for 30 days.';
const SETUP_HELP =
  "Agents start Git Octa's MCP server with the git-octa command: install it with Install Command Line Tool… in the Git Octa menu (File on Windows and Linux), again if you installed it before this version. Then add the server to the agent; for Claude Code, run this in a terminal.";

// `needs`: the levels a level builds on. Remotes and rewriting both build on
// changing, not on each other.
const LEVELS = [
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

const Intro = () => (
  <p className="pref-intro">
    Coding agents such as Claude Code or Codex can work with repositories through Git Octa: read the status, history,
    diffs, blame and conflicts, and, if you let them, stage, commit and branch, push and pull, or discard and rewrite
    history. They only reach the repositories you allow here.
  </p>
);

const AgentsSkeleton = () => (
  <Shape label="Loading the agent settings">
    <Intro />
    {LEVELS.map((l) => (
      <Row key={l.key} label={l.label} help={l.help}>
        <SkBox />
      </Row>
    ))}
    <Row label="Set up an agent" help={SETUP_HELP}>
      <div className="input-row">
        <SkField grow />
        <SkButton w={50} h={34} />
      </div>
    </Row>
  </Shape>
);

export function Agents({ repo, toast }) {
  const [s, save] = useRepoSettings(repo, toast);
  if (!s) return <AgentsSkeleton />;
  const copy = () =>
    api
      .copy(MCP_SETUP)
      .then(() => toast('Command copied to clipboard', 'success'))
      .catch((e) => toast(e.message, 'error'));
  const allowed = (l) => l.needs.every((k) => s[k]);
  // Turning a level off turns off the levels built on it.
  const set = (key, on) =>
    save(
      on
        ? { [key]: true }
        : Object.fromEntries(LEVELS.filter((l) => l.key === key || l.needs.includes(key)).map((l) => [l.key, false])),
    );
  return (
    <>
      <Intro />
      {LEVELS.map((l) => (
        <Row key={l.key} label={l.label} help={l.help}>
          <input
            type="checkbox"
            checked={!!(allowed(l) && s[l.key])}
            disabled={!allowed(l)}
            onChange={(e) => set(l.key, e.target.checked)}
            data-test={l.test}
          />
        </Row>
      ))}
      <Row label="Set up an agent" help={SETUP_HELP}>
        <div className="input-row">
          <input readOnly value={MCP_SETUP} spellCheck={false} data-test="agents-setup" />
          <button className="btn-outline" onClick={copy}>
            Copy
          </button>
        </div>
      </Row>
    </>
  );
}
