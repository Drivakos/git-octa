import { useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { splitPath } from '../util.js';
import { rowKeys } from '../a11y.js';

const STATUS = {
  M: { cls: 'mod', icon: 'edit', label: 'Modified' },
  T: { cls: 'mod', icon: 'edit', label: 'Type changed' },
  A: { cls: 'add', icon: 'plus', label: 'Added' },
  '?': { cls: 'add', icon: 'plus', label: 'Untracked' },
  D: { cls: 'del', icon: 'minus', label: 'Deleted' },
  R: { cls: 'ren', icon: 'arrowRight', label: 'Renamed' },
  C: { cls: 'ren', icon: 'copy', label: 'Copied' },
  U: { cls: 'conflict', icon: 'warning', label: 'Conflicted' },
};

export function StatusIcon({ status }) {
  const s = STATUS[status] ?? STATUS.M;
  return (
    <span className={`file-icon ${s.cls}`} title={s.label}>
      <Icon name={s.icon} size={12} />
    </span>
  );
}

export function countByKind(files) {
  const c = { modified: 0, added: 0, deleted: 0, renamed: 0 };
  for (const f of files) {
    if (f.status === 'A' || f.status === '?') c.added++;
    else if (f.status === 'D') c.deleted++;
    else if (f.status === 'R' || f.status === 'C') c.renamed++;
    else c.modified++;
  }
  return c;
}

function FileRow({ file, label, depth = 0, active, picked, cursor, onClick, actions, onContext, pinnedActions }) {
  const row = useRef(null);
  useEffect(() => {
    if (cursor) row.current?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);
  return (
    <div
      ref={row}
      role="listitem"
      tabIndex={0}
      aria-label={`${(STATUS[file.status] ?? STATUS.M).label}: ${file.orig ? `${file.orig} → ${file.path}` : file.path}`}
      aria-current={active ? 'true' : undefined}
      onKeyDown={rowKeys(onClick)}
      className={`file-row ${active ? 'active' : ''} ${picked ? 'picked' : ''} ${cursor ? 'cursor' : ''} ${pinnedActions ? 'pinned-actions' : ''}`}
      style={{ paddingLeft: 14 + depth * 14 }}
      onClick={onClick}
      onContextMenu={onContext ? (e) => onContext(e, file) : undefined}
      title={file.orig ? `${file.orig} → ${file.path}` : file.path}
    >
      <StatusIcon status={file.status} />
      <span className="file-name">{label}</span>
      {actions && (
        <span className="file-actions" onClick={(e) => e.stopPropagation()}>
          {actions.map((a) => (
            <button
              key={a.label}
              className={`file-action ${a.kind ?? ''}`}
              onClick={a.onClick}
              title={a.title ?? a.label}
            >
              {a.icon ? <Icon name={a.icon} size={13} /> : a.label}
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

function buildTree(files) {
  const root = { dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.path.split('/');
    let node = root;
    for (const dir of parts.slice(0, -1)) {
      if (!node.dirs.has(dir)) node.dirs.set(dir, { dirs: new Map(), files: [] });
      node = node.dirs.get(dir);
    }
    node.files.push({ f, name: parts[parts.length - 1] });
  }
  return root;
}

// Renders files as a flat path list or a folder tree (Path / Tree).
// With `onSelect`, Ctrl/Cmd+click adds or removes a file from the selection
// and Shift+click selects a range, in the order shown; a plain click selects
// just that file and opens it.
// `onFolderContext(e, folder, files)` gives tree folders a folder
// menu, for the files under them.
// `cursor` is the path the arrow keys are on; `orderRef` gets the paths in
// the order shown (folded tree folders leave theirs out).
export default function FileList({
  files,
  mode,
  isActive,
  onOpen,
  onClose,
  actionsFor,
  onContext,
  onFolderContext,
  pinnedActions,
  selected,
  onSelect,
  cursor,
  orderRef,
}) {
  const [closed, setClosed] = useState({});
  const anchor = useRef(null);
  const order = [];
  useEffect(() => {
    if (orderRef) orderRef.current = order;
  });
  const click = (f) => (e) => {
    if (onSelect && (e.ctrlKey || e.metaKey)) {
      const next = new Set(selected);
      if (next.has(f.path)) next.delete(f.path);
      else next.add(f.path);
      anchor.current = f.path;
      onSelect(next);
      return;
    }
    if (onSelect && e.shiftKey && anchor.current && order.includes(anchor.current)) {
      const [a, b] = [order.indexOf(anchor.current), order.indexOf(f.path)].sort((x, y) => x - y);
      onSelect(new Set(order.slice(a, b + 1)));
      return;
    }
    anchor.current = f.path;
    onSelect?.(new Set([f.path]));
    // A second click on the file whose diff is open closes it.
    if (onClose && isActive?.(f)) onClose();
    else onOpen(f);
  };
  const picked = (f) => selected?.size > 1 && selected.has(f.path);
  if (mode === 'tree') {
    const rows = [];
    const walk = (node, depth, prefix) => {
      for (const [name, child] of [...node.dirs].sort(([a], [b]) => a.localeCompare(b))) {
        const key = prefix + name;
        rows.push(
          <div
            key={`d:${key}`}
            role="listitem"
            tabIndex={0}
            aria-expanded={!closed[key]}
            onKeyDown={rowKeys(() => setClosed((c) => ({ ...c, [key]: !c[key] })))}
            className="file-row dir"
            style={{ paddingLeft: 14 + depth * 14 }}
            title={key}
            onClick={() => setClosed((c) => ({ ...c, [key]: !c[key] }))}
            onContextMenu={
              onFolderContext
                ? (e) =>
                    onFolderContext(
                      e,
                      key,
                      files.filter((f) => f.path.startsWith(`${key}/`)),
                    )
                : undefined
            }
          >
            <Icon name="chevron" size={11} className={closed[key] ? '' : 'rot90'} />
            <Icon name="folder" size={13} />
            <span className="file-name">{name}</span>
          </div>,
        );
        if (!closed[key]) walk(child, depth + 1, `${key}/`);
      }
      for (const { f, name } of node.files.sort((a, b) => a.name.localeCompare(b.name))) {
        order.push(f.path);
        rows.push(
          <FileRow
            key={f.path}
            file={f}
            label={name}
            depth={depth}
            active={isActive?.(f)}
            picked={picked(f)}
            cursor={cursor === f.path}
            onClick={click(f)}
            actions={actionsFor?.(f)}
            onContext={onContext}
            pinnedActions={pinnedActions}
          />,
        );
      }
    };
    const tree = buildTree(files);
    walk(tree, 0, '');
    // The tree header: "Collapse All" when every folder is open,
    // otherwise "Expand All".
    const dirs = [];
    const collect = (node, prefix) => {
      for (const [name, child] of node.dirs) {
        dirs.push(prefix + name);
        collect(child, `${prefix}${name}/`);
      }
    };
    collect(tree, '');
    if (!dirs.length) return <ListBox>{rows}</ListBox>;
    const expanded = dirs.every((d) => !closed[d]);
    return [
      <div key="tree-header" className="file-list-header">
        <button
          className="link"
          data-test="tree-toggle-all"
          onClick={() => setClosed(expanded ? Object.fromEntries(dirs.map((d) => [d, true])) : {})}
        >
          {expanded ? 'Collapse All' : 'Expand All'}
        </button>
      </div>,
      <ListBox key="rows">{rows}</ListBox>,
    ];
  }
  return (
    <ListBox>
      {files.map((f) => {
        const [dir, base] = splitPath(f.path);
        order.push(f.path);
        return (
          <FileRow
            key={f.path}
            file={f}
            active={isActive?.(f)}
            picked={picked(f)}
            cursor={cursor === f.path}
            onClick={click(f)}
            actions={actionsFor?.(f)}
            onContext={onContext}
            pinnedActions={pinnedActions}
            label={
              <>
                <span className="file-dir">{dir}</span>
                {base}
              </>
            }
          />
        );
      })}
    </ListBox>
  );
}

// The rows' list for screen readers; it doesn't change the layout.
const ListBox = ({ children }) => (
  <div role="list" className="file-list-rows">
    {children}
  </div>
);

export function ViewToggle({ mode, setMode }) {
  return (
    <span className="seg">
      <button className={mode === 'path' ? 'on' : ''} onClick={() => setMode('path')} title="Path view">
        <Icon name="list" size={13} />
        <span className="seg-label">Path</span>
      </button>
      <button className={mode === 'tree' ? 'on' : ''} onClick={() => setMode('tree')} title="Tree view">
        <Icon name="tree" size={13} />
        <span className="seg-label">Tree</span>
      </button>
    </span>
  );
}
