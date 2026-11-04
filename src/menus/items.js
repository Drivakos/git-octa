import { short } from '../util.js';

// Menu item lists shared by several context menus.
export default function menuItems(ctx) {
  const {
    act,
    commitOf,
    cur,
    data,
    hosting,
    onHead,
    rebasable,
    rebaseChildren,
    rebaseSelection,
    refView,
    refs,
    regroupable,
    rewordable,
    status,
  } = ctx;

  const resetItem = (sha) => ({
    label: `Reset ${cur} to this commit`,
    submenu: [
      { label: 'Soft: changes stay staged', onClick: () => act.reset(sha, 'soft') },
      { label: 'Mixed: changes stay, unstaged', onClick: () => act.reset(sha, 'mixed') },
      { label: 'Hard: changes are thrown away', onClick: () => act.reset(sha, 'hard'), danger: true },
    ],
  });

  // The commit part of the context menus, shared by rows and branch labels.
  const commitItems = (c, { withCheckout = true } = {}) => {
    const isHead = c.sha === status?.oid;
    return [
      ...(withCheckout
        ? [{ label: 'Checkout this commit', onClick: () => act.checkoutCommit(c.sha), disabled: isHead }, '-']
        : []),
      { label: 'Create branch here', onClick: () => act.createBranch(c.sha) },
      { label: 'New worktree at this commit', onClick: () => act.createWorktree(undefined, c.sha) },
      { label: 'Create tag…', onClick: () => act.createTag(c.sha) },
      { label: 'Create annotated tag…', onClick: () => act.createTag(c.sha, true) },
      '-',
      // Both do nothing for a commit the branch already has.
      ...(onHead(c.sha) ? [] : [{ label: 'Cherry pick commit', onClick: () => act.cherryPick(c) }]),
      ...(status?.branch && !status.operation && !onHead(c.sha)
        ? [{ label: `Rebase ${cur} onto this commit`, onClick: () => act.rebase(c.sha, status.branch, short(c.sha)) }]
        : []),
      resetItem(c.sha),
      ...(rewordable.has(c.sha) ? [{ label: 'Edit commit message', onClick: () => act.editMessage(c.sha) }] : []),
      ...(regroupable([c]) ? [{ label: 'Regroup commit with AI', onClick: () => act.regroup([c]) }] : []),
      { label: 'Revert commit', onClick: () => act.revert(c) },
      // Bisect: mark any commit while one runs; start from one before HEAD that works.
      ...(status?.bisecting
        ? [
            '-',
            { label: 'Bisect: mark as good', onClick: () => act.bisectMark('good', c.sha) },
            { label: 'Bisect: mark as bad', onClick: () => act.bisectMark('bad', c.sha) },
            { label: 'Bisect: skip', onClick: () => act.bisectMark('skip', c.sha) },
          ]
        : !status?.operation && !isHead && onHead(c.sha)
          ? ['-', { label: 'Bisect: find a bug that came in after this commit…', onClick: () => act.bisectFromGood(c) }]
          : []),
      ...(rebaseChildren(c.sha)
        ? [
            {
              label: `Interactive rebase: the ${rebaseChildren(c.sha) === 1 ? 'commit' : `${rebaseChildren(c.sha)} commits`} after this one`,
              onClick: () => act.interactiveRebase(c.sha, short(c.sha)),
            },
          ]
        : []),
    ];
  };

  const refOf = (name, remote) => (remote ? `refs/remotes/${name}` : `refs/heads/${name}`);

  const viewItems = (ref, current) => {
    const hidden = refView.hide.includes(ref);
    const focused = refView.focus.includes(ref);
    return [
      { label: hidden ? 'Show in graph' : 'Hide', onClick: () => act.toggleHide(ref), disabled: current && !hidden },
      { label: focused ? 'Stop focusing' : 'Focus', onClick: () => act.toggleFocus(ref) },
      { label: refView.pinned === ref ? 'Unpin from Left' : 'Pin to Left', onClick: () => act.togglePin(ref) },
      ...(refView.hide.length || refView.focus.length
        ? [{ label: 'Show all branches', onClick: act.showAllRefs }]
        : []),
    ];
  };

  // Which Gitflow branch type (and name) a local branch is, if any.
  const flowOf = (name) => {
    const gf = data?.gitflow;
    if (!gf?.initialized) return null;
    const kind = ['feature', 'release', 'hotfix', 'support'].find(
      (k) => name.startsWith(gf.prefix[k]) && name.length > gf.prefix[k].length,
    );
    return kind ? { kind, label: name.slice(gf.prefix[kind].length) } : null;
  };

  // `worktree`: the path of another worktree that has the branch checked out.
  const branchItems = (name, sha, { current, remote, worktree }) => [
    ...(!remote && flowOf(name) && flowOf(name).kind !== 'support'
      ? [
          {
            label: `Gitflow: Finish ${flowOf(name).kind} ${flowOf(name).label}`,
            onClick: () => act.gitflowFinish(flowOf(name).kind, flowOf(name).label),
          },
          '-',
        ]
      : []),
    ...(current
      ? [
          { label: 'Pull, fast-forward when possible', onClick: () => act.pull('ff') },
          { label: 'Push', onClick: act.push },
          { label: 'Set Upstream', onClick: () => act.setUpstream(name) },
        ]
      : [
          { label: `Rebase ${cur} onto ${name}`, onClick: () => act.rebase(name), disabled: !status?.branch },
          ...(status?.branch && rebasable(status.oid, sha)
            ? [{ label: `Interactive Rebase ${cur} onto ${name}`, onClick: () => act.interactiveRebase(sha, name) }]
            : []),
          { label: `Fast-forward ${cur} to ${name}`, onClick: () => act.fastForward(name), disabled: !status?.branch },
          { label: `Merge ${name} into ${cur}`, onClick: () => act.merge(name) },
          '-',
          worktree
            ? { label: `Open the worktree of ${name}`, onClick: () => act.openWorktree(worktree) }
            : { label: `Checkout ${name}`, onClick: () => (remote ? act.checkoutRemote(remote) : act.checkout(name)) },
        ]),
    ...(!remote && !current && !worktree
      ? [{ label: `Create worktree from ${name}`, onClick: () => act.createWorktree(name) }]
      : []),
    ...(!remote && hosting?.remotes.length
      ? [{ label: `Start a pull request from ${name}`, onClick: () => act.createPullRequest(name) }]
      : []),
    ...(!remote && refs?.remotes.length
      ? [
          {
            label: `Push ${name} to`,
            submenu: refs.remotes.map((r) => ({ label: r.name, onClick: () => act.pushTo(r.name, name) })),
          },
        ]
      : []),
    '-',
    ...commitItems(commitOf(sha), { withCheckout: false }),
    '-',
    ...(remote
      ? [{ label: `Delete ${name}`, onClick: () => act.deleteRemoteBranch(remote), danger: true }]
      : [
          { label: `Rename ${name}`, onClick: () => act.renameBranch(name) },
          { label: `Delete ${name}`, onClick: () => act.deleteBranch(name), disabled: current, danger: true },
          ...(() => {
            const b = refs?.local.find((l) => l.name === name);
            const rb = b?.upstream && refs.remote.find((r) => r.name === b.upstream);
            return rb
              ? [
                  {
                    label: `Delete ${name} and ${rb.name}`,
                    onClick: () => act.deleteBranchAndRemote(b, rb),
                    disabled: current,
                    danger: true,
                  },
                ]
              : [];
          })(),
        ]),
    '-',
    ...viewItems(refOf(name, !!remote), current),
    '-',
    { label: 'Copy branch name', onClick: () => act.copy(name) },
    { label: 'Copy commit SHA', onClick: () => act.copy(sha) },
  ];

  // The drop menu: merge the dragged ref
  // into the target branch, rebase the dragged branch onto the target, push
  // it to the target's remote branch, reset the checked-out branch there, and
  // start a pull request between them. `base` is their merge base.
  const refDropItems = (from, to, base) => {
    const nameOf = (r) => r.local?.name ?? r.remotes[0]?.name ?? r.name;
    const src = nameOf(from);
    const dst = nameOf(to);
    const groups = [];
    if (to.local && base !== from.sha) {
      const into = to.local.name;
      groups.push([
        ...(base === to.sha
          ? [{ label: `Fast-forward ${into} to ${src}`, onClick: () => act.fastForwardBranch(into, src) }]
          : []),
        { label: `Merge ${src} into ${into}`, onClick: () => act.merge(src, into) },
      ]);
    }
    if (from.local) {
      const b = from.local.name;
      const all = rebasable(from.sha, to.sha);
      const sel = from.local.current && rebaseSelection(from.sha, to.sha);
      groups.push(
        sel
          ? [
              // Several commits selected in the graph: move just those, or all.
              {
                label: `Rebase onto ${dst}`,
                submenu: [
                  {
                    label: `${sel.moved.length} selected commits`,
                    onClick: () => act.rebaseSelected(dst, sel.oldParent, sel.moved.length),
                  },
                  { label: `All of ${b}`, onClick: () => act.rebase(dst, b) },
                ],
              },
              {
                label: `Interactive Rebase onto ${dst}`,
                submenu: [
                  {
                    label: `${sel.moved.length} selected commits`,
                    onClick: () => act.interactiveRebase(sel.oldParent, dst, b, to.sha),
                  },
                  ...(all ? [{ label: `All of ${b}`, onClick: () => act.interactiveRebase(to.sha, dst, b) }] : []),
                ],
              },
            ]
          : [
              { label: `Rebase ${b} onto ${dst}`, onClick: () => act.rebase(dst, b) },
              ...(all
                ? [
                    {
                      label: `Interactive Rebase ${b} onto ${dst}`,
                      onClick: () => act.interactiveRebase(to.sha, dst, b),
                    },
                  ]
                : []),
            ],
      );
    }
    groups.push([
      ...(from.local
        ? to.remotes.map((r) => ({
            label: `Push ${from.local.name} to ${r.name}`,
            onClick: () => act.pushTo(r.remote, from.local.name, r.branch),
          }))
        : []),
      ...(from.local?.current ? [resetItem(to.sha)] : []),
    ]);
    // A pull request needs both ends on hosted remotes of the same host; a
    // local branch with no remote branch yet is pushed first.
    const providerOf = (r) => hosting?.remotes.find((h) => h.remote === r.remote)?.provider;
    const hosted = (r) => !!providerOf(r);
    const up = from.local?.upstream && refs?.remote.find((r) => r.name === from.local.upstream);
    const head = from.remotes.find(hosted) ?? (up && hosted(up) ? up : null);
    groups.push(
      to.remotes
        .filter(hosted)
        .filter((r) => !head || (r.name !== head.name && providerOf(r) === providerOf(head)))
        .map((r) =>
          head
            ? {
                label: `Start a pull request to ${r.name} from ${head.name}`,
                onClick: () => act.createPullRequest(head.branch, head, r),
              }
            : from.local && {
                label: `Push ${from.local.name} and start a pull request to ${r.name}`,
                onClick: async () => {
                  if (await act.pushTo(r.remote, from.local.name))
                    act.createPullRequest(from.local.name, { remote: r.remote, branch: from.local.name }, r);
                },
              },
        )
        .filter(Boolean),
    );
    return groups.filter((g) => g.length).flatMap((g, i) => (i ? ['-', ...g] : g));
  };

  return { commitItems, branchItems, refDropItems, resetItem };
}
