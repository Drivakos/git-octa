import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import { ConflictMark, SuccessStamp } from './Motion.jsx';
import { Bar, Shape } from './Loading.jsx';

// Conflict Warnings: a toolbar button that warns when the
// current branch would conflict with the branch it will be merged into.
// The check runs in memory (`git merge-tree`, see conflictCheck in electron/git/history.js)
// after every change to the branch or the remotes and once a minute.
// Clicking the button says whether the branch merges cleanly and,
// when it doesn't, offers to rebase onto or merge in the target now. Turning
// detection off or excluding remotes lives in Preferences > Conflict Warnings.

const EVERY = 60000;
// The last settings and result of each repository opened this session.
const remembered = new Map();

const SOURCE = {
  reflog: 'the branch was created from it',
  'is-base': 'it is the closest branch this one started from',
  default: "it is the remote's default branch",
  upstream: "it is this branch's upstream, so pulling would merge it",
};

const ConflictDetectionSkeleton = () => (
  <Shape className="tool cd" label="Checking for conflicts">
    <span className="tool-label">
      <Bar w={64} h={10} />
    </span>
    <span className="tool-row">
      <span className="tool-btn">
        <Bar w={19} h={19} round />
      </span>
    </span>
  </Shape>
);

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
  // undefined: the check hasn't answered yet (the skeleton shows); null: nothing to show.
  const [result, setResult] = useState(undefined);
  const resultRef = useRef(result);
  resultRef.current = result;
  const [open, setOpen] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const seq = useRef(0);
  const boxRef = useRef(null);

  // Back on a repository seen before, its last settings and result show at once.
  useEffect(() => {
    const last = remembered.get(repoPath);
    seq.current++;
    setSettings(last?.settings ?? null);
    setResult(last?.result);
    api
      .repoSettings(repoPath)
      .catch(() => ({}))
      .then((s) => {
        remembered.set(repoPath, { ...remembered.get(repoPath), settings: s });
        setSettings(s);
      });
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
      if (n !== seq.current) return;
      remembered.set(repoPath, { ...remembered.get(repoPath), result: r });
      setResult(r);
    } catch {
      if (n === seq.current) setResult(null);
    }
  }, [rulesKey, repoPath]);

  useEffect(() => {
    if (!on || !status?.branch) {
      setResult(null);
      return undefined;
    }
    // Turned on, or a branch checked out: pending again until the check answers.
    setResult((r) => (r === null ? undefined : r));
    // The skeleton's first check runs at once; later ones wait for changes to settle.
    const soon = setTimeout(check, resultRef.current === undefined || resultRef.current === null ? 0 : 800);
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

  // A skeleton until the first check for this repository and branch answers.
  const pending =
    enabled &&
    !status?.operation &&
    (!status ||
      (status.branch &&
        (!settings ||
          (conf.enabled !== false && (result === undefined || (result && result.branch !== status.branch))))));
  if (pending) return <ConflictDetectionSkeleton />;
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
          {conflicted ? <ConflictMark size={19} /> : <SuccessStamp size={19} calm />}
          {conflicted && <span className="badge warn">{conflicts.length}</span>}
        </button>
      </span>
      {open && (
        <div className="cd-pop" role="dialog" aria-label="Conflict warnings">
          <div className={`cd-title ${conflicted ? 'warn' : 'ok'}`}>
            {conflicted ? <ConflictMark size={18} /> : <SuccessStamp size={18} calm />}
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
