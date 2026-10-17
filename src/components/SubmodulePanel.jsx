import { useEffect, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import { formatDate } from '../datefmt.js';

// What state a submodule is in, as a coloured line: [kind, icon, text].
export function submoduleStatus(m, repoName) {
  if (m.isNew && m.isUninitialized)
    return ['warn', 'warning', 'Your submodule has been added but needs to be initialized.'];
  if (m.isNew) return ['ok', 'plus', 'Your submodule has been added and initialized but not committed.'];
  if (m.isDeleted) return ['bad', 'minus', 'You have removed the submodule folder, but not the submodule in git.'];
  if (m.isUninitialized) return ['warn', 'warning', 'Your submodule directory has not been initialized.'];
  if (m.isOutOfSync && m.isDirty)
    return ['warn', 'refresh', `This submodule has uncommitted changes and is out-of-sync with ${repoName}.`];
  if (m.isOutOfSync) return ['warn', 'refresh', `This submodule is out-of-sync with ${repoName}.`];
  if (m.isDirty) return ['warn', 'refresh', 'There are uncommitted changes in this submodule.'];
  return ['ok', 'check', `This submodule is in-sync with your repository (${repoName}).`];
}

// Which buttons apply: initialize it, commit the commit it has checked out,
// or discard its changes.
export function submoduleActions(m) {
  if (m.isUninitialized && !m.isDeleted) return { initialize: true };
  if (m.isNew) return { commit: true };
  if (m.isDirty) return { reset: true };
  if (m.isOutOfSync) return { commit: true, reset: true };
  if (m.isDeleted) return { reset: true };
  return {};
}

function CommitBox({ title, commit }) {
  return (
    <div className="sm-commit">
      <div className="sm-commit-title">
        {title} {commit.time ? <span className="muted">({formatDate(commit.time, 'dateTime')})</span> : null}
      </div>
      <div className="mono small">{commit.sha}</div>
      <div>{commit.subject ?? <span className="muted">Not fetched in the submodule yet</span>}</div>
    </div>
  );
}

// "Edit Submodule": the selected submodule, its state, URL and actions.
// `refreshKey` changes whenever the repository is re-read.
export default function SubmodulePanel({ path, repoName, refreshKey, act, onClose }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [url, setUrl] = useState('');
  const load = () =>
    api.git('submoduleInfo', path).then(
      (i) => {
        setInfo(i);
        setError(null);
        setUrl((u) => u || i.url);
      },
      (e) => setError(e.message),
    );
  useEffect(() => {
    setInfo(null);
    setUrl('');
  }, [path]);
  useEffect(() => {
    load();
  }, [path, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const head = (
    <div className="commit-head gh-head">
      <span>
        <Icon name="file" size={13} /> Submodule
      </span>
      <span className="gh-head-actions">
        <button className="icon-btn tiny" title="Refresh" onClick={load}>
          <Icon name="refresh" size={13} />
        </button>
        <button className="icon-btn tiny" title="Close" onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </span>
    </div>
  );
  if (error)
    return (
      <div className="panel">
        {head}
        <p className="error-text pad">{error}</p>
      </div>
    );
  if (!info)
    return (
      <div className="panel">
        {head}
        <p className="muted pad">Loading…</p>
      </div>
    );

  const [kind, icon, text] = submoduleStatus(info, repoName);
  const can = submoduleActions(info);
  const urlChanged = url.trim() && url.trim() !== info.url;
  return (
    <div className="panel gh-panel" data-test="submodule-panel">
      {head}
      <div className="gh-scroll">
        <div className="gh-title">
          <span>{info.name}</span>
        </div>
        {info.name !== info.path && (
          <div className="gh-sub">
            Path: <span className="mono">{info.path}</span>
          </div>
        )}
        <div className={`sm-status ${kind}`} data-test="submodule-status">
          <Icon name={icon} size={13} /> {text}
        </div>
        <div className="gh-actions">
          {can.initialize && (
            <button className="btn-outline green" onClick={() => act.updateSubmodules([info.path])}>
              Initialize
            </button>
          )}
          {can.commit && (
            <button className="btn-outline green" onClick={() => act.submoduleCommit(info)}>
              Commit Changes
            </button>
          )}
          {can.reset && (
            <button className="btn-outline red" onClick={() => act.submoduleReset(info)}>
              Discard Submodule Changes
            </button>
          )}
        </div>
        <div className="gh-block">
          <label className="gh-input-label" htmlFor="submodule-url">
            Remote URL
          </label>
          <div className="input-row">
            <input
              id="submodule-url"
              spellCheck={false}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              data-test="submodule-url"
            />
            <button
              className="btn-outline"
              disabled={!urlChanged}
              onClick={() => act.submoduleSetUrl(info, url.trim())}
            >
              Save
            </button>
          </div>
        </div>
        {(info.headCommit || info.recordedCommit) && (
          <div className="gh-block">
            {info.headCommit && (
              <CommitBox
                title={info.isOutOfSync ? 'Checked Out Commit' : 'Current Revision'}
                commit={info.headCommit}
              />
            )}
            {info.recordedCommit && !info.isNew && !info.isDirty && (
              <CommitBox title="Expected Commit" commit={info.recordedCommit} />
            )}
            {info.recorded && !info.recordedCommit && info.isOutOfSync && (
              <CommitBox title="Expected Commit" commit={{ sha: info.recorded }} />
            )}
          </div>
        )}
        <div className="gh-actions">
          {!info.isUninitialized && (
            <button className="btn-outline" onClick={() => act.openSubmodule(info.path)}>
              Open this submodule
            </button>
          )}
          <button className="btn-outline red" onClick={() => act.submoduleRemove(info)}>
            Delete this submodule
          </button>
        </div>
      </div>
    </div>
  );
}
