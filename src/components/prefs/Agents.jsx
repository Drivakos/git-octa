import * as api from '../../api.js';
import { Shape } from '../Loading.jsx';
import { Row, SkBox, SkButton, SkField, box, useRepoSettings } from './shared.jsx';

// Preferences: the Coding Agents page.

// The Coding Agents page: whether agents may read this repository through
// the MCP server (`git-octa mcp`, electron/mcp.js).
const MCP_SETUP = 'claude mcp add git-octa -- git-octa mcp';

const READ_HELP = 'Also covers its linked worktrees. Works while Git Octa is closed.';
const WRITE_HELP = 'Stage whole files or single lines, commit, create and switch branches, stash and add worktrees.';
const SETUP_HELP =
  "Agents start Git Octa's MCP server with the git-octa command: install it with Install Command Line Tool… in the Git Octa menu (File on Windows and Linux), again if you installed it before this version. Then add the server to the agent; for Claude Code, run this in a terminal.";

const Intro = () => (
  <p className="pref-intro">
    Coding agents such as Claude Code or Codex can work with repositories through Git Octa: read the status, history,
    diffs, blame and conflicts, and, if you let them, stage, commit and branch. They only reach the repositories you
    allow here, and they can never discard changes, rewrite or delete history, or push.
  </p>
);

const AgentsSkeleton = () => (
  <Shape label="Loading the agent settings">
    <Intro />
    <Row label="Let coding agents read this repository" help={READ_HELP}>
      <SkBox />
    </Row>
    <Row label="Let coding agents change this repository" help={WRITE_HELP}>
      <SkBox />
    </Row>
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
  return (
    <>
      <Intro />
      <Row label="Let coding agents read this repository" help={READ_HELP}>
        {box(s.agents, (v) => save(v ? { agents: true } : { agents: false, agentsWrite: false }), 'agents-allow')}
      </Row>
      <Row label="Let coding agents change this repository" help={WRITE_HELP}>
        <input
          type="checkbox"
          checked={!!(s.agents && s.agentsWrite)}
          disabled={!s.agents}
          onChange={(e) => save({ agentsWrite: e.target.checked })}
          data-test="agents-write"
        />
      </Row>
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
