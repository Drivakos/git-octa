import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import Icon from '../../icons.jsx';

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
