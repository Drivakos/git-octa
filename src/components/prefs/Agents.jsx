import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import Icon from '../../icons.jsx';
import { Shape, Spinner } from '../Loading.jsx';
import { Row, SkBox, SkButton, SkField, SkLine, useRepoSettings } from './shared.jsx';

// Preferences: the Coding Agents page. Adding Git Octa's MCP server
// (`git-octa mcp`, electron/mcp.js) to the agents on this computer, what agents
// may do in the open repository, and which repositories they may use.

const READ_HELP = 'Also covers its linked worktrees. Works while Git Octa is closed.';
const WRITE_HELP = 'Stage whole files or single lines, commit, create and switch branches, stash and add worktrees.';
const REMOTE_HELP =
  "Fetch, pull and push. Agents use the logins git finds on its own, such as a credential helper or an SSH agent, not the accounts you connected in Git Octa, and they're never asked for a password.";
const REWRITE_HELP =
  'Discard changes, reset, amend, rebase, abort a merge or rebase, and delete branches, tags and stashes. With remotes allowed too, force push, but only over commits that were on the branch before. Git Octa saves a recovery point first, kept under Recovery Points in the left panel until you delete it.';
const ASK_HELP =
  "Before an agent discards or rewrites anything, in any repository, Git Octa asks you in its window: Allow or Don't Allow. While Git Octa is closed, agents can't discard or rewrite. Turn this off to let them go ahead without asking; they still save a recovery point first.";
const OTHER_HELP =
  'For any other agent, add an MCP server that runs this command. Agents without MCP can run git-octa --json in a terminal instead, which lists the commands they can use.';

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
const AGENT_NAMES = ['Claude Code', 'Codex'];

const Intro = () => (
  <p className="pref-intro">
    Coding agents such as Claude Code or Codex can work with your repositories through Git Octa: read the status,
    history, diffs, blame and conflicts, and, if you let them, stage, commit and branch, push and pull, or discard and
    rewrite history. Agents can use it to keep recovery points, so you can go back to how things were. They only reach
    the repositories you allow.
  </p>
);

// Global: whether agents ask in the app before they discard or rewrite.
function AskFirst({ toast }) {
  const [agents, setAgents] = useState(null);
  useEffect(() => {
    api
      .settingsGet()
      .then((s) => setAgents(s.agents ?? {}))
      .catch(() => setAgents({}));
  }, []);
  const save = (askFirst) =>
    api
      .settingsUpdate({ agents: { askFirst } })
      .then((s) => setAgents(s.agents ?? {}))
      .catch((e) => toast(e.message, 'error'));
  return (
    <Row label="Ask before agents discard or rewrite" help={ASK_HELP}>
      {agents ? (
        <input
          type="checkbox"
          checked={agents.askFirst !== false}
          onChange={(e) => save(e.target.checked)}
          data-test="agents-ask-first"
        />
      ) : (
        <SkBox />
      )}
    </Row>
  );
}

// What an agent's row says under its name.
function agentHelp(a, installed) {
  if (!a.found) return `${a.name} isn't on this computer, or Git Octa couldn't find it.`;
  if (a.current) return `Git Octa is added to ${a.name}, for every folder.`;
  const install = installed ? '' : ' This also installs the git-octa command, which may ask for your password.';
  if (a.added) return `${a.name} has an older or moved Git Octa. Update points it at this one.${install}`;
  return `Adds Git Octa to ${a.name}, for every folder.${install}`;
}

function AgentButton({ a, busy, onAdd }) {
  if (!a.found) return <span className="muted small">Not found</span>;
  if (a.current)
    return (
      <span className="agent-added" data-test={`agent-added-${a.id}`}>
        <Icon name="check" size={14} /> Added
      </span>
    );
  return (
    <button className="btn-outline" disabled={busy} onClick={onAdd} data-test={`agent-add-${a.id}`}>
      {busy && <Spinner small />}
      {a.added ? 'Update' : `Add to ${a.name}`}
    </button>
  );
}

const levelsOf = (r) =>
  ['read', r.write && 'change', r.remote && 'remotes', r.rewrite && 'discard and rewrite'].filter(Boolean).join(', ');

