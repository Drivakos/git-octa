import { useEffect, useState } from 'react';
import * as api from '../../api.js';
import { Check, Row, SavedInput, SkBox, SkCheck, SkField, SkLine } from './shared.jsx';

// Preferences: the General page.

const SUBMODULES = 'Run a submodule update after checkout, pull, merge and similar actions';

// The rows that wait for the git config or the settings show placeholders
// until they arrive.
export function General({ ui, toast }) {
  const [cfg, setCfg] = useState(null);
  const [prefs, setPrefs] = useState(null);
  useEffect(() => {
    api
      .gitConfigGet()
      .then(setCfg)
      .catch(() => setCfg({}));
    api
      .settingsGet()
      .then(setPrefs)
      .catch(() => setPrefs({}));
  }, []);
  const saveConfig = (key, value) =>
    api
      .gitConfigSet(key, value)
      .then((c) => {
        setCfg(c);
        toast('Saved to your global git config', 'success');
      })
      .catch((e) => toast(e.message, 'error'));
  const g = prefs && (prefs.general ?? {});
  const saveGeneral = (patch) =>
    api
      .settingsUpdate({ general: patch })
      .then(setPrefs)
      .catch((e) => toast(e.message, 'error'));
  const commits = ui.commitLoading;
  const [initial, setInitial] = useState(String(commits.initial));
  const helpers = prefs?.credentialHelpers ?? [];
  return (
    <>
      <Row
        label="Background fetch (minutes)"
        help="In minutes, between 0 and 60 (0 disables auto-fetch). Fetches all remotes."
      >
        <input
          type="number"
          min="0"
          max="60"
          className="num"
          value={ui.autoFetch}
          onChange={(e) => ui.setAutoFetch(Math.max(0, Math.min(60, Number(e.target.value) || 0)))}
        />
      </Row>
      <Row label="Auto-Prune" help="Remove remote branches that were deleted on the remote whenever you fetch.">
        {g ? (
          <input
            type="checkbox"
            checked={g.autoPrune !== false}
            onChange={(e) => saveGeneral({ autoPrune: e.target.checked })}
            data-test="auto-prune"
          />
        ) : (
          <SkBox />
        )}
      </Row>
      <Row
        label="Check for updates automatically"
        help="Look for a new Git Octa release on GitHub at launch and then every 4 hours. Nothing downloads until you click Update in the status bar."
      >
        {g ? (
          <input
            type="checkbox"
            checked={g.checkUpdates !== false}
            onChange={(e) => saveGeneral({ checkUpdates: e.target.checked })}
            data-test="check-updates"
          />
        ) : (
          <SkBox />
        )}
      </Row>
      <Row label="Update submodules automatically">
        {g ? (
          <Check checked={!!g.updateSubmodules} onChange={(v) => saveGeneral({ updateSubmodules: v })}>
            {SUBMODULES}
          </Check>
        ) : (
          <SkCheck>{SUBMODULES}</SkCheck>
        )}
      </Row>
      <Row label="Default Pull" help="What the Pull button does.">
        <select value={ui.pullMode} onChange={(e) => ui.setPullMode(e.target.value)}>
          <option value="ff">Fetch and merge (fast-forward if possible)</option>
          <option value="ff-only">Fast-forward only</option>
          <option value="rebase">Fetch and rebase</option>
        </select>
      </Row>
      <Row
        label="Initial branch for new repositories"
        help="Sets the default branch name when initializing new repositories (init.defaultBranch in your global git config)."
      >
        {cfg ? (
          <SavedInput
            value={cfg['init.defaultBranch']}
            placeholder="master"
            spellCheck={false}
            onSave={(v) => saveConfig('init.defaultBranch', v)}
          />
        ) : (
          <SkField />
        )}
      </Row>
      <Row
        label={'Delete ".orig" files after merging'}
        help="The external merge tool otherwise leaves a .orig backup of each conflicted file."
      >
        {g ? (
          <input
            type="checkbox"
            checked={g.deleteOrig !== false}
            onChange={(e) => saveGeneral({ deleteOrig: e.target.checked })}
          />
        ) : (
          <SkBox />
        )}
      </Row>
      <Row label="Load the whole history" warn="Enabling this option may slow the graph down in large repositories.">
        <input
          type="checkbox"
          checked={commits.showAll}
          onChange={(e) => ui.setCommitLoading({ showAll: e.target.checked })}
          data-test="show-all-commits"
        />
      </Row>
      <Row
        label="Commits to load at first"
        help="Minimum 500. With lazy loading on, more commits load when you reach the oldest one in the graph."
        warn="Increasing this value may slow the graph down."
      >
        <input
          type="number"
          min="500"
          step="500"
          value={initial}
          disabled={commits.showAll}
          data-test="initial-commits"
          onChange={(e) => setInitial(e.target.value)}
          onBlur={() => {
            const n = Math.max(500, Math.round(Number(initial) || 2000));
            setInitial(String(n));
            if (n !== commits.initial) ui.setCommitLoading({ initial: n });
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </Row>
      <Row label="Load older commits while scrolling">
        <input
          type="checkbox"
          checked={commits.lazy}
          disabled={commits.showAll}
          onChange={(e) => ui.setCommitLoading({ lazy: e.target.checked })}
        />
      </Row>
      <Row
        label="Remember tabs"
        help="Reopen the repositories you had open, and their tab groups, when the app starts."
      >
        <input type="checkbox" checked={ui.rememberTabs} onChange={(e) => ui.setRememberTabs(e.target.checked)} />
      </Row>
      <Row
        label="Saved credentials"
        help={
          !prefs ? (
            <SkLine w={460} />
          ) : helpers.length ? (
            `Git Octa never stores credentials. Git's credential helper (${helpers.join(', ')}) keeps them; remove them there, e.g. with your system's keyring app.`
          ) : (
            'Git Octa never stores credentials, and git has no credential helper set, so nothing is saved.'
          )
        }
      >
        {!prefs ? (
          <SkLine w={110} h={10} />
        ) : (
          <span className="muted">{helpers.length ? helpers.join(', ') : 'Nothing stored'}</span>
        )}
      </Row>
      <Row
        label="Warn about conflicts with the target branch"
        help="Unchecking this turns conflict detection off for all repositories. You can turn it off for one repository in its Conflict Warnings preferences."
      >
        <input
          type="checkbox"
          checked={ui.conflictDetection}
          onChange={(e) => ui.setConflictDetection(e.target.checked)}
        />
      </Row>
    </>
  );
}
