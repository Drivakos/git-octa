import * as api from '../api.js';
import { short } from '../util.js';

// electron/git/run.js IDENTITY_UNKNOWN: a commit was refused because git has no name and email.
const IDENTITY_UNKNOWN = "Git doesn't know your name and email yet";
const CONFLICT = /^CONFLICT \(|Automatic merge failed|could not apply|after resolving the conflicts/m;

// How actions run: the busy indicator, toasts, a refresh afterwards, and the undo / redo history.
export default function actionRunner(ctx) {
  const { dialogs, errorToast, histories, openPath, refresh, repoPath, setBusy, setHistoryTick, toast } = ctx;

  const history = () => {
    if (!histories.current.has(repoPath)) histories.current.set(repoPath, { undo: [], redo: [] });
    return histories.current.get(repoPath);
  };

  const bumpHistory = () => setHistoryTick((n) => n + 1);

  const headNow = async () => {
    const s = await api.git('status');
    return { sha: s.oid, branch: s.branch };
  };

  // `success` is the toast, or a function of fn's result that returns it
  // (a string, or { text, kind }).
  const run = async (label, fn, success) => {
    setBusy(label);
    const started = Date.now();
    try {
      const result = await fn();
      const done = typeof success === 'function' ? success(result) : success;
      const { text, kind = 'success' } = typeof done === 'string' ? { text: done } : (done ?? {});
      // A slow action's result pops up: the user may have looked away.
      if (text) toast(text, kind, { pop: Date.now() - started > 2000 });
      return true;
    } catch (e) {
      // Nothing ran yet: ask who the user is, then run the action again.
      if (e.message.startsWith(IDENTITY_UNKNOWN)) {
        setBusy(null);
        if (await askIdentity()) return run(label, fn, success);
        return false;
      }
      // A merge, rebase, cherry-pick or revert stopped on conflicts: the
      // conflict banner and panel say so, an error toast would only repeat it.
      const stopped = CONFLICT.test(e.message) && (await api.git('status').catch(() => null))?.conflicted.length;
      if (!e.silent && !stopped) errorToast(e);
      return false;
    } finally {
      setBusy(null);
      refresh();
    }
  };

  // Saved to the active profile (and so to the global git config, unless
  // Preferences ▸ Profiles keeps profiles to Git Octa).
  const askIdentity = async () => {
    const profiles = await api.profilesGet();
    const active = profiles.list.find((p) => p.id === profiles.active) ?? profiles.list[0];
    const r = await dialogs.prompt({
      title: 'Who is making this commit?',
      message:
        'Git records a name and email with every commit, and none is set yet. Teammates and Git hosts show them next to your commits.',
      submitLabel: 'Save and Continue',
      fields: [
        { name: 'name', label: 'Name', value: active.authorName, placeholder: 'Ada Lovelace', required: true },
        {
          name: 'email',
          label: 'Email',
          type: 'email',
          value: active.authorEmail,
          placeholder: 'ada@example.com',
          required: true,
        },
      ],
    });
    if (!r?.name.trim() || !r.email.trim()) return false;
    try {
      await api.profilesSave({
        ...profiles,
        list: profiles.list.map((p) =>
          p.id === active.id ? { ...p, authorName: r.name.trim(), authorEmail: r.email.trim() } : p,
        ),
      });
      return true;
    } catch (e) {
      toast(e.message, 'error');
      return false;
    }
  };

  // Run an action and remember how to reverse it. `inverse(before, after)`
  // returns { undo, redo } (or null when the action can't be undone).
  const undoable = async (label, busyLabel, fn, success, inverse) => {
    const before = await headNow().catch(() => null);
    if (!(await run(busyLabel, fn, success))) return false;
    try {
      const after = await headNow();
      const inv = before && (await inverse(before, after));
      if (inv) {
        const h = history();
        h.undo = [...h.undo.slice(-49), { label, before, after, ...inv }];
        h.redo = [];
        bumpHistory();
      }
    } catch {
      // history is best-effort
    }
    return true;
  };

  // Undo for anything that moves the current branch to new commits (merge,
  // pull, cherry-pick, revert, rebase): back to where it was, keeping
  // uncommitted changes (`reset --keep` refuses when one is in the way). None
  // while the operation stopped part-way, e.g. on a conflict: Abort is there.
  const moveInverse = async (before, after) => {
    if (!before.sha || !after.sha || before.sha === after.sha || before.branch !== after.branch) return null;
    if ((await api.git('status')).operation) return null;
    return { undo: () => api.git('reset', before.sha, 'keep'), redo: () => api.git('reset', after.sha, 'keep') };
  };

  // Check out, offering "stash, check out, reapply" when
  // local changes would be overwritten. `auto` (double-clicks) does it
  // without asking.
  const smartCheckout = async (target, doCheckout, auto = false) => {
    try {
      return await doCheckout();
    } catch (e) {
      // Offer to open the worktree that has the branch checked out.
      const wt = /already (?:checked out|used by worktree) at '([^']+)'/.exec(e.message)?.[1];
      if (wt) {
        setBusy(null);
        if (
          await dialogs.confirm({
            title: 'Branch is in another worktree',
            message: `${target} is checked out in the worktree at ${wt}. Open that worktree?`,
            confirmLabel: 'Open Worktree',
          })
        )
          openPath(wt);
        throw Object.assign(new Error('Checkout cancelled'), { silent: true });
      }
      if (!/would be overwritten by checkout/.test(e.message)) throw e;
      setBusy(null);
      const ok =
        auto ||
        (await dialogs.confirm({
          title: 'Local changes',
          message: `Your local changes would be overwritten by checking out ${target}.\n\nStash them, check out ${target}, then reapply them?`,
          confirmLabel: 'Stash & Checkout',
        }));
      if (!ok) throw Object.assign(new Error('Checkout cancelled'), { silent: true });
      setBusy(`Checking out ${target}…`);
      // Null when git saved nothing: then there's nothing of ours to pop.
      const stashed = await api.git('stashPush', `Auto-stash before checking out ${target}`);
      try {
        await doCheckout();
      } catch (e2) {
        if (stashed) await api.git('stashPopSha', stashed).catch(() => {});
        throw e2;
      }
      if (!stashed) return undefined;
      try {
        await api.git('stashPopSha', stashed);
      } catch (e3) {
        throw new Error(
          `Checked out ${target}, but reapplying your changes caused conflicts. Resolve them; your changes are also kept in the stash.\n\n${e3.message}`,
          { cause: e3 },
        );
      }
      return undefined;
    }
  };

  const goTo = (head) =>
    smartCheckout(head.branch ?? short(head.sha), () =>
      head.branch ? api.git('checkout', head.branch) : api.git('checkoutDetached', head.sha),
    );

  return { history, bumpHistory, headNow, run, undoable, moveInverse, smartCheckout, goTo, askIdentity };
}
