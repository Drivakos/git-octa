import { useEffect, useRef, useState } from 'react';
import * as api from '../../api.js';
import Icon from '../../icons.jsx';
import { Row, SavedInput, initials } from './shared.jsx';

// Preferences: the Profiles page.

// Profiles: author identities to switch between. The active one
// is written to the global .gitconfig unless that is turned off, in which
// case only Git Octa's own commits use it.
export function Profiles({ toast, onChange }) {
  const [p, setP] = useState(null);
  const [editing, setEditing] = useState(null);
  // Each change builds on the one before it, even before that one is saved.
  const latest = useRef(null);
  useEffect(() => {
    api
      .profilesGet()
      .then((v) => {
        latest.current = v;
        setP(v);
      })
      .catch((e) => toast(e.message, 'error'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!p) return null;
  const save = (next, message = 'Saved') => {
    latest.current = next;
    return api
      .profilesSave(next)
      .then((v) => {
        if (latest.current === next) latest.current = v;
        setP(v);
        onChange();
        toast(message, 'success');
        return v;
      })
      .catch((e) => {
        toast(e.message, 'error');
        return null;
      });
  };
  const update = (id, patch) =>
    save({ ...latest.current, list: latest.current.list.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const add = async () => {
    const v = await save(
      { ...p, list: [...p.list, { id: '', name: `Profile ${p.list.length + 1}`, authorName: '', authorEmail: '' }] },
      'Profile added',
    );
    if (v) setEditing(v.list[v.list.length - 1].id);
  };
  const remove = (x) => save({ ...p, list: p.list.filter((y) => y.id !== x.id) }, `Deleted ${x.name}`);
  return (
    <>
      <p className="pref-intro">
        Profiles keep separate author identities, e.g. for work and personal projects. Switch between them here; a
        repository's own config still overrides the profile.
      </p>
      <div className="profiles-box">
        <h3>My Profiles</h3>
        <label className="check">
          <input
            type="checkbox"
            checked={p.syncGitconfig !== false}
            onChange={(e) => save({ ...p, syncGitconfig: e.target.checked })}
            data-test="sync-gitconfig"
          />
          Keep my .gitconfig updated with my Git Octa profile
        </label>
        <div className="pref-help">
          When checked, switching profiles updates your global .gitconfig with the profile's author name and email. When
          unchecked, only Git Octa's commits use them.
        </div>
      </div>
      <div className="profile-table">
        <div className="profile-head">
          <span>Profile Name</span>
          <span>Author Name</span>
          <span>Author Email</span>
          <span />
        </div>
        {p.list.map((x) => (
          <div key={x.id} className={`profile-item ${x.id === p.active ? 'active' : ''}`} data-test="profile-row">
            <div className="profile-row">
              <span className="profile-name">
                {x.id === p.active && (
                  <span className="profile-check" title="Current profile">
                    <Icon name="check" size={10} />
                  </span>
                )}
                <span className="pref-avatar">{initials(x.name)}</span> {x.name}
              </span>
              <span className="muted">{x.authorName || '—'}</span>
              <span className="muted">{x.authorEmail || '—'}</span>
              <span className="profile-actions">
                {x.id !== p.active && (
                  <button className="btn-outline" onClick={() => save({ ...p, active: x.id }, `Switched to ${x.name}`)}>
                    Switch
                  </button>
                )}
                <button className="btn-outline" onClick={() => setEditing(editing === x.id ? null : x.id)}>
                  {editing === x.id ? 'Done' : 'Edit'}
                </button>
                {p.list.length > 1 && (
                  <button className="btn-outline red" onClick={() => remove(x)} title="Delete profile">
                    Delete
                  </button>
                )}
              </span>
            </div>
            {editing === x.id && (
              <div className="profile-edit">
                <Row label="Profile Name">
                  <SavedInput
                    value={x.name}
                    spellCheck={false}
                    onSave={(v) => update(x.id, { name: v })}
                    data-test="profile-name"
                  />
                </Row>
                <Row label="Author Name">
                  <SavedInput
                    value={x.authorName}
                    placeholder="Ada Lovelace"
                    spellCheck={false}
                    onSave={(v) => update(x.id, { authorName: v })}
                    data-test="profile-author"
                  />
                </Row>
                <Row label="Author Email">
                  <SavedInput
                    value={x.authorEmail}
                    placeholder="ada@example.com"
                    spellCheck={false}
                    onSave={(v) => update(x.id, { authorEmail: v })}
                    data-test="profile-email"
                  />
                </Row>
              </div>
            )}
          </div>
        ))}
      </div>
      <button className="btn-outline" onClick={add} data-test="add-profile">
        <Icon name="plus" size={13} /> Add Profile
      </button>
    </>
  );
}
