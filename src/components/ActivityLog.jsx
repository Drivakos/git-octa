import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import { load, save } from '../storage.js';
import { Bar, BusyBar, Shape } from './Loading.jsx';

const time = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
// The agents' log is kept across restarts, so an older day shows its date.
const when = (t) =>
  new Date(t).toDateString() === new Date().toDateString()
    ? time(t)
    : `${new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time(t)}`;
const baseName = (p) => p.split(/[\\/]/).pop();
const duration = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)}s` : `${ms}ms`);
const inRepo = (e, repo) =>
  !!repo && !!e.repo && (e.repo === repo || e.repo.startsWith(`${repo}/`) || e.repo.startsWith(`${repo}\\`));
const asText = (list) =>
  list
    .map(
      (e) =>
        `${time(e.time)} ${e.text}: ${e.state === 'running' ? 'running' : e.state === 'ok' ? 'finished' : 'failed'}${e.ms != null ? ` (${duration(e.ms)})` : ''}${e.error ? `\n    ${e.error.replace(/\n/g, '\n    ')}` : ''}`,
    )
    .join('\n');
const agentText = (list, reads) =>
  list
    .map(
      (e) =>
        `${when(e.time)} ${baseName(e.repo)} ${e.agent}: ${e.title}: ${e.error ? 'failed' : 'finished'} (${duration(e.ms)})${e.error ? `\n    ${e.error.replace(/\n/g, '\n    ')}` : ''}${e.commands
          .filter((c) => reads || !c.read)
          .map((c) => `\n    ${c.text}${c.error ? ': failed' : ''}`)
          .join('')}`,
    )
    .join('\n');

// Status bar > Activity Log: the commands the app ran and the requests it
// made this session (electron/activity.js). Repository: those in the open
// repository. Application: everything else (other repositories, hosting
// services, AI, update checks). Agents: each tool a coding agent used through
// Git Octa, in any repository, with the commands it ran (electron/agent-log.js).
export default function ActivityLog({ repo, onClose, toast }) {
  const [tab, setTab] = useState(repo ? 'repo' : 'app');
  const [reads, setReads] = useState(() => load('activityReads', false));
  const [entries, setEntries] = useState([]);
  const [agentEntries, setAgentEntries] = useState(null);
  const listRef = useRef(null);
  const pinned = useRef(true);

  useEffect(() => {
    let live = true;
    const reload = () =>
      api
        .activityList()
        .then((list) => live && setEntries(list))
        .catch(() => {});
    reload();
    const off = window.octa.onActivity(reload);
    return () => {
      live = false;
      off();
    };
  }, []);

  useEffect(() => {
    if (tab !== 'agents') return undefined;
    let live = true;
    const reload = () =>
      api
        .agentLog()
        .then((list) => live && setAgentEntries(list))
        .catch(() => live && setAgentEntries([]));
    reload();
    const off = window.octa.onAgentLog(reload);
    return () => {
      live = false;
      off();
    };
  }, [tab]);

  const agents = tab === 'agents';
  const inTab = agents
    ? (agentEntries ?? [])
    : entries.filter((e) => (tab === 'repo' ? inRepo(e, repo) : !inRepo(e, repo)));
  const shown = inTab.filter((e) => reads || !e.read);
  const hidden = inTab.length - shown.length;

  // Newest at the bottom; stay there unless the user scrolled up.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [shown.length, tab, reads]);

  const toggleReads = () => {
    setReads(!reads);
    save('activityReads', !reads);
    pinned.current = true;
  };

  return (
    <div className="activity">
      <h3>Activity Log</h3>
      <div className="activity-bar">
        <div className="seg">
          <button className={tab === 'app' ? 'on' : ''} onClick={() => ((pinned.current = true), setTab('app'))}>
            <Icon name="laptop" size={13} /> Application
          </button>
          <button
            className={tab === 'repo' ? 'on' : ''}
            disabled={!repo}
            title={repo ? repo.split(/[\\/]/).pop() : 'No repository is open'}
            onClick={() => ((pinned.current = true), setTab('repo'))}
          >
            <Icon name="folder" size={13} /> Repository
          </button>
          <button
            className={agents ? 'on' : ''}
            title="What coding agents did through Git Octa"
            onClick={() => ((pinned.current = true), setTab('agents'))}
            data-test="activity-agents"
          >
            <Icon name="terminal" size={13} /> Agents
          </button>
        </div>
        <label className="activity-reads">
          <input type="checkbox" checked={reads} onChange={toggleReads} /> Show read-only{' '}
          {agents ? 'tools' : 'commands'}
          {!reads && hidden > 0 && <span className="muted"> ({hidden} hidden)</span>}
        </label>
      </div>
      <div
        className="activity-list"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
        }}
      >
        {agents && !agentEntries ? (
          <AgentRowsSkeleton />
        ) : agents && shown.length ? (
          shown.map((e) => <AgentRow key={e.id} e={e} reads={reads} />)
        ) : shown.length ? (
          shown.map((e) => (
            <div key={e.id} className={`activity-row ${e.state}`}>
              <span className="activity-time">{time(e.time)}</span>
              <span className="activity-text">
                {tab === 'app' && e.repo && e.kind === 'command' && (
                  <span className="activity-repo">{e.repo.split(/[\\/]/).pop()} </span>
                )}
                {e.text}
                {e.state === 'running' ? <BusyBar inline /> : e.state === 'failed' && ': failed'}
                {e.error && <span className="activity-error">{e.error}</span>}
              </span>
              <span className="activity-ms">{e.ms != null && duration(e.ms)}</span>
            </div>
          ))
        ) : (
          <div className="activity-empty muted">
            {agents
              ? hidden
                ? 'Coding agents have only read so far.'
                : 'No coding agent has used Git Octa yet.'
              : tab === 'repo'
                ? 'No commands run in this repository yet.'
                : 'Nothing logged yet.'}
          </div>
        )}
      </div>
      <div className="dialog-actions">
        <span className="muted activity-note">
          {agents ? 'Kept across restarts.' : 'This session only.'} Passwords and tokens are masked.
        </span>
        <button
          disabled={!shown.length}
          onClick={() =>
            api
              .copy(agents ? agentText(shown, reads) : asText(shown))
              .then(() => toast('Activity log copied', 'success'))
              .catch((e) => toast(e.message, 'error'))
          }
        >
          Copy
        </button>
        <button onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

// One tool call: the agent, the tool and the repository, how it ended, and
// the commands it ran (read-only ones only with Show read-only tools).
function AgentRow({ e, reads }) {
  const commands = e.commands.filter((c) => reads || !c.read);
  return (
    <div className={`activity-row ${e.error ? 'failed' : 'ok'}`} data-test="agent-log-row">
      <span className="activity-time">{when(e.time)}</span>
      <span className="activity-text">
        <span className="activity-repo" title={e.repo}>
          {baseName(e.repo)}{' '}
        </span>
        {e.agent}: {e.title}
        {e.error && ': failed'}
        {e.error && <span className="activity-error">{e.error}</span>}
        {commands.map((c, i) => (
          <span key={i} className={`activity-command${c.error ? ' failed' : ''}`}>
            {c.text}
          </span>
        ))}
      </span>
      <span className="activity-ms">{duration(e.ms)}</span>
    </div>
  );
}

function AgentRowsSkeleton() {
  return (
    <Shape>
      {[0, 1, 2].map((i) => (
        <div key={i} className="activity-row">
          <span className="activity-time">
            <Bar w="8ch" />
          </span>
          <span className="activity-text">
            <Bar w={`${40 - i * 8}ch`} />
          </span>
          <span className="activity-ms">
            <Bar w="4ch" />
          </span>
        </div>
      ))}
    </Shape>
  );
}
