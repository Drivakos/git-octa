import { useEffect, useState } from 'react';
import { Row } from './shared.jsx';

// Preferences: the Gitflow page.

// The Gitflow page: the branch names and prefixes, saved with
// Initialize Gitflow (or Update once it is set up).
export function Gitflow({ gitflow, act, repo }) {
  const init = gitflow?.initialized;
  const fresh = () => ({
    master: gitflow?.master || 'main',
    develop: gitflow?.develop || 'develop',
    feature: gitflow?.prefix?.feature ?? 'feature/',
    release: gitflow?.prefix?.release ?? 'release/',
    hotfix: gitflow?.prefix?.hotfix ?? 'hotfix/',
    support: gitflow?.prefix?.support ?? 'support/',
    versionTag: gitflow?.versionTag ?? '',
  });
  const [f, setF] = useState(fresh);
  useEffect(() => setF(fresh()), [repo.path, init, gitflow?.master, gitflow?.develop]); // eslint-disable-line react-hooks/exhaustive-deps
  const field = (key, label) => (
    <Row label={label}>
      <input
        value={f[key]}
        spellCheck={false}
        onChange={(e) => setF((v) => ({ ...v, [key]: e.target.value }))}
        data-test={`gitflow-${key}`}
      />
    </Row>
  );
  const save = () =>
    act.gitflowSave({
      master: f.master.trim(),
      develop: f.develop.trim(),
      versionTag: f.versionTag.trim(),
      prefix: {
        feature: f.feature.trim(),
        release: f.release.trim(),
        hotfix: f.hotfix.trim(),
        support: f.support.trim(),
      },
    });
  return (
    <>
      <h3 className="pref-sub">Branches</h3>
      {field('master', 'Main/Master')}
      {field('develop', 'Develop')}
      <h3 className="pref-sub">Prefixes</h3>
      {field('feature', 'Feature')}
      {field('release', 'Release')}
      {field('hotfix', 'Hotfix')}
      {field('support', 'Support')}
      {field('versionTag', 'Version Tag')}
      <Row
        label=""
        help={
          init
            ? 'Gitflow only recognises branches named with these prefixes. Branches you already have with other prefixes drop out of it.'
            : null
        }
      >
        <button
          className="btn-outline green"
          disabled={!f.master.trim() || !f.develop.trim()}
          onClick={save}
          data-test="gitflow-save"
        >
          {init ? 'Save Gitflow Settings' : 'Initialize Gitflow'}
        </button>
      </Row>
    </>
  );
}
