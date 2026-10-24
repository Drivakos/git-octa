import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import { Spinner } from '../Loading.jsx';
import { Check, Row, SavedInput } from './shared.jsx';

// Preferences: the Conflicts page.

const RULE_EXAMPLES = [
  ['origin/main', 'only main on origin'],
  ['origin/**', 'every branch on origin'],
  ['origin/release/**', 'branches on origin that start with release/'],
  ['!origin/abc', 'leave out abc on origin'],
  ['refs/heads/develop', 'a local branch, by its full name'],
];

export function Conflicts({ repo, ui, toast, setSection }) {
  const [s, setS] = useState(null);
  const [found, setFound] = useState(undefined);
  useEffect(() => {
    api
      .repoSettings(repo.path)
      .then(setS)
      .catch(() => setS({}));
  }, [repo.path]);
  const conf = s?.conflict ?? {};
  const rulesKey = (conf.rules ?? []).join('\n');
  // Show which target branch the current rules pick.
  useEffect(() => {
    if (!s) return;
    let live = true;
    setFound(undefined);
    // A check for the previous rules can finish after this one; drop it.
    api
      .git('conflictCheck', rulesKey ? rulesKey.split('\n') : [])
      .then((r) => live && setFound(r))
      .catch((e) => live && setFound({ error: e.message }));
    return () => {
      live = false;
    };
  }, [s, rulesKey]);
  if (!s) return null;
  const save = (patch) =>
    api
      .setRepoSettings({ ...s, conflict: { ...conf, ...patch } }, repo.path)
      .then((v) => {
        setS(v);
        toast('Saved', 'success');
      })
      .catch((e) => toast(e.message, 'error'));
  const saveRules = (text) =>
    save({
      rules: text
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    });
  return (
    <>
      <p className="pref-intro">
        Git Octa compares your branch with the branch it started from (its target) and warns in the toolbar when merging
        them would conflict, so you can rebase or merge early. The check runs in memory and never touches your files.
      </p>
      <Row
        label="Warn about conflicts"
        warn={!ui.conflictDetection ? 'Turned off for all repositories in General preferences.' : null}
      >
        <Check checked={conf.enabled !== false} onChange={(v) => save({ enabled: v })}>
          Warn about conflicts in {repo.name}
        </Check>
        {!ui.conflictDetection && (
          <button className="link" onClick={() => setSection('general')}>
            Open General preferences
          </button>
        )}
      </Row>
      <Row
        label="Target branches"
        wide
        help="One rule per line. A branch is a possible target if it matches a rule and no rule starting with ! excludes it. Short names are remote branches. Leave empty to consider every remote branch (or every local branch when there are no remotes). A branch with no other target, like main, is compared with its upstream, so you hear about a pull that would conflict."
      >
        <SavedInput
          multiline
          rows={4}
          value={rulesKey}
          placeholder="origin/main"
          spellCheck={false}
          className="mono"
          onSave={saveRules}
        />
        <ul className="rule-examples">
          {RULE_EXAMPLES.map(([pattern, what]) => (
            <li key={pattern}>
              <code>{pattern}</code> {what}
            </li>
          ))}
        </ul>
      </Row>
      <Row label="Current target">
        {found === undefined ? (
          <Spinner />
        ) : found.error ? (
          <span className="error-text">{found.error}</span>
        ) : !found.branch ? (
          <span className="muted">No branch is checked out.</span>
        ) : found.base ? (
          <span>
            <span className="branch-pill">{found.branch}</span> merges into{' '}
            <span className="branch-pill from">{found.base.name}</span>
            {found.conflicts?.length ? (
              <span className="warn-text">
                {' '}
                · {found.conflicts.length} conflicting file{found.conflicts.length === 1 ? '' : 's'}
              </span>
            ) : (
              <span className="ok-text"> · no conflicts</span>
            )}
          </span>
        ) : (
          <span className="muted">No branch matches these rules.</span>
        )}
      </Row>
    </>
  );
}
