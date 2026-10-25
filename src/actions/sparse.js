import * as api from '../api.js';

// Sparse checkout.
export default function sparseActions(ctx) {
  const { act, data, dialogs, run } = ctx;
  return {
    // --- sparse checkout ---
    sparseEdit: async () => {
      const cur = data?.sparse;
      const r = await dialogs.prompt({
        title: cur?.enabled ? 'Save sparse checkout paths' : 'Enable sparse checkout',
        message:
          'Only these folders and the files at the top of the repository are checked out. Other files stay in the repository but leave your working folder.',
        submitLabel: cur?.enabled ? 'Update' : 'Enable',
        fields: [
          {
            name: 'paths',
            type: 'textarea',
            label: 'Folders to include',
            value: (cur?.paths ?? []).join('\n'),
            placeholder: 'e.g.\nsrc/\ndocs/',
            help: 'One per line. In folder mode, leave empty for only the top-level files.',
          },
          {
            name: 'patterns',
            type: 'checkbox',
            label: 'Use patterns instead of folders (files and globs like /*.md, .gitignore syntax)',
            value: cur?.enabled ? !cur.cone : false,
          },
        ],
      });
      if (r)
        act.sparseSet(
          r.paths
            .split('\n')
            .map((p) => p.trim())
            .filter(Boolean),
          !r.patterns,
        );
    },
    sparseReapply: () =>
      run('Reapplying sparse checkout…', () => api.git('sparseReapply'), 'Sparse checkout reapplied'),
    sparseDisable: async () => {
      if (
        await dialogs.confirm({
          title: 'Disable sparse checkout',
          message: 'Turn sparse checkout off? Every folder of the repository is checked out again.',
          confirmLabel: 'Disable',
        })
      ) {
        run(
          'Disabling sparse checkout…',
          () => api.git('sparseDisable'),
          'Sparse checkout disabled; all files are back',
        );
      }
    },
    sparseSet: (paths, cone) =>
      run(
        'Updating sparse checkout…',
        () => api.git('sparseSet', paths, cone),
        paths.length
          ? `Sparse checkout: ${paths.length} ${cone ? 'folder' : 'pattern'}${paths.length > 1 ? 's' : ''}`
          : 'Sparse checkout: top-level files only',
      ),
  };
}
