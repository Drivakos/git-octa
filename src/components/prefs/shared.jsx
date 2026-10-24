import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import Icon from '../../icons.jsx';
import { Bar } from '../Loading.jsx';

// Preferences: the rows, inputs and helpers every page uses.

// Every word of the query appears in the text.
export const matchesQuery = (text, words) => {
  const t = text.toLowerCase();
  return words.every((w) => t.includes(w));
};

export function Row({ label, help, warn, children, wide }) {
  return (
    <div className={`pref-row ${wide ? 'wide' : ''}`}>
      {label != null && <div className="pref-label">{label}</div>}
      <div className="pref-control">
        {children}
        {help && <div className="pref-help">{help}</div>}
        {warn && (
          <div className="pref-warn">
            <Icon name="warning" size={13} /> {warn}
          </div>
        )}
      </div>
    </div>
  );
}

export const Check = ({ checked, onChange, children }) => (
  <label className="check">
    <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} /> {children}
  </label>
);

// A bare checkbox in the control column.
export const box = (checked, onChange, test) => (
  <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} data-test={test} />
);

// A text box that saves when it loses focus (or on Enter).
export function SavedInput({ value, onSave, multiline, ...rest }) {
  const [v, setV] = useState(value ?? '');
  useEffect(() => setV(value ?? ''), [value]);
  const commit = () => {
    if ((value ?? '') !== v) onSave(v);
  };
  return multiline ? (
    <textarea {...rest} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} />
  ) : (
    <input
      {...rest}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}

// The pieces of a page's skeleton (its rows, with these where the values go),
// each the size of the control it stands in for.
// A text box or dropdown; `grow` fills an .input-row like the real one.
export const SkField = ({ w = 300, h = 34, grow, style }) => (
  <Bar
    w={grow ? undefined : w}
    h={h}
    style={{ borderRadius: 'var(--radius)', ...(grow ? { flex: 1 } : {}), ...style }}
  />
);
// How tall a textarea of `rows` rows is.
export const textareaHeight = (rows) => rows * 16.8 + 14;
// A checkbox, laid out like one (.sk-box shares the checkbox rules).
export const SkBox = () => <Bar w={13} h={13} className="sk-box" style={{ borderRadius: 3 }} />;
// A small outlined button; beside a text box it is as tall as the box.
// `pill` for the rounded ones.
export const SkButton = ({ w = 64, h = 23, pill }) => <Bar w={w} h={h} style={{ borderRadius: pill ? 12 : 3 }} />;
// A line of text: help under a control, a value, a path.
// `end` right-aligns it, for a label that depends on the settings.
export const SkLine = ({ w = 300, h = 9, end }) => (
  <span className="sk-flow" style={end ? { justifyContent: 'flex-end' } : undefined}>
    <Bar w={w} h={h} />
  </span>
);
// A labelled checkbox (.check) whose label is fixed text.
export const SkCheck = ({ small, children }) => (
  <div className={small ? 'check small' : 'check'}>
    <Bar w={13} h={13} className="sk-check-box" style={{ borderRadius: 3 }} /> {children}
  </div>
);

export const initials = (name) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?';

// Repository settings pages share these: settings.json's per-repo entry.
export function useRepoSettings(repo, toast) {
  const [s, setS] = useState(null);
  useEffect(() => {
    api
      .repoSettings(repo.path)
      .then(setS)
      .catch(() => setS({}));
  }, [repo.path]);
  const save = (patch) =>
    api
      .setRepoSettings({ ...s, ...patch }, repo.path)
      .then((v) => {
        setS(v);
        toast('Saved', 'success');
      })
      .catch((e) => toast(e.message, 'error'));
  return [s, save];
}
