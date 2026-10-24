import RegroupDialog from '../components/RegroupDialog.jsx';
import SigningDialog from '../components/SigningDialog.jsx';
import * as api from '../api.js';
import { planMove, planRebase } from '../multi.js';
import { short } from '../util.js';

const sameHead = (a, b) => a.sha === b.sha && a.branch === b.branch;

// Commits: commit, reword, undo / redo, cherry-pick, revert, reset, AI messages.
export default function commitActions(ctx) {
  const {
    act,
    bumpHistory,
    cur,
    data,
    dialogs,
    headNow,
    history,
    moveInverse,
    run,
    selectSha,
    setBusy,
    setDiff,
    setEditRequest,
    setPrefs,
    setSelection,
    status,
    toast,
    undoable,
  } = ctx;
  return {
    undo: async () => {
      const h = history();
      const e = h.undo[h.undo.length - 1];
      if (!e) return;
      if (!sameHead(await headNow(), e.after)) {
        h.undo.pop();
        bumpHistory();
        toast(`Can't undo ${e.label}: the repository has changed since.`, 'error');
        return;
      }
      if (await run(`Undoing ${e.label}…`, e.undo, `Undid ${e.label}`)) {
        h.undo.pop();
        h.redo.push(e);
        bumpHistory();
      }
    },
    redo: async () => {
      const h = history();
      const e = h.redo[h.redo.length - 1];
      if (!e) return;
      if (!sameHead(await headNow(), e.before)) {
        h.redo.pop();
        bumpHistory();
        toast(`Can't redo ${e.label}: the repository has changed since.`, 'error');
        return;
      }
      if (await run(`Redoing ${e.label}…`, e.redo, `Redid ${e.label}`)) {
        h.redo.pop();
        h.undo.push(e);
        bumpHistory();
      }
    },
    // AI with the user's own key. Checks the setup first and
    // asks once before any code is sent to the provider.
    aiReady: async () => {
      let info;
      try {
        info = await api.settingsGet();
      } catch (e) {
        toast(e.message, 'error');
        return false;
      }
      const { ai, providers, keys } = info;
      const provider = providers[ai.provider];
      const openAiPrefs = async (title, message) => {
        if (await dialogs.confirm({ title, message, confirmLabel: 'Open Preferences' })) setPrefs('ai');
        return false;
      };
      if (!ai.enabled) return openAiPrefs('AI is turned off', 'Turn on AI features in Preferences > AI.');
      if (!keys[ai.provider] && !provider.optionalKey)
        return openAiPrefs(
          'No API key set',
          `Add your ${provider.label} API key in Preferences > AI to use this feature.`,
        );
      if (!provider.baseUrl && !ai.providers[ai.provider]?.baseUrl)
        return openAiPrefs('No URL set', `Set the ${provider.label} URL in Preferences > AI.`);
      if (!ai.consent) {
        const ok = await dialogs.confirm({
          title: 'Send code to an AI provider?',
          message: `To write the message, Git Octa sends the diff, the branch name and recent commit messages to ${provider.label} using your API key.\n\nAllow this? You can change it later in Preferences > AI.`,
          confirmLabel: 'Allow',
        });
        if (!ok) return false;
        await api.settingsUpdate({ ai: { consent: true } });
      }
      return true;
    },
    aiCommitMessage: async (amend) => {
      if (!(await act.aiReady())) return null;
      try {
        const r = await api.aiCommitMessage(amend);
        if (r.truncated) toast('The diff was too large for the model, so only its start was sent.', 'info');
        return r;
      } catch (e) {
        toast(`AI: ${e.message}`, 'error');
        return null;
      }
    },
    createPatch: async (c) => {
      try {
        const text = await api.git('formatPatch', c.sha);
        const where = await api.savePatch(text, `${short(c.sha)}-${c.subject.slice(0, 40)}.patch`);
        if (where) toast(`Saved patch to ${where}`, 'success');
      } catch (e) {
        toast(e.message, 'error');
      }
    },
    editMessage: (sha = status?.oid) => {
      if (!sha) return;
      setDiff(null);
      selectSha(sha);
      setEditRequest(Date.now());
    },
    signing: async () => {
      const initial = data?.signing ?? (await api.git('signingConfig'));
      const copyKey = async () => {
        try {
          await api.copy(await api.git('publicKey'));
          toast('Public key copied to clipboard', 'success');
        } catch (e) {
          toast(e.message, 'error');
        }
      };
      const r = await dialogs.custom(({ close }) => <SigningDialog initial={initial} close={close} onCopy={copyKey} />);
      if (r)
        run(
          'Saving signing settings…',
          () => api.git('setSigningConfig', r.values, r.global),
          `Saved commit signing settings${r.global ? '' : ' for this repository'}`,
        );
    },
    // Ask whether to commit the cherry-picked / reverted changes.
    cherryPick: async (c) => {
      const how = await dialogs.choose({
        title: 'Cherry pick commit',
        message: `Apply ${short(c.sha)} "${c.subject}" onto ${status?.branch ?? 'HEAD'}. Do you want to immediately commit the cherry picked changes?`,
        choices: [
          { label: 'No, stage them', value: 'stage' },
          { label: 'Yes, commit', value: 'commit', primary: true },
        ],
      });
      if (how)
        undoable(
          `cherry-pick ${short(c.sha)}`,
          'Cherry-picking…',
          () => api.git('cherryPick', c.sha, c.parents.length > 1, how === 'stage'),
          (r) =>
            r?.empty
              ? {
                  text: `Nothing to cherry-pick: ${status?.branch ?? 'HEAD'} already has the changes from ${short(c.sha)}`,
                  kind: 'info',
                }
              : how === 'stage'
                ? `Staged the changes from ${short(c.sha)}`
                : `Cherry-picked ${short(c.sha)}`,
          moveInverse,
        );
    },
    revert: async (c) => {
      const how = await dialogs.choose({
        title: 'Revert commit',
        message: `Undo the changes made by ${short(c.sha)} "${c.subject}". Do you want to immediately commit the reverted changes?`,
        choices: [
          { label: 'No, stage them', value: 'stage' },
          { label: 'Yes, commit', value: 'commit', primary: true },
        ],
      });
      if (how)
        undoable(
          `revert ${short(c.sha)}`,
          'Reverting…',
          () => api.git('revert', c.sha, c.parents.length > 1, how === 'stage'),
          how === 'stage' ? `Staged the revert of ${short(c.sha)}` : `Reverted ${short(c.sha)}`,
          moveInverse,
        );
    },
    // Several selected commits (newest first, as in the graph).
    cherryPickMany: async (commits) => {
      if (commits.some((c) => c.parents.length > 1)) {
        toast('The selection contains merge commits; cherry pick those one at a time.', 'error');
        return;
      }
      const how = await dialogs.choose({
        title: `Cherry pick ${commits.length} commits`,
        message: `Apply ${commits.length} commits onto ${status?.branch ?? 'HEAD'}, oldest first. Do you want to immediately commit the cherry picked changes?`,
        choices: [
          { label: 'No, stage them', value: 'stage' },
          { label: 'Yes, commit', value: 'commit', primary: true },
        ],
      });
      if (how)
        undoable(
          `cherry-pick ${commits.length} commits`,
          'Cherry-picking…',
          () =>
            api.git(
              'cherryPickMany',
              [...commits].reverse().map((c) => c.sha),
              how === 'stage',
            ),
          how === 'stage'
            ? `Staged the changes from ${commits.length} commits`
            : `Cherry-picked ${commits.length} commits`,
          moveInverse,
        );
    },
    revertMany: async (commits) => {
      if (commits.some((c) => c.parents.length > 1)) {
        toast('The selection contains merge commits; revert those one at a time.', 'error');
        return;
      }
      const how = await dialogs.choose({
        title: `Revert ${commits.length} commits`,
        message: `Undo the changes made by ${commits.length} commits, newest first. Do you want to immediately commit the reverted changes?`,
        choices: [
          { label: 'No, stage them', value: 'stage' },
          { label: 'Yes, commit', value: 'commit', primary: true },
        ],
      });
      if (how)
        undoable(
          `revert ${commits.length} commits`,
          'Reverting…',
          () =>
            api.git(
              'revertMany',
              commits.map((c) => c.sha),
              how === 'stage',
            ),
          how === 'stage' ? `Staged the revert of ${commits.length} commits` : `Reverted ${commits.length} commits`,
          moveInverse,
        );
    },
    // Squash or drop the selected commits with an interactive rebase.
    rebaseSelection: async (commits, action) => {
      const oldest = commits[commits.length - 1];
      if (!oldest.parents.length) {
        toast("The repository's first commit can't be squashed or dropped.", 'error');
        return;
      }
      const base = oldest.parents[0];
      let steps;
      try {
        steps = planRebase(await api.git('rebaseCommits', base), new Set(commits.map((c) => c.sha)), action);
      } catch (e) {
        toast(e.message, 'error');
        return;
      }
      const n = commits.length;
      const ok = await dialogs.confirm({
        title: action === 'squash' ? `Squash ${n} commits` : `Drop ${n} commits`,
        message:
          action === 'squash'
            ? `Combine ${n} commits into one, keeping all their messages? This rewrites the history of ${cur}.`
            : `Remove ${n} commits and their changes from ${cur}? This rewrites its history.`,
        confirmLabel: action === 'squash' ? 'Squash' : 'Drop',
        danger: action === 'drop',
      });
      if (
        ok &&
        (await run(
          action === 'squash' ? 'Squashing…' : 'Dropping…',
          () => api.git('rebaseInteractive', base, steps),
          action === 'squash' ? `Squashed ${n} commits` : `Dropped ${n} commits`,
        ))
      ) {
        setSelection({ type: 'wip' });
      }
    },
    // "Move {0} commits up / down" past the neighbouring commit.
    moveCommits: async (commits, direction) => {
      const oldest = commits[commits.length - 1];
      // Moving down replays from below the commit under the selection.
      const under = direction === 'down' ? data?.log.find((c) => c.sha === oldest.parents[0]) : oldest;
      const base = under?.parents[0];
      if (!base) {
        toast(
          direction === 'down'
            ? 'There is no older commit on the branch to move the selection below.'
            : "The repository's first commit can't be moved.",
          'error',
        );
        return;
      }
      try {
        const steps = planMove(await api.git('rebaseCommits', base), new Set(commits.map((c) => c.sha)), direction);
        const n = commits.length;
        if (
          await run(
            `Moving ${n} commit${n > 1 ? 's' : ''}…`,
            () => api.git('rebaseInteractive', base, steps),
            `Moved ${n} commit${n > 1 ? 's' : ''} ${direction}`,
          )
        )
          setSelection({ type: 'wip' });
      } catch (e) {
        toast(e.message, 'error');
      }
    },
    createPatches: async (commits) => {
      try {
        const text = await api.git(
          'formatPatches',
          [...commits].reverse().map((c) => c.sha),
        );
        const where = await api.savePatch(text, `${commits.length}-commits.patch`);
        if (where) toast(`Saved patch to ${where}`, 'success');
      } catch (e) {
        toast(e.message, 'error');
      }
    },
    reset: async (sha, mode) => {
      const messages = {
        soft: 'Keep all changes staged.',
        mixed: 'Keep all changes, unstaged.',
        hard: 'Discard all uncommitted changes. Commits after this one can be restored with Undo.',
      };
      const ok = await dialogs.confirm({
        title: `Reset ${status?.branch ?? 'HEAD'} to ${short(sha)} (${mode})`,
        message: messages[mode],
        confirmLabel: `Reset ${mode}`,
        danger: mode === 'hard',
      });
      if (ok) {
        undoable(
          `reset to ${short(sha)}`,
          'Resetting…',
          () => api.git('reset', sha, mode),
          `Reset to ${short(sha)}`,
          (before, after) =>
            before.sha
              ? { undo: () => api.git('reset', before.sha, mode), redo: () => api.git('reset', after.sha, mode) }
              : null,
        );
      }
    },
    commit: async (message, amend, push, noVerify, sign) => {
      // A commit that finishes a merge, cherry-pick or revert is undone as
      // that operation: back to before it started, not to a half-done merge
      // whose second parent is lost.
      const op = !amend && ['merge', 'cherry-pick', 'revert'].includes(status?.operation) ? status.operation : null;
      const ok = await undoable(
        op ? `${op}${status.operationFrom ? ` ${status.operationFrom}` : ''}` : amend ? 'amend' : 'commit',
        amend ? 'Amending…' : 'Committing…',
        () => api.git('commit', message, amend, noVerify, sign),
        amend ? 'Commit amended' : 'Committed',
        (before, after) =>
          op
            ? moveInverse(before, after)
            : before.sha
              ? { undo: () => api.git('reset', before.sha, 'soft'), redo: () => api.git('reset', after.sha, 'soft') }
              : null,
      );
      if (ok && push) await act.push();
      return ok;
    },
    // Reword any commit on the branch; trees don't change, so a soft reset
    // undoes it.
    reword: async (sha, message) => {
      let next = null;
      const ok = await undoable(
        'reword',
        'Updating message…',
        async () => {
          next = await api.git('rewordCommit', sha, message);
        },
        'Commit message updated',
        (before, after) => ({
          undo: () => api.git('reset', before.sha, 'soft'),
          redo: () => api.git('reset', after.sha, 'soft'),
        }),
      );
      // Rewording creates a new commit; keep the panel on it.
      if (ok && next) setSelection({ type: 'commit', sha: next });
      return ok;
    },
    // "Regroup commits with AI": the AI regroups the commits'
    // changes (`commits` newest first, one after another) into new commits,
    // reviewed in the regroup dialog before anything changes.
    regroup: async (commits) => {
      if (!(await act.aiReady())) return;
      const n = commits.length;
      const newest = commits[0].sha;
      const oldest = commits[n - 1].sha;
      let res;
      setBusy(`Regrouping ${n === 1 ? 'commit' : `${n} commits`} with AI…`);
      try {
        res = await api.aiRegroup(newest, oldest);
      } catch (e) {
        toast(`AI: ${e.message}`, 'error');
        return;
      } finally {
        setBusy(null);
      }
      const planned = await dialogs.custom(({ close }) => <RegroupDialog result={res} close={close} />, { wide: true });
      if (!planned) return;
      const ok = await undoable(
        'regroup',
        'Creating commits…',
        () => api.git('regroupApply', { head: res.plan.head, newest, oldest, commits: planned }),
        `Regrouped into ${planned.length} commit${planned.length === 1 ? '' : 's'}`,
        (before, after) => ({
          undo: () => api.git('reset', before.sha, 'soft'),
          redo: () => api.git('reset', after.sha, 'soft'),
        }),
      );
      if (ok) setSelection({ type: 'wip' });
    },
  };
}
