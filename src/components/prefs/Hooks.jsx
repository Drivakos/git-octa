import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import { Row, SavedInput, box, useRepoSettings } from './shared.jsx';

// Preferences: the Hooks page.

// The Git Hooks page: where this repository's hooks live.
export function Hooks({ repo, toast }) {
  const [s, save] = useRepoSettings(repo, toast);
  const [info, setInfo] = useState(null);
  const load = () =>
    api
      .git('hooksInfo')
      .then(setInfo)
      .catch((e) => toast(e.message, 'error'));
  useEffect(() => {
    load();
  }, [repo.path]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s || !info) return null;
  const setPath = (dir) =>
    api
      .git('setHooksPath', dir)
      .then(load)
      .then(() => toast(dir ? `Hooks now run from ${dir}` : 'Hooks run from the default folder', 'success'))
      .catch((e) => toast(e.message, 'error'));
  const browse = async () => {
    try {
      const dir = await api.chooseFolder('Choose the Git hooks folder', info.dir);
      if (dir) setPath(dir);
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  return (
    <>
      <p className="pref-intro">
        Git hooks are scripts git runs at points such as committing or pushing (pre-commit, commit-msg, pre-push…).
      </p>
      <Row
        label="Hooks folder"
        help={`The directory that Git hooks will use for this repository and its linked worktrees (core.hooksPath). Empty: ${info.dir}`}
      >
        <div className="input-row">
          <SavedInput
            value={info.configured}
            placeholder={info.dir}
            spellCheck={false}
            onSave={setPath}
            data-test="hooks-path"
          />
          <button className="btn-outline" onClick={browse}>
            Browse
          </button>
        </div>
      </Row>
      <Row label="Hooks that will run">
        <div className="pref-value" data-test="hooks-list">
          {info.hooks.length ? (
            info.hooks.join(', ')
          ) : (
            <span className="muted">None (only executable files without .sample count)</span>
          )}
        </div>
      </Row>
      <Row
        label={
          <>
            Commit without running hooks <span className="nowrap">(--no-verify)</span>
          </>
        }
      >
        {box(s.skipHooks, (v) => save({ skipHooks: v }), 'hooks-skip')}
      </Row>
    </>
  );
}
