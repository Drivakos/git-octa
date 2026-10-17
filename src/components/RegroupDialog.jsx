import { useMemo, useState } from 'react';
import Icon from '../icons.jsx';

const SUMMARY_LIMIT = 72;

// What a whole-file unit is, from its git header.
const wholeKind = (text) =>
  /^new file mode/m.test(text)
    ? 'new file'
    : /^deleted file mode/m.test(text)
      ? 'deleted'
      : /^rename from/m.test(text)
        ? 'renamed'
        : /^copy from/m.test(text)
          ? 'copied'
          : /^GIT binary patch|^Binary files/m.test(text)
            ? 'binary'
            : 'mode change';
// The lines worth showing: from the first hunk on, without git's header.
const shownLines = (text) => {
  const at = text.search(/^@@ /m);
  return at === -1 ? [] : text.slice(at).trimEnd().split('\n');
};

const fromAi = (commits) => commits.map((c, i) => ({ key: `c${i}`, summary: c.summary, body: c.body, units: c.units }));

// One change unit: its file, size and (on demand) the hunk itself.
function UnitList({ ids, units }) {
  const [open, setOpen] = useState(() => new Set());
  const toggle = (id) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  return (
    <div className="regroup-units">
      {ids
        .map((id) => units.get(id))
        .sort((a, b) => a.id - b.id)
        .map((u) => (
          <div key={u.id}>
            <button
              className="regroup-unit"
              onClick={() => toggle(u.id)}
              title={open.has(u.id) ? 'Hide the change' : 'Show the change'}
            >
              <Icon name="caret" size={10} className={open.has(u.id) ? '' : 'rot-90'} />
              <span className="regroup-file">{u.file}</span>
              {u.whole && <span className="muted small">{wholeKind(u.text)}</span>}
              <span className="regroup-stat">
                <span className="add-text">+{u.added}</span> <span className="del-text">−{u.removed}</span>
              </span>
            </button>
            {open.has(u.id) && (
              <pre className="regroup-hunk">
                {shownLines(u.text).map((l, i) => (
                  <div key={i} className={l.startsWith('@@') ? 'hh' : l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : ''}>
                    {l || ' '}
                  </div>
                ))}
                {!shownLines(u.text).length && <div className="hh">{wholeKind(u.text)}, no text changes to show</div>}
              </pre>
            )}
          </div>
        ))}
    </div>
  );
}

// The regroup dialog: the AI's proposed commits for the selected
// commits' changes. Newest is at the top, as in the graph; reorder, squash
// into the commit below, or edit messages, then Create commits. The result
// is handed back oldest first, as { message, units }.
export default function RegroupDialog({ result, close }) {
  const { plan, commits, leftOver, model } = result;
  const units = useMemo(() => new Map(plan.units.map((u) => [u.id, u])), [plan]);
  const files = new Set(plan.units.map((u) => u.file)).size;
  const [rows, setRows] = useState(() => fromAi(commits).reverse());
  const [edited, setEdited] = useState(false);
  const change = (fn) => {
    setRows(fn);
    setEdited(true);
  };

  const set = (i, patch) => change((r) => r.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const move = (i, d) =>
    change((r) => {
      const j = i + d;
      if (j < 0 || j >= r.length) return r;
      const next = [...r];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  // Meld a commit into the older one below it, keeping both messages.
  const squash = (i) =>
    change((r) => {
      const newer = r[i];
      const older = r[i + 1];
      const body = [older.body.trim(), [newer.summary.trim(), newer.body.trim()].filter(Boolean).join('\n\n')]
        .filter(Boolean)
        .join('\n\n');
      return [...r.slice(0, i), { ...older, body, units: [...older.units, ...newer.units] }, ...r.slice(i + 2)];
    });

  const n = plan.messages.length;
  const problem = rows.some((r) => !r.summary.trim()) ? 'Every commit needs a summary.' : null;
  const create = () =>
    close(
      [...rows].reverse().map((r) => ({
        message: [r.summary.trim(), r.body.trim()].filter(Boolean).join('\n\n'),
        units: r.units,
      })),
    );

  return (
    <div className="regroup">
      <h3>
        <Icon name="sparkles" size={16} /> Regroup {n === 1 ? 'commit' : `${n} commits`} with AI
      </h3>
      <p className="dialog-msg">
        {plan.units.length} change{plan.units.length === 1 ? '' : 's'} in {files} file{files === 1 ? '' : 's'},
        regrouped by {model} into {rows.length} commit{rows.length === 1 ? '' : 's'}. Newest is at the top. Nothing
        changes until you create the commits, and Undo reverts it.
      </p>
      {leftOver > 0 && (
        <p className="warn-text regroup-note">
          The AI left {leftOver} change{leftOver === 1 ? '' : 's'} out; {leftOver === 1 ? 'it was' : 'they were'} added
          to the newest commit.
        </p>
      )}
      <div className="regroup-rows">
        {rows.map((r, i) => (
          <div key={r.key} className="regroup-row">
            <div className="regroup-side">
              <span className="regroup-num">{rows.length - i}</span>
              <button className="icon-btn tiny" title="Move commit up" disabled={i === 0} onClick={() => move(i, -1)}>
                ▲
              </button>
              <button
                className="icon-btn tiny"
                title="Move commit down"
                disabled={i === rows.length - 1}
                onClick={() => move(i, 1)}
              >
                ▼
              </button>
            </div>
            <div className="regroup-main">
              <div className="regroup-summary">
                <input
                  value={r.summary}
                  spellCheck={false}
                  placeholder="Commit summary"
                  onChange={(e) => set(i, { summary: e.target.value })}
                />
                <span className={`summary-count ${r.summary.length > SUMMARY_LIMIT ? 'over' : ''}`}>
                  {SUMMARY_LIMIT - r.summary.length}
                </span>
                <button
                  className="btn-small"
                  disabled={i === rows.length - 1}
                  title="Meld this commit into the one below it"
                  onClick={() => squash(i)}
                >
                  Squash
                </button>
              </div>
              <textarea
                rows={Math.min(6, Math.max(2, r.body.split('\n').length))}
                value={r.body}
                spellCheck={false}
                placeholder="Description"
                onChange={(e) => set(i, { body: e.target.value })}
              />
              <UnitList ids={r.units} units={units} />
            </div>
          </div>
        ))}
      </div>
      <div className="dialog-actions">
        {problem && <span className="warn-text">{problem}</span>}
        <button
          disabled={!edited}
          onClick={() => {
            setRows(fromAi(commits).reverse());
            setEdited(false);
          }}
        >
          Reset
        </button>
        <button onClick={() => close(null)}>Cancel</button>
        <button className="primary" disabled={!!problem} onClick={create}>
          Create {rows.length === 1 ? 'commit' : `${rows.length} commits`}
        </button>
      </div>
    </div>
  );
}
