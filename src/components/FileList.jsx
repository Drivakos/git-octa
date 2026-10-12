import { useState } from 'react';
import Icon from '../icons.jsx';
import { splitPath } from '../util.js';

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
  return <span className={`file-icon ${s.cls}`} title={s.label}><Icon name={s.icon} size={12} /></span>;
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

function FileRow({ file, label, depth = 0, active, onClick, actions, onContext, pinnedActions }) {
  return (
    <div className={`file-row ${active ? 'active' : ''} ${pinnedActions ? 'pinned-actions' : ''}`} style={{ paddingLeft: 14 + depth * 14 }} onClick={onClick}
      onContextMenu={onContext ? (e) => onContext(e, file) : undefined}
      title={file.orig ? `${file.orig} → ${file.path}` : file.path}>
      <StatusIcon status={file.status} />
      <span className="file-name">{label}</span>
      {actions && (
        <span className="file-actions" onClick={(e) => e.stopPropagation()}>
          {actions.map((a) => (
            <button key={a.label} className={`file-action ${a.kind ?? ''}`} onClick={a.onClick} title={a.title ?? a.label}>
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
export default function FileList({ files, mode, isActive, onOpen, actionsFor, onContext, pinnedActions }) {
  const [closed, setClosed] = useState({});
  if (mode === 'tree') {
    const rows = [];
    const walk = (node, depth, prefix) => {
      for (const [name, child] of [...node.dirs].sort(([a], [b]) => a.localeCompare(b))) {
        const key = prefix + name;
        rows.push(
          <div key={`d:${key}`} className="file-row dir" style={{ paddingLeft: 14 + depth * 14 }}
            onClick={() => setClosed((c) => ({ ...c, [key]: !c[key] }))}>
            <Icon name="chevron" size={11} className={closed[key] ? '' : 'rot90'} />
            <Icon name="folder" size={13} />
            <span className="file-name">{name}</span>
          </div>,
        );
        if (!closed[key]) walk(child, depth + 1, `${key}/`);
      }
      for (const { f, name } of node.files.sort((a, b) => a.name.localeCompare(b.name))) {
        rows.push(<FileRow key={f.path} file={f} label={name} depth={depth} active={isActive?.(f)} onClick={() => onOpen(f)} actions={actionsFor?.(f)} onContext={onContext} pinnedActions={pinnedActions} />);
      }
    };
    walk(buildTree(files), 0, '');
    return rows;
  }
  return files.map((f) => {
    const [dir, base] = splitPath(f.path);
    return (
      <FileRow key={f.path} file={f} active={isActive?.(f)} onClick={() => onOpen(f)} actions={actionsFor?.(f)} onContext={onContext} pinnedActions={pinnedActions}
        label={<><span className="file-dir">{dir}</span>{base}</>} />
    );
  });
}

export function ViewToggle({ mode, setMode }) {
  return (
    <span className="seg">
      <button className={mode === 'path' ? 'on' : ''} onClick={() => setMode('path')} title="Path view"><Icon name="list" size={13} /> Path</button>
      <button className={mode === 'tree' ? 'on' : ''} onClick={() => setMode('tree')} title="Tree view"><Icon name="tree" size={13} /> Tree</button>
    </span>
  );
}
