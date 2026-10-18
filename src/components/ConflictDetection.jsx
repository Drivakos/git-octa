import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';

// Conflict Warnings: a toolbar button that warns when the
// current branch would conflict with the branch it will be merged into.
// The check runs in memory (`git merge-tree`, see conflictCheck in electron/git/history.js)
// after every change to the branch or the remotes and once a minute.
// Clicking the button says whether the branch merges cleanly and,
// when it doesn't, offers to rebase onto or merge in the target now. Turning
// detection off or excluding remotes lives in Preferences > Conflict Warnings.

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

export default function ConflictDetection({
  repoPath,
  status,
  refs,
  enabled,
  busy,
  prefsEpoch,
  onResolve,
  onSelectSha,
  onOpenPrefs,
}) {
  const [settings, setSettings] = useState(null);
  const [result, setResult] = useState(null);
  const [open, setOpen] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const seq = useRef(0);
  const boxRef = useRef(null);

  useEffect(() => {
    setSettings(null);
    setResult(null);
    api
      .repoSettings(repoPath)
      .then(setSettings)
      .catch(() => setSettings({}));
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
    if (!on || !status?.branch) {
      setResult(null);
      return undefined;
    }
    const soon = setTimeout(check, 800);
    const timer = setInterval(() => document.hasFocus() && check(), EVERY);
    return () => {
      clearTimeout(soon);
      clearInterval(timer);
    };
  }, [on, key, check, status?.branch]);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => {
      if (!boxRef.current?.contains(e.target)) setOpen(false);
    };
    const esc = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);

  // Nothing to show mid-merge or rebase, when no target branch was found, or
  // while the result still describes the branch checked out before.
  if (!on || !result?.base || result.error || status?.operation || result.branch !== status?.branch) return null;
  const { base, branch, conflicts } = result;
  const conflicted = conflicts.length > 0;
  const tip = conflicted
    ? `A conflict was detected with ${base.name}. Click for details and ways to resolve it.`
    : `No conflicts detected against ${base.name}`;
  const pick = (fn) => () => {
    setOpen(false);
    fn();
  };

  return (
    <div className={`tool cd ${conflicted ? 'conflict' : 'clean'} ${open ? 'on' : ''}`} ref={boxRef}>
      <span className="tool-label">{conflicted ? 'Conflicts' : 'No conflicts'}</span>
      <span className="tool-row">
        <button
          className="tool-btn"
          title={open ? undefined : tip}
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          data-test="conflict-detection"
        >
          <Icon name={conflicted ? 'warning' : 'check'} size={19} />
          {conflicted && <span className="badge warn">{conflicts.length}</span>}
        </button>
      </span>
      {open && (
        <div className="cd-pop" role="dialog" aria-label="Conflict warnings">
          <div className={`cd-title ${conflicted ? 'warn' : 'ok'}`}>
            <Icon name={conflicted ? 'warning' : 'check'} size={18} />
            {conflicted ? 'Conflict Detected with Merge Target' : 'No Conflicts with Merge Target'}
          </div>
          <p className="cd-explain">
            Your current branch{' '}
            <button
              className="branch-pill"
              onClick={pick(() => onSelectSha(result.headSha))}
              title="Show this commit in the graph"
            >
              {branch}
            </button>
            {conflicted ? ' will cause conflicts' : ' will not cause conflicts'} when merging with its target branch{' '}
            <button
              className="branch-pill from"
              onClick={pick(() => onSelectSha(base.sha))}
              title={`Chosen because ${SOURCE[base.source] ?? 'it matched your rules'}. Show it in the graph.`}
            >
              {base.name}
            </button>
            .
          </p>
          {conflicted && (
            <>
              <button className="link cd-files-toggle" onClick={() => setShowFiles((v) => !v)}>
                <Icon name="caret" size={11} className={showFiles ? '' : 'rot-90'} />
                {showFiles ? 'Hide' : 'Show'} {conflicts.length} conflicting file{conflicts.length === 1 ? '' : 's'}
              </button>
              {showFiles && (
                <ul className="cd-files">
                  {conflicts.map((f) => (
                    <li key={f} className="mono" title={f}>
                      <Icon name="file" size={12} /> {f}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <div className="cd-options">
            {conflicted && (
              <>
                <Option
                  icon="branch"
                  disabled={!!busy}
                  onClick={pick(() => onResolve('rebase', base.name))}
                  title={`Rebase ${branch} onto ${base.name}`}
                >
                  Rebase onto <strong>{base.name}</strong>
                </Option>
                <Option
                  icon="pull"
                  disabled={!!busy}
                  onClick={pick(() => onResolve('merge', base.name))}
                  title={`Merge ${base.name} into ${branch}`}
                >
                  Merge <strong>{base.name}</strong> into this branch
                </Option>
              </>
            )}
            <Option icon="gear" onClick={pick(() => onOpenPrefs('conflicts'))}>
              Choose target branches in Preferences
            </Option>
          </div>
        </div>
      )}
    </div>
  );
}
