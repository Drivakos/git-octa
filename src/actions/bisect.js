import { short } from '../util.js';

// Bisect: find the commit that brought in a bug. Start from a commit without
// it (good) and one with it (bad, HEAD by default); Git Octa checks out the
// commit halfway between, the user tests it and marks it good or bad, until
// one commit is left. Stop Bisecting goes back to the branch.
export default function bisectActions(ctx) {
  const { api, dialogs, run, status, toast } = ctx;
  const start = (bad, good) =>
    run('Starting bisect…', () => api.git('bisectStart', bad, good), 'Bisecting: test this commit, then mark it');
  return {
    // From a commit's menu: that commit is good, the one checked out is bad.
    bisectFromGood: async (c) => {
      if (!status?.oid) return;
      const ok = await dialogs.confirm({
        title: 'Start bisect',
        message: `Find the commit that brought in a bug between ${short(c.sha)}, which doesn't have it, and ${status.branch ?? short(status.oid)}, which does. Git Octa checks out commits in between one at a time: test each one, then mark it Good or Bad.`,
        confirmLabel: 'Start Bisect',
      });
      if (ok) start(status.oid, c.sha);
    },
    // From the command palette: name the good commit.
    bisectStart: async () => {
      if (!status?.oid) {
        toast('Make a commit first, then bisect', 'error');
        return;
      }
      const r = await dialogs.prompt({
        title: 'Start bisect',
        message: `Find the commit that brought in a bug. ${status.branch ?? short(status.oid)}, checked out now, has the bug; name a commit that doesn't.`,
        submitLabel: 'Start Bisect',
        fields: [{ name: 'good', label: 'A commit without the bug', placeholder: 'a tag, branch or SHA, e.g. v1.0' }],
      });
      const name = r?.good.trim();
      if (!name) return;
      const good = await api.git('resolveCommit', name).catch(() => null);
      if (!good) {
        toast(`No commit named ${name}`, 'error');
        return;
      }
      start(status.oid, good);
    },
    // `sha`: a commit other than the one checked out.
    bisectMark: (verdict, sha) =>
      run(
        verdict === 'skip' ? 'Skipping…' : `Marking ${verdict}…`,
        () => api.git('bisectMark', verdict, sha),
        verdict === 'skip' ? 'Skipped' : `Marked ${verdict}`,
      ),
    bisectStop: () => run('Stopping bisect…', () => api.git('bisectReset'), 'Stopped bisecting'),
  };
}
