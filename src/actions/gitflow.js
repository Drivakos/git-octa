import * as api from '../api.js';

// Gitflow.
export default function gitflowActions(ctx) {
  const { act, data, dialogs, refs, run, status } = ctx;
  return {
    // --- Gitflow ---
    gitflowInit: async () => {
      const cfg = data?.gitflow;
      const names = refs?.local.map((b) => b.name) ?? [];
      const master = cfg?.master || ['main', 'master'].find((n) => names.includes(n)) || status?.branch || 'main';
      const r = await dialogs.prompt({
        title: cfg?.initialized ? 'Save Gitflow Settings' : 'Initialize Gitflow',
        message: cfg?.initialized
          ? 'Gitflow only recognises branches named with these prefixes. Branches you already have with other prefixes drop out of it.'
          : 'Gitflow keeps finished work on main/master and ongoing work on develop, with feature, release and hotfix branches.',
        submitLabel: cfg?.initialized ? 'Save Gitflow Settings' : 'Initialize Gitflow',
        fields: [
          { name: 'master', label: 'Main/Master branch', value: master },
          { name: 'develop', label: 'Develop branch', value: cfg?.develop || 'develop' },
          { name: 'feature', label: 'Feature prefix', value: cfg?.prefix.feature ?? 'feature/' },
          { name: 'release', label: 'Release prefix', value: cfg?.prefix.release ?? 'release/' },
          { name: 'hotfix', label: 'Hotfix prefix', value: cfg?.prefix.hotfix ?? 'hotfix/' },
          { name: 'support', label: 'Support prefix', value: cfg?.prefix.support ?? 'support/' },
          { name: 'versionTag', label: 'Version tag prefix', value: cfg?.versionTag ?? '' },
        ],
      });
      if (!r) return;
      act.gitflowSave({
        master: r.master.trim(),
        develop: r.develop.trim(),
        prefix: {
          feature: r.feature.trim(),
          release: r.release.trim(),
          hotfix: r.hotfix.trim(),
          support: r.support.trim(),
        },
        versionTag: r.versionTag.trim(),
      });
    },
    gitflowStart: async (kind) => {
      const Kind = kind[0].toUpperCase() + kind.slice(1);
      const support = kind === 'support';
      const r = await dialogs.prompt({
        title: `Start ${Kind}`,
        message: support
          ? 'A long-lived branch for maintaining an older version. Start it from a release tag (or any branch); support branches are not finished.'
          : `A new ${kind} branch from ${kind === 'hotfix' ? data.gitflow.master : data.gitflow.develop}.`,
        submitLabel: `Start ${Kind}`,
        fields: [
          {
            name: 'name',
            label: `${data.gitflow.prefix[kind]}`,
            placeholder: kind === 'feature' ? 'my-feature' : support ? '1.x' : '1.2.0',
          },
          ...(support
            ? [{ name: 'from', label: 'Start from (tag or branch)', value: refs?.tags[0]?.name ?? data.gitflow.master }]
            : []),
        ],
      });
      const n = r?.name.trim();
      if (n)
        run(
          `Starting ${kind}…`,
          () => api.git('gitflowStart', kind, n, support ? r.from.trim() || undefined : undefined),
          `Started ${kind}: '${n}'`,
        );
    },
    gitflowFinish: async (kind, label) => {
      const Kind = kind[0].toUpperCase() + kind.slice(1);
      const { develop, master, versionTag } = data.gitflow;
      const r = await dialogs.prompt({
        title: `Finish ${Kind}`,
        message:
          kind === 'feature'
            ? `Merge ${data.gitflow.prefix.feature}${label} into ${develop}.`
            : `Merge ${data.gitflow.prefix[kind]}${label} into ${master}, tag it ${versionTag}${label}, and merge it into ${develop}.`,
        submitLabel: `Finish ${Kind}`,
        fields: [
          ...(kind === 'feature'
            ? [{ name: 'rebase', type: 'checkbox', label: `Rebase on ${develop}`, value: false }]
            : [{ name: 'tagMessage', label: 'Tag message', value: `${Kind} ${label}` }]),
          { name: 'deleteBranch', type: 'checkbox', label: 'Delete branch', value: true },
        ],
      });
      if (!r) return;
      run(
        `Finishing ${kind}…`,
        () =>
          api.git('gitflowFinish', kind, label, {
            keepBranch: !r.deleteBranch,
            rebase: !!r.rebase,
            tagMessage: r.tagMessage ?? '',
          }),
        `Finished ${kind}: '${label}'`,
      );
    },
    gitflowSave: (opts) =>
      run(
        'Setting up Gitflow…',
        () => api.git('gitflowInit', opts),
        data?.gitflow?.initialized ? 'Gitflow config updated' : 'Gitflow is set up',
      ),
  };
}
