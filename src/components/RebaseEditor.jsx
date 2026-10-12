import { useState } from 'react';
import { short } from '../util.js';

const ACTIONS = [
  ['pick', 'Pick', 'Keep the commit'],
  ['reword', 'Reword', 'Keep the commit, change its message'],
  ['squash', 'Squash', 'Meld into the commit below, combining messages'],
  ['fixup', 'Fixup', 'Meld into the commit below, keeping only its message'],
  ['drop', 'Drop', 'Remove the commit'],
];

// The interactive rebase panel. Commits are listed newest first, as
// in the graph; the result is handed back oldest first, as git replays them.
export default function RebaseEditor({ commits, branch, onto, close }) {
  const [rows, setRows] = useState(() => [...commits].reverse().map((c) => ({ ...c, action: 'pick', draft: c.message })));
  const set = (i, patch) => setRows((r) => r.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const move = (i, d) => setRows((r) => {
    const j = i + d;
    if (j < 0 || j >= r.length) return r;
    const next = [...r];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });

  const oldestFirst = [...rows].reverse();
  const firstKept = oldestFirst.find((r) => r.action !== 'drop');
  const problem = commits.some((c) => c.merge)
    ? 'This range contains merge commits; an interactive rebase would flatten them. Pick a commit after the last merge.'
    : firstKept && ['squash', 'fixup'].includes(firstKept.action)
      ? `The oldest kept commit (${short(firstKept.sha)}) has no earlier commit to squash into.`
      : rows.some((r) => r.action === 'reword' && !r.draft.trim()) ? 'A reworded commit needs a message.' : null;

  const start = () => close(oldestFirst.map((r) => ({ sha: r.sha, action: r.action, message: r.action === 'reword' ? r.draft : undefined })));

  return (
    <div className="rebase-editor">
      <h3>Interactive Rebase <span className="branch-pill from">{branch}</span> onto <span className="branch-pill">{onto}</span></h3>
      <p className="dialog-msg">Rebasing {rows.length} commit{rows.length === 1 ? '' : 's'}. Newest is at the top; squash and fixup meld a commit into the one below it.</p>
      <div className="rebase-rows">
        {rows.map((r, i) => (
          <div key={r.sha} className={`rebase-row ${r.action}`}>
            <div className="rebase-move">
              <button className="icon-btn tiny" title="Move commit up" disabled={i === 0} onClick={() => move(i, -1)}>▲</button>
              <button className="icon-btn tiny" title="Move commit down" disabled={i === rows.length - 1} onClick={() => move(i, 1)}>▼</button>
            </div>
            <select value={r.action} onChange={(e) => set(i, { action: e.target.value })} title={ACTIONS.find((a) => a[0] === r.action)[2]}>
              {ACTIONS.map(([value, label, hint]) => <option key={value} value={value} title={hint}>{label}</option>)}
            </select>
            <span className="mono rebase-sha">{short(r.sha)}</span>
            {r.action === 'reword' ? (
              <textarea className="rebase-message" rows={Math.min(6, r.draft.split('\n').length + 1)} value={r.draft} spellCheck={false}
                onChange={(e) => set(i, { draft: e.target.value })} />
            ) : (
              <span className="rebase-subject" title={r.message}>{r.subject}{r.merge && <span className="warn-text"> (merge)</span>}</span>
            )}
            <span className="muted small rebase-author">{r.author}</span>
          </div>
        ))}
      </div>
      <div className="dialog-actions">
        {problem && <span className="warn-text">{problem}</span>}
        <button onClick={() => setRows([...commits].reverse().map((c) => ({ ...c, action: 'pick', draft: c.message })))}>Reset</button>
        <button onClick={() => close(null)}>Cancel Rebase</button>
        <button className="primary" disabled={!!problem} onClick={start}>Start Rebase</button>
      </div>
    </div>
  );
}
