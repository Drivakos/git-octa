import * as api from '../api.js';
import { short } from '../util.js';

// How actions run: the busy indicator, toasts, a refresh afterwards, and the undo / redo history.
export default function actionRunner(ctx) {
  const { dialogs, histories, openPath, refresh, repoPath, setBusy, setHistoryTick, toast } = ctx;

  const history = () => {
    if (!histories.current.has(repoPath)) histories.current.set(repoPath, { undo: [], redo: [] });
    return histories.current.get(repoPath);
  };

  const bumpHistory = () => setHistoryTick((n) => n + 1);

  const headNow = async () => {
    const s = await api.git('status');
    return { sha: s.oid, branch: s.branch };
  };

  const run = async (label, fn, success) => {
    setBusy(label);
    const started = Date.now();
    try {
      await fn();
      // A slow action's result pops up: the user may have looked away.
      if (success) toast(success, 'success', { pop: Date.now() - started > 2000 });
      return true;
    } catch (e) {
      if (!e.silent) toast(e.message, e.message === 'Cancelled' ? 'info' : 'error');
      return false;
    } finally {
      setBusy(null);
      refresh();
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

  return { history, bumpHistory, headNow, run, undoable, smartCheckout, goTo };
}
