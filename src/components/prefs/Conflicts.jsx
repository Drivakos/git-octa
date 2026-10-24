import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import { Bar, Shape } from '../Loading.jsx';
import { Check, Row, SavedInput, SkCheck, SkField, textareaHeight } from './shared.jsx';

// Preferences: the Conflicts page.

const RULE_EXAMPLES = [
  ['origin/main', 'only main on origin'],
  ['origin/**', 'every branch on origin'],
  ['origin/release/**', 'branches on origin that start with release/'],
  ['!origin/abc', 'leave out abc on origin'],
  ['refs/heads/develop', 'a local branch, by its full name'],
];

const Intro = () => (
  <p className="pref-intro">
    Git Octa compares your branch with the branch it started from (its target) and warns in the toolbar when merging
    them would conflict, so you can rebase or merge early. The check runs in memory and never touches your files.
  </p>
);
const TARGETS_HELP =
  'One rule per line. A branch is a possible target if it matches a rule and no rule starting with ! excludes it. Short names are remote branches. Leave empty to consider every remote branch (or every local branch when there are no remotes). A branch with no other target, like main, is compared with its upstream, so you hear about a pull that would conflict.';
const RuleExamples = () => (
  <ul className="rule-examples">
    {RULE_EXAMPLES.map(([pattern, what]) => (
      <li key={pattern}>
        <code>{pattern}</code> {what}
      </li>
    ))}
  </ul>
);
// "Current target" while it is worked out: branch, "merges into", target.
const TargetSkeleton = () => (
  <Shape className="sk-flow" style={{ paddingTop: 8 }} label="Finding the target branch">
    <Bar w={90} h={14} />
    <Bar w={70} h={10} />
    <Bar w={90} h={14} />
  </Shape>
);
const generalOff = 'Turned off for all repositories in General preferences.';

const ConflictsSkeleton = ({ repo, ui }) => (
  <Shape label="Loading the conflict warnings">
    <Intro />
    <Row label="Warn about conflicts" warn={!ui.conflictDetection ? generalOff : null}>
      <SkCheck>Warn about conflicts in {repo.name}</SkCheck>
    </Row>
    <Row label="Target branches" wide help={TARGETS_HELP}>
      <SkField w="100%" h={textareaHeight(4)} style={{ maxWidth: 640 }} />
      <RuleExamples />
    </Row>
    <Row label="Current target">
      <TargetSkeleton />
    </Row>
  </Shape>
);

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
  if (!s) return <ConflictsSkeleton repo={repo} ui={ui} />;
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
      <Intro />
      <Row label="Warn about conflicts" warn={!ui.conflictDetection ? generalOff : null}>
        <Check checked={conf.enabled !== false} onChange={(v) => save({ enabled: v })}>
          Warn about conflicts in {repo.name}
        </Check>
        {!ui.conflictDetection && (
          <button className="link" onClick={() => setSection('general')}>
            Open General preferences
          </button>
        )}
      </Row>
      <Row label="Target branches" wide help={TARGETS_HELP}>
        <SavedInput
          multiline
          rows={4}
          value={rulesKey}
          placeholder="origin/main"
          spellCheck={false}
          className="mono"
          onSave={saveRules}
        />
        <RuleExamples />
      </Row>
      <Row label="Current target">
        {found === undefined ? (
          <TargetSkeleton />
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
