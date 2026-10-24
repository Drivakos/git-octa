import * as api from '../api.js';
import { short } from '../util.js';

// Tags: create, annotate, check out, push, delete.
export default function tagActions(ctx) {
  const { act, data, defaultRemote, dialogs, goTo, refs, run, smartCheckout, status, toast, undoable } = ctx;
  return {
    // "Create tag here" (a name) and "Create annotated tag here"
    // (a name and a message, signed when tag.gpgSign says so).
    createTag: async (sha = status?.oid, annotated = false) => {
      if (!sha) return;
      const r = await dialogs.prompt({
        title: `Create ${annotated ? 'annotated ' : ''}tag at ${short(sha)}`,
        message: 'Name the tag:',
        submitLabel: annotated ? 'New Annotated Tag' : 'Create Tag',
        fields: [
          { name: 'name', label: 'Tag name', placeholder: 'tag name' },
          ...(annotated
            ? [
                { name: 'message', type: 'textarea', label: 'Message:', placeholder: 'What this tag marks' },
                { name: 'sign', type: 'checkbox', label: 'Sign tag', value: !!data?.signing?.signTags },
              ]
            : []),
        ],
      });
      const n = r?.name.trim();
      if (!n) return;
      if (annotated && !r.message.trim()) {
        toast('An annotated tag needs a message', 'error');
        return;
      }
      run(
        'Creating tag…',
        () => api.git('createTag', n, sha, annotated ? r.message.trim() : '', annotated ? r.sign : undefined),
        `Created ${annotated && r.sign ? 'signed ' : annotated ? 'annotated ' : ''}tag ${n}`,
      );
    },
    annotateTag: async (t) => {
      const r = await dialogs.prompt({
        title: `Annotate ${t.name}`,
        submitLabel: 'Annotate',
        fields: [
          { name: 'message', type: 'textarea', label: 'Message:', placeholder: 'What this tag marks' },
          { name: 'sign', type: 'checkbox', label: 'Sign tag', value: !!data?.signing?.signTags },
        ],
      });
      if (r?.message.trim())
        run(
          'Annotating tag…',
          () => api.git('annotateTag', t.name, r.message.trim(), r.sign),
          `${t.name} is now an annotated tag`,
        );
    },
    // "Checkout the commit at {0}": detached, like any commit.
    checkoutTag: (t) =>
      undoable(
        `checkout ${t.name}`,
        `Checking out ${t.name}…`,
        () => smartCheckout(t.name, () => api.git('checkoutDetached', t.sha)),
        `Checked out the commit referenced by ${t.name}`,
        (before, after) => ({ undo: () => goTo(before), redo: () => goTo(after) }),
      ),
    pushTagTo: (name, remote) =>
      run(`Pushing tag ${name}…`, () => api.git('pushTag', remote, name), `Pushed ${name} to ${remote}`),
    pushTagAll: (name) => {
      const remotes = refs?.remotes.map((r) => r.name) ?? [];
      return run(
        `Pushing tag ${name}…`,
        async () => {
          for (const r of remotes) await api.git('pushTag', r, name);
        },
        `Pushed ${name} to ${remotes.length} remotes`,
      );
    },
    // `remote` null: every remote.
    deleteRemoteTag: async (name, remote = null) => {
      const remotes = remote ? [remote] : (refs?.remotes.map((r) => r.name) ?? []);
      const ok = await dialogs.confirm({
        title: 'Delete tag from remote',
        message: remote
          ? `This is a destructive operation, are you sure you want to delete "${name}" from "${remote}"?`
          : `This is a destructive operation, are you sure you want to delete "${name}" from your remote repos?`,
        confirmLabel: 'Delete',
        danger: true,
      });
      if (!ok) return;
      run(
        `Deleting tag ${name}…`,
        async () => {
          const failed = [];
          for (const r of remotes) {
            try {
              await api.git('deleteRemoteTag', r, name);
            } catch (e) {
              if (!/remote ref does not exist|unable to delete/i.test(e.message) || remote)
                failed.push(`${r}: ${e.message.split('\n')[0]}`);
            }
          }
          if (failed.length) throw new Error(`Delete Failed: ${name}\n${failed.join('\n')}`);
        },
        remote ? `Deleted ${name} from ${remote}` : `Deleted ${name} from all remotes`,
      );
    },
    deleteTag: async (name) => {
      if (
        await dialogs.confirm({
          title: 'Delete tag',
          message: `Delete local tag ${name}?`,
          confirmLabel: 'Delete',
          danger: true,
        })
      ) {
        let oid;
        undoable(
          `delete tag ${name}`,
          'Deleting tag…',
          async () => {
            oid = await api.git('deleteTag', name);
          },
          `Deleted tag ${name}`,
          () => (oid ? { undo: () => api.git('restoreTag', name, oid), redo: () => api.git('deleteTag', name) } : null),
        );
      }
    },
    pushTag: (name) => {
      const remote = defaultRemote();
      if (!remote) return toast('This repository has no remotes', 'error');
      return act.pushTagTo(name, remote);
    },
  };
}