function RepoSwitches({ repo, toast, onSaved }) {
  const [s, save] = useRepoSettings(repo, toast);
  if (!s)
    return LEVELS.map((l) => (
      <Row key={l.key} label={l.label} help={l.help}>
        <SkBox />
      </Row>
    ));
  const allowed = (l) => l.needs.every((k) => s[k]);
  // Turning a level off turns off the levels built on it.
  const set = (key, on) =>
    save(
      on
        ? { [key]: true }
        : Object.fromEntries(LEVELS.filter((l) => l.key === key || l.needs.includes(key)).map((l) => [l.key, false])),
    ).then(onSaved);
  return LEVELS.map((l) => (
    <Row key={l.key} label={l.label} help={l.help}>
      <input
        type="checkbox"
        checked={!!(allowed(l) && s[l.key])}
        disabled={!allowed(l)}
        onChange={(e) => set(l.key, e.target.checked)}
        data-test={l.test}
      />
    </Row>
  ));
}

export function Agents({ repo, toast }) {
  const [state, setState] = useState(null);
  const [repos, setRepos] = useState(null);
  const [busy, setBusy] = useState(null);
  const loadRepos = () =>
    api
      .agentRepos()
      .then(setRepos)
      .catch(() => setRepos([]));
  useEffect(() => {
    let live = true;
    api
      .agentsStatus()
      .then((s) => live && setState(s))
      .catch((e) => live && setState({ error: e.message }));
    loadRepos();
    return () => {
      live = false;
    };
  }, []);

  const add = async (a) => {
    setBusy(a.id);
    try {
      const next = await api.addAgent(a.id);
      // null: the password prompt for installing the command was cancelled.
      if (next) {
        setState((s) => ({ ...s, installed: true, agents: s.agents.map((x) => (x.id === a.id ? next : x)) }));
        toast(`Git Octa is added to ${a.name}. Start a new ${a.name} session to use it.`, 'success');
      }
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(null);
    }
  };
  const command = state?.launcher ? `${state.launcher} mcp` : '';
  const copy = () =>
    api
      .copy(command)
      .then(() => toast('Command copied to clipboard', 'success'))
      .catch((e) => toast(e.message, 'error'));

  return (
    <>
      <Intro />
      <h3 className="pref-sub">Set up your agents</h3>
      {!state ? (
        <Shape label="Looking for coding agents">
          {AGENT_NAMES.map((name) => (
            <Row key={name} label={name} help={<SkLine w={260} />}>
              <SkButton w={130} h={28} />
            </Row>
          ))}
          <Row label="Other agents" help={OTHER_HELP}>
            <div className="input-row">
              <SkField grow />
              <SkButton w={50} h={34} />
            </div>
          </Row>
        </Shape>
      ) : state.error ? (
        <p className="error-text">{state.error}</p>
      ) : (
        <>
          {state.agents.map((a) => (
            <Row key={a.id} label={a.name} help={agentHelp(a, state.installed)}>
              <AgentButton a={a} busy={busy === a.id} onAdd={() => add(a)} />
            </Row>
          ))}
          <Row label="Other agents" help={OTHER_HELP}>
            <div className="input-row">
              <input readOnly value={command} spellCheck={false} data-test="agents-setup" />
              <button className="btn-outline" onClick={copy}>
                Copy
              </button>
            </div>
          </Row>
        </>
      )}

      <h3 className="pref-sub">Every repository</h3>
      <AskFirst toast={toast} />

      <h3 className="pref-sub">{repo ? `This repository: ${repo.name}` : 'This repository'}</h3>
      {repo ? (
        <RepoSwitches repo={repo} toast={toast} onSaved={loadRepos} />
      ) : (
        <p className="pref-intro">Open a repository to choose what coding agents may do in it.</p>
      )}

      <h3 className="pref-sub">Repositories agents can use</h3>
      {!repos ? (
        <Shape label="Loading the repositories">
          <SkLine w={320} />
        </Shape>
      ) : repos.length ? (
        <ul className="agent-repos" data-test="agent-repos">
          {repos.map((r) => (
            <li key={r.path}>
              <span className="mono" title={r.path}>
                {r.path}
              </span>
              <span className="muted small">{levelsOf(r)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="pref-intro">None yet. Open a repository and allow agents above.</p>
      )}
    </>
  );
}
