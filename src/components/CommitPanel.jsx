import { useEffect, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import { short } from '../util.js';
import Avatar from './Avatar.jsx';
import FileList, { ViewToggle, countByKind } from './FileList.jsx';

const when = (sec) => {
  const d = new Date(sec * 1000);
  const date = `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;
  return `${date} @ ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
};

// Click-to-edit message box; only the HEAD commit can be reworded, and a
// stash's message can always be changed.
function MessageBox({ message, editable, onSave, editRequest, tip = 'Click to amend your commit message' }) {
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (editRequest && editable) setEditing(true); }, [editRequest, editable]);
  const [draft, setDraft] = useState(message);
  useEffect(() => { setDraft(message); setEditing(false); }, [message]);
  const [subject, ...rest] = message.split('\n');
  const description = rest.join('\n').trim();

  if (editing) {
    return (
      <div className="message-box editing">
        <textarea autoFocus value={draft} onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.stopPropagation(); setEditing(false); setDraft(message); }
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) onSave(draft).then((ok) => ok && setEditing(false));
          }} />
        <div className="reword-actions">
          <button className="btn-small" onClick={() => { setEditing(false); setDraft(message); }}>Cancel</button>
          <button className="btn-small green" disabled={!draft.trim() || draft.trim() === message.trim()}
            onClick={() => onSave(draft).then((ok) => ok && setEditing(false))}>Update Message</button>
        </div>
      </div>
    );
  }
  return (
    <div className={`message-box view ${editable ? 'editable' : ''}`} title={editable ? tip : undefined}
      onClick={() => editable && setEditing(true)}>
      <div className="commit-subject">{subject}</div>
      {description && <pre className="commit-body">{description}</pre>}
    </div>
  );
}

// "Verified" when the signature checks out; details ("GPG / SSH
// Signature Details") on click.
function SignatureBadge({ sig }) {
  const [open, setOpen] = useState(false);
  const label = sig.valid ? 'Verified' : sig.status === 'B' ? 'Bad signature' : 'Signed';
  return (
    <>
      <button className={`sig-badge ${sig.valid ? 'good' : sig.status === 'B' ? 'bad' : 'unknown'}`} title={sig.message} onClick={() => setOpen((o) => !o)}>
        <Icon name={sig.valid ? 'check' : 'warning'} size={11} /> {label}
      </button>
      {open && (
        <div className="sig-details">
          <div className="sig-title">{sig.type === 'ssh' ? 'SSH' : 'GPG'} Signature Details</div>
          <div>{sig.message}</div>
          {sig.signer && <div><span className="muted">{sig.type === 'ssh' ? 'Signer:' : 'Primary User ID:'}</span> {sig.signer}</div>}
          {sig.key && <div><span className="muted">{sig.type === 'ssh' ? 'Key:' : 'Key ID:'}</span> <span className="mono">{sig.key}</span></div>}
          {sig.trust && <div><span className="muted">Trust:</span> {sig.trust}</div>}
        </div>
      )}
    </>
  );
}

export default function CommitPanel({ sha, stash, headSha, editRequest, activeDiff, onOpenDiff, onSelectSha, onFileMenu, act, fileView, setFileView }) {
  const [info, setInfo] = useState(null);
  const [files, setFiles] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(new Set());

  useEffect(() => {
    let live = true;
    setInfo(null);
    setFiles(null);
    setError(null);
    Promise.all([api.git('commitInfo', sha), api.git('commitFiles', sha)])
      .then(([i, f]) => { if (live) { setInfo(i); setFiles(f); } })
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [sha]);

  if (error) return <div className="panel"><p className="error-text pad">{error}</p></div>;
  if (!info) return <div className="panel"><p className="muted pad">Loading…</p></div>;

  const counts = countByKind(files);
  const picked = files.filter((f) => selected.has(f.path));
  // The context menu acts on the whole selection when the file is part of it.
  const menuFiles = (f) => (picked.length > 1 && selected.has(f.path) ? picked : [f]);

  return (
    <div className="panel commit-panel">
      <div className="commit-head">
        {stash ? (
          <span><Icon name="stash" size={13} /> {stash.ref}</span>
        ) : (
          <span>
            commit: <span className="mono sha-chip">{short(info.sha)}</span>
            <button className="icon-btn tiny" title="Copy commit sha" onClick={() => act.copy(info.sha)}><Icon name="copy" size={13} /></button>
            {info.signature && <SignatureBadge sig={info.signature} />}
          </span>
        )}
      </div>
      <div className="commit-meta">
        {stash && (
          <div className="stash-actions">
            <button className="btn-outline green" onClick={() => act.stashApply(stash)}>Apply Stash</button>
            <button className="btn-outline" onClick={() => act.stashPop(stash)}>Pop Stash</button>
            <button className="btn-outline red" onClick={() => act.stashDrop(stash)}>Delete Stash</button>
          </div>
        )}
        {stash ? (
          <MessageBox message={stash.message.replace(/^(?:WIP on|On) [^:]+: /, '')} editable tip="Click to amend your stash message"
            onSave={(text) => act.stashRenameTo(stash, text.replace(/\s*\n\s*/g, ' '))} />
        ) : (
          <MessageBox message={info.message} editable={sha === headSha} onSave={act.reword} editRequest={editRequest} />
        )}
        <div className="author-line">
          <Avatar email={info.email} name={info.author} big />
          <div className="author-text">
            <div className="author-name">{info.author}</div>
            <div className="muted small">authored {when(info.time)}</div>
            {info.committer !== info.author && <div className="muted small">committed by {info.committer} {when(info.commitTime)}</div>}
          </div>
          {!stash && info.parents.length > 0 && (
            <div className="parents small">
              <span className="muted">parent{info.parents.length > 1 ? 's' : ''}:</span>
              {info.parents.map((p) => <button key={p} className="link mono" onClick={() => onSelectSha(p)}>{short(p)}</button>)}
            </div>
          )}
        </div>
      </div>
      <div className="change-counts">
        <span className="cc-list">
          {counts.modified > 0 && <span className="cc mod"><Icon name="edit" size={12} /> {counts.modified} modified</span>}
          {counts.added > 0 && <span className="cc add"><Icon name="plus" size={12} /> {counts.added} added</span>}
          {counts.deleted > 0 && <span className="cc del"><Icon name="minus" size={12} /> {counts.deleted} deleted</span>}
          {counts.renamed > 0 && <span className="cc ren"><Icon name="arrowRight" size={12} /> {counts.renamed} renamed</span>}
          {!files.length && <span className="muted">No file changes</span>}
        </span>
        <ViewToggle mode={fileView} setMode={setFileView} />
      </div>
      {picked.length > 1 && (
        <div className="selection-bar">
          <span>{picked.length} files selected</span>
          <span className="grow" />
          {!stash && <button className="btn-outline" onClick={() => act.restoreFiles(sha, picked.filter((f) => f.status !== 'D').map((f) => f.path))}>Restore</button>}
          <button className="icon-btn tiny" title="Clear selection" onClick={() => setSelected(new Set())}>✕</button>
        </div>
      )}
      <div className="file-scroll">
        <FileList files={files} mode={fileView} selected={selected} onSelect={setSelected}
          isActive={(f) => activeDiff?.kind === 'commit' && activeDiff.sha === sha && activeDiff.path === f.path}
          onOpen={(f) => onOpenDiff({ kind: 'commit', sha, path: f.path, orig: f.orig, status: f.status, label: stash ? stash.ref : short(sha) })}
          onContext={onFileMenu && ((e, f) => onFileMenu(e, f, { sha, stash, files: menuFiles(f) }))} />
      </div>
    </div>
  );
}
