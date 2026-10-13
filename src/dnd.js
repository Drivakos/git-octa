// Ref drag and drop: drag a branch or tag (in the graph or the
// left panel) onto another one for a menu of merge, rebase, push, reset and
// pull request actions. A ref here has the shape of a graph label:
// { name, sha, local, remotes, tag }.
//
// The dragged ref is kept here: while dragging, the browser only lets drop
// targets see the DataTransfer's types, not its data.
const TYPE = 'application/x-git-octa-ref';
let dragged = null;

// A drop is offered only when one side is a local branch (or both are
// remote branches, for a pull request), on different commits.
export function canDrop(from, to) {
  if (!from || !to || from === to || from.sha === to.sha) return false;
  return Boolean(from.local || to.local || (from.remotes.length && to.remotes.length));
}

const clearOver = () => document.querySelectorAll('.drop-over').forEach((el) => el.classList.remove('drop-over'));

export function dragSource(ref) {
  if (!ref || (!ref.local && !ref.remotes.length && !ref.tag)) return {};
  return {
    draggable: true,
    onDragStart: (e) => {
      e.stopPropagation();
      dragged = ref;
      e.dataTransfer.setData(TYPE, ref.name);
      e.dataTransfer.setData('text/plain', ref.name);
      e.dataTransfer.effectAllowed = 'move';
    },
    onDragEnd: () => {
      dragged = null;
      clearOver();
    },
  };
}

// `onDrop(e, from, to)` runs when a ref is dropped on `ref`.
export function dropTarget(ref, onDrop) {
  if (!ref || !onDrop) return {};
  const accepts = (e) => e.dataTransfer.types.includes(TYPE) && canDrop(dragged, ref);
  return {
    onDragOver: (e) => {
      if (!accepts(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (!e.currentTarget.classList.contains('drop-over')) {
        clearOver();
        e.currentTarget.classList.add('drop-over');
      }
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('drop-over');
    },
    onDrop: (e) => {
      const from = dragged;
      if (!accepts(e)) return;
      e.preventDefault();
      e.stopPropagation();
      dragged = null;
      clearOver();
      onDrop(e, from, ref);
    },
  };
}
