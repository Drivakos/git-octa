import * as api from '../api.js';

// Git LFS.
export default function lfsActions(ctx) {
  const { act, dialogs, run } = ctx;
  return {
    lfsTrack: (pattern) =>
      run(
        'Tracking with LFS…',
        () => api.git('lfsTrack', pattern),
        `Git LFS now tracks ${pattern} (see .gitattributes)`,
      ),
    lfsUntrack: async (pattern) => {
      if (
        await dialogs.confirm({
          title: 'Stop tracking with LFS',
          message: `Remove ${pattern} from Git LFS tracking in .gitattributes? Files already committed stay in LFS.`,
          confirmLabel: 'Untrack',
        })
      ) {
        run('Updating .gitattributes…', () => api.git('lfsUntrack', pattern), `Git LFS no longer tracks ${pattern}`);
      }
    },
    lfsPull: () => run('Pulling LFS files…', () => api.git('lfsPull'), 'LFS files downloaded'),
    lfsCommand: (command) =>
      run(
        `LFS ${command}…`,
        () => api.git('lfsCommand', command),
        {
          fetch: 'LFS objects fetched',
          checkout: 'LFS files checked out',
          push: 'LFS objects pushed',
          prune: 'Old LFS objects pruned',
        }[command],
      ),
    lfsAddPattern: async () => {
      const r = await dialogs.prompt({
        title: 'Track a pattern with LFS',
        submitLabel: 'Track',
        fields: [{ name: 'pattern', label: 'Pattern', placeholder: 'Pattern, e.g. *.psd' }],
      });
      const pattern = r?.pattern.trim();
      if (pattern) act.lfsTrack(pattern);
    },
    lfsInit: () => run('Initializing LFS…', () => api.git('lfsInit'), 'Git LFS is set up for this repository'),
  };
}
