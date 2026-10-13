import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';

// Conflict Prevention: a toolbar button that warns when the
// current branch would conflict with the branch it will be merged into.
// The check runs in memory (`git merge-tree`, see conflictCheck in git.js)
// after every change to the branch or the remotes and once a minute.
// Clicking the button lists ways to deal with it now: rebase
// onto or merge in the target, or change which branches count as targets.

const EVERY = 60000;

const SOURCE = {
  reflog: 'the branch was created from it',
  'is-base': 'it is the closest branch this one started from',
  default: "it is the remote's default branch",
  upstream: "it is this branch's upstream, so pulling would merge it",
};

function Option({ icon, children, onClick, disabled, title }) {
  return (
    <button className="cd-option" onClick={onClick} disabled={disabled} title={title}>
      <Icon name={icon} size={14} /> <span>{children}</span>
    </button>
  );
}

export default function ConflictDetection({ repoPath, status, refs, enabled, busy, prefsEpoch, onResolve, onSelectSha, onOpenPrefs, toast }) {
  const [settings, setSettings] = useState(null);
  const [result, setResult] = useState(null);
  const [open, setOpen] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const seq = useRef(0);
  const boxRef = useRef(null);

  useEffect(() => {
    setSettings(null);
    setResult(null);
    api.repoSettings(repoPath).then(setSettings).catch(() => setSettings({}));
  }, [repoPath, prefsEpoch]);

  const conf = settings?.conflict ?? {};
  const on = enabled && settings && conf.enabled !== false;
  const rules = conf.rules ?? [];
  const rulesKey = rules.join('\n');
  // Re-check when the branch, its commit or any remote branch moves.
  const remotesKey = refs?.remote.map((r) => `${r.name}@${r.sha}`).join(',') ?? '';
  const key = `${status?.branch}|${status?.oid}|${remotesKey}|${rulesKey}`;

  const check = useCallback(async () => {
    const n = ++seq.current;
    try {
      const r = await api.git('conflictCheck', rulesKey ? rulesKey.split('\n') : []);
      if (n === seq.current) setResult(r);
    } catch {
      if (n === seq.current) setResult(null);
    }
  }, [rulesKey]);

  useEffect(() => {
    if (!on || !status?.branch) { setResult(null); return undefined; }
    const soon = setTimeout(check, 800);
    const timer = setInterval(() => document.hasFocus() && check(), EVERY);
    return () => { clearTimeout(soon); clearInterval(timer); };
  }, [on, key, check, status?.branch]);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!boxRef.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc, true);
    return () => { window.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc, true); };
  }, [open]);

  const saveConf = async (patch, message) => {
    try {
      const next = await api.setRepoSettings({ ...settings, conflict: { ...conf, ...patch } }, repoPath);
      setSettings(next);
      setResult(null);
      setOpen(false);
      toast(message, 'success');
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  // Nothing to show mid-merge or rebase, when no target branch was found, or
  // while the result still describes the branch checked out before.
  if (!on || !result?.base || result.error || status?.operation || result.branch !== status?.branch) return null;
  const { base, branch, conflicts, behind } = result;
  const conflicted = conflicts.length > 0;
  const tip = conflicted
    ? `A conflict was detected with ${base.name}. Click for details and ways to resolve it.`
    : `No conflicts detected against ${base.name}`;
  const pick = (fn) => () => { setOpen(false); fn(); };

  return (
    <div className={`tool cd ${conflicted ? 'conflict' : 'clean'} ${open ? 'on' : ''}`} ref={boxRef}>
      <span className="tool-label">{conflicted ? 'Conflicts' : 'No conflicts'}</span>
      <span className="tool-row">
        <button className="tool-btn" title={open ? undefined : tip} onClick={() => setOpen((o) => !o)} aria-expanded={open} data-test="conflict-detection">
          <Icon name={conflicted ? 'warning' : 'check'} size={19} />
          {conflicted && <span className="badge warn">{conflicts.length}</span>}
        </button>
      </span>
      {open && (
        <div className="cd-pop" role="dialog" aria-label="Conflict prevention">
          <div className={`cd-title ${conflicted ? 'warn' : 'ok'}`}>
            <Icon name={conflicted ? 'warning' : 'check'} size={16} />
            {conflicted ? 'Conflict detected with target branch' : 'Up to date with merge target'}
          </div>
          <div className="cd-branches">
            <button className="cd-branch" onClick={pick(() => onSelectSha(result.headSha))} title="Show this commit in the graph">
              Your branch: <span className="branch-pill">{branch}</span>
            </button>
            <button className="cd-branch" onClick={pick(() => onSelectSha(base.sha))} title={`Chosen because ${SOURCE[base.source] ?? 'it matched your rules'}. Show it in the graph.`}>
              Merge target: <span className="branch-pill from">{base.name}</span>
            </button>
          </div>
          {conflicted ? (
            <>
              <button className="link cd-files-toggle" onClick={() => setShowFiles((v) => !v)}>
                <Icon name="caret" size={11} className={showFiles ? '' : 'rot-90'} />
                {showFiles ? 'Hide' : 'Show'} {conflicts.length} conflicting file{conflicts.length === 1 ? '' : 's'}
              </button>
              {showFiles && (
                <ul className="cd-files">
                  {conflicts.map((f) => <li key={f} className="mono" title={f}><Icon name="file" size={12} /> {f}</li>)}
                </ul>
              )}
              <p className="cd-explain">
                Conflicts get harder to untangle the longer both branches keep changing. If you're going to merge or rebase
                anyway, doing it now lets you resolve them while they're small.
              </p>
              <div className="cd-head">View and Resolve</div>
              <Option icon="branch" disabled={!!busy} onClick={pick(() => onResolve('rebase', base.name))}>
                Rebase <span className="branch-pill">{branch}</span> onto <span className="branch-pill from">{base.name}</span>
              </Option>
              <Option icon="pull" disabled={!!busy} onClick={pick(() => onResolve('merge', base.name))}>
                Merge <span className="branch-pill from">{base.name}</span> into <span className="branch-pill">{branch}</span>
              </Option>
            </>
          ) : (
            <p className="cd-explain">
              <span className="branch-pill">{branch}</span> merges into <span className="branch-pill from">{base.name}</span> without conflicts
              {behind > 0 ? `, although ${base.name} has ${behind} commit${behind === 1 ? '' : 's'} that ${branch} doesn't have yet.` : '.'}
            </p>
          )}
          <div className="cd-head">Other Options</div>
          {base.remote && (
            <Option icon="eye" onClick={() => saveConf({ rules: [...rules, `!${base.remote}/**`] }, `Stopped detecting conflicts with ${base.remote}`)}>
              Stop detecting conflicts with remote <strong>{base.remote}</strong>
            </Option>
          )}
          <Option icon="gear" onClick={pick(() => onOpenPrefs('conflicts'))}>Set target branches in settings</Option>
          <Option icon="close" onClick={() => saveConf({ enabled: false }, 'Conflict detection is off for this repository')}>
            Turn off conflict detection for this repository
          </Option>
        </div>
      )}
    </div>
  );
}
