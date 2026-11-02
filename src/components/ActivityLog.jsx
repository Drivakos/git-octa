import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import { load, save } from '../storage.js';
import { BusyBar } from './Loading.jsx';

const time = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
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

// Status bar > Activity Log: the commands the app ran and the requests it
// made this session (electron/activity.js). Repository: those in the open
// repository. Application: everything else (other repositories, hosting
// services, AI, update checks).
export default function ActivityLog({ repo, onClose, toast }) {
  const [tab, setTab] = useState(repo ? 'repo' : 'app');
  const [reads, setReads] = useState(() => load('activityReads', false));
  const [entries, setEntries] = useState([]);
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

  const shown = entries.filter((e) => (tab === 'repo' ? inRepo(e, repo) : !inRepo(e, repo)) && (reads || !e.read));
  const hidden = entries.filter((e) => (tab === 'repo' ? inRepo(e, repo) : !inRepo(e, repo)) && e.read).length;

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
        </div>
        <label className="activity-reads">
          <input type="checkbox" checked={reads} onChange={toggleReads} /> Show read-only commands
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
        {shown.length ? (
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
            {tab === 'repo' ? 'No commands run in this repository yet.' : 'Nothing logged yet.'}
          </div>
        )}
      </div>
      <div className="dialog-actions">
        <span className="muted activity-note">This session only. Passwords and tokens are masked.</span>
        <button
          disabled={!shown.length}
          onClick={() =>
            api
              .copy(asText(shown))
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
