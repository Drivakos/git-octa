import { useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import { coauthors, reflogAction, short } from '../util.js';
import { formatDate } from '../datefmt.js';
import Avatar from './Avatar.jsx';
import FileList, { ViewToggle, countByKind } from './FileList.jsx';
import { Bar, Shape, Spinner } from './Loading.jsx';

// Preferences > UI Customization > Date/Time Format.
const when = (sec) => formatDate(sec, 'dateTime');

// Click-to-edit message box, for commits on the checked-out branch (see
// `rewordable` in App) and for stashes. Editing shows the
// summary with a character count and AI button, description, then
// Update Message / Cancel Amend. `single` (stashes) has no description.
const SUMMARY_LIMIT = 72;

function MessageBox({
  message,
  editable,
  onSave,
  onGenerate,
  single,
  editRequest,
  tip = 'Click to edit the last commit message',
}) {
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (editRequest && editable) setEditing(true);
  }, [editRequest, editable]);
  const [subject, ...rest] = message.split('\n');
  const description = rest.join('\n').trim();
  const [summary, setSummary] = useState(subject);
  const [body, setBody] = useState(description);
  const [generating, setGenerating] = useState(false);
  const area = useRef(null);
  // A grip under the box: drag to resize the description.
  const grip = (e) => {
    const el = area.current;
    if (!el) return;
    e.preventDefault();
    const y0 = e.clientY;
    const h0 = el.offsetHeight;
    const move = (m) => {
      el.style.height = `${Math.max(60, h0 + m.clientY - y0)}px`;
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const reset = () => {
    setSummary(subject);
    setBody(description);
  };
  useEffect(() => {
    reset();
    setEditing(false);
  }, [message]); // eslint-disable-line react-hooks/exhaustive-deps

  const draft = [summary.trim(), body.trim()].filter(Boolean).join('\n\n');
  const canSave = summary.trim() && draft !== message.trim();
  const cancel = () => {
    setEditing(false);
    reset();
  };
  const save = () => canSave && onSave(draft).then((ok) => ok && setEditing(false));
  const keys = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      cancel();
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save();
  };
  const generate = async () => {
    if (generating) return;
    setGenerating(true);
    try {
      const r = await onGenerate();
      if (r) {
        setSummary(r.summary);
        setBody(r.body ?? '');
      }
    } finally {
      setGenerating(false);
    }
  };

  if (editing) {
    return (
      <div className="reword">
        <div className={`message-box editing ${single ? 'single' : ''}`}>
          <div className="summary-row">
            <input
              className="summary"
              autoFocus
              spellCheck={false}
              placeholder="Summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              onKeyDown={keys}
            />
            <span className={`summary-count ${summary.length > SUMMARY_LIMIT ? 'over' : ''}`}>
              {SUMMARY_LIMIT - summary.length}
            </span>
            {onGenerate && (
              <button
                className="ai-btn"
                disabled={generating}
                onClick={generate}
                title={generating ? 'Generating message…' : 'Write the message with AI'}
              >
                {generating ? <Spinner /> : <Icon name="sparkles" size={15} />}
              </button>
            )}
          </div>
          {!single && (
            <textarea
              ref={area}
              placeholder="Description"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={keys}
            />
          )}
        </div>
        {!single && <div className="reword-grip" title="Drag to resize" onMouseDown={grip} />}
        <div className="reword-actions">
          <button className="btn-outline green" disabled={!canSave} onClick={save}>
            Update Message
          </button>
          <button className="btn-outline red" onClick={cancel}>
            Cancel Amend
          </button>
        </div>
      </div>
    );
  }
  return (
    <div
      className={`message-box view ${editable ? 'editable' : ''}`}
      title={editable ? tip : undefined}
      onClick={() => editable && setEditing(true)}
    >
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
      <button
        className={`sig-badge ${sig.valid ? 'good' : sig.status === 'B' ? 'bad' : 'unknown'}`}
        title={sig.message}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name={sig.valid ? 'check' : 'warning'} size={11} /> {label}
      </button>
      {open && (
        <div className="sig-details">
          <div className="sig-title">{sig.type === 'ssh' ? 'SSH' : 'GPG'} Signature Details</div>
          <div>{sig.message}</div>
          {sig.signer && (
            <div>
              <span className="muted">{sig.type === 'ssh' ? 'Signer:' : 'Primary User ID:'}</span> {sig.signer}
            </div>
          )}
          {sig.key && (
            <div>
              <span className="muted">{sig.type === 'ssh' ? 'Key:' : 'Key ID:'}</span>{' '}
              <span className="mono">{sig.key}</span>
            </div>
          )}
          {sig.trust && (
            <div>
              <span className="muted">Trust:</span> {sig.trust}
            </div>
          )}
        </div>
      )}
    </>
  );
}

// The panel while the commit loads: its sha, message, author and files.
const FILE_WIDTHS = [58, 72, 44, 66, 51];
function CommitPanelSkeleton({ sha, stash }) {
  return (
    <Shape className="panel commit-panel" label="Loading the commit">
      <div className="commit-head">
        {stash ? (
          <span>
            <Icon name="stash" size={13} /> {stash.ref}
          </span>
        ) : (
          <span>
            commit: <span className="mono sha-chip">{short(sha ?? '')}</span>
          </span>
        )}
      </div>
      <div className="commit-meta">
        <div className="message-box view">
          <div className="commit-subject sk-flow" style={{ fontSize: 15 }}>
            <Bar w="72%" h={13} />
          </div>
          <div className="sk-flow">
            <Bar w="90%" h={10} />
          </div>
          <div className="sk-flow">
            <Bar w="54%" h={10} />
          </div>
        </div>
        <div className="author-line">
          <div className="author-people">
            <div className="person">
              <Bar w={38} h={38} round />
              <div className="author-text">
                <div className="author-name sk-flow">
                  <Bar w={120} h={11} />
                </div>
                <div className="small sk-flow">
                  <Bar w={150} h={9} />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="change-counts">
        <span className="cc-list sk-flow">
          <Bar w={76} h={10} />
          <Bar w={60} h={10} />
        </span>
      </div>
      {FILE_WIDTHS.map((w, i) => (
        <div className="file-row" key={i} style={{ paddingLeft: 14 }}>
          <Bar w={14} h={14} style={{ borderRadius: 3 }} />
          <Bar w={`${w}%`} h={10} />
        </div>
      ))}
    </Shape>
  );
}

export default function CommitPanel({
  sha,
  stash,
  reflog,
  canReword,
  onRegroup,
  editRequest,
  activeDiff,
  onOpenDiff,
  onSelectSha,
  onFileMenu,
  act,
  fileView,
  setFileView,
  navRef,
  cursor,
}) {
  const [info, setInfo] = useState(null);
  const [files, setFiles] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [sortAZ, setSortAZ] = useState(false);

  useEffect(() => {
    let live = true;
    setInfo(null);
    setFiles(null);
    setError(null);
    Promise.all([api.git('commitInfo', sha), api.git('commitFiles', sha)])
      .then(([i, f]) => {
        if (live) {
          setInfo(i);
          setFiles(f);
        }
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [sha]);

  const open = (f) =>
    onOpenDiff({
      kind: 'commit',
      sha,
      path: f.path,
      orig: f.orig,
      status: f.status,
      label: stash ? stash.ref : short(sha),
    });
  // The files in the order the list shows them, for the arrow keys (see
  // stepFile in src/commands.jsx).
  const orderRef = useRef([]);
  useEffect(() => {
    if (!navRef || !files) return;
    const nav = {
      of: sha,
      files: () => orderRef.current.map((p) => files.find((f) => f.path === p)).filter(Boolean),
      key: (f) => f.path,
      open,
    };
    navRef.current = nav;
    return () => {
      if (navRef.current === nav) navRef.current = null;
    };
  });

  if (error)
    return (
      <div className="panel">
        <p className="error-text pad">{error}</p>
      </div>
    );
  if (!info) return <CommitPanelSkeleton sha={sha} stash={stash} />;

  const counts = countByKind(files);
  const coauthorList = stash ? [] : coauthors(info.message);
  const shown = sortAZ ? [...files].sort((a, b) => a.path.localeCompare(b.path)) : files;
  const picked = files.filter((f) => selected.has(f.path));
  // The context menu acts on the whole selection when the file is part of it.
  const menuFiles = (f) => (picked.length > 1 && selected.has(f.path) ? picked : [f]);

  return (
    <div className="panel commit-panel">
      <div className="commit-head">
        {stash ? (
          <span>
            <Icon name="stash" size={13} /> {stash.ref}
          </span>
        ) : (
          <span>
            commit: <span className="mono sha-chip">{short(info.sha)}</span>
            <button className="icon-btn tiny" title="Copy commit SHA" onClick={() => act.copy(info.sha)}>
              <Icon name="copy" size={13} />
            </button>
            {info.signature && <SignatureBadge sig={info.signature} />}
          </span>
        )}
        {onRegroup && (
          <button
            className="regroup-btn"
            title="Let AI regroup this commit's changes into a clean series of commits"
            onClick={onRegroup}
          >
            <Icon name="sparkles" size={14} />
            <span className="regroup-label">Regroup commit with AI</span>
          </button>
        )}
      </div>
      <div className="commit-meta">
        {reflog && (
          <>
            <div className="reflog-about">
              <Icon name="list" size={13} /> {reflog.selector}: {reflogAction(reflog.action)}
            </div>
            <div className="stash-actions">
              <button className="btn-outline" onClick={() => act.checkoutCommit(sha)}>
                Check Out
              </button>
              <button className="btn-outline green" onClick={() => act.recoveryBranch(sha)}>
                Create Branch
              </button>
              {!reflog.lost && (
                <button className="btn-outline" onClick={() => act.revealCommit(sha)}>
                  Show in Graph
                </button>
              )}
            </div>
            {reflog.lost && (
              <p className="muted small" data-test="reflog-lost-note">
                This commit is on no branch any more. Create a branch to keep it; git may delete it in a few weeks
                otherwise.
              </p>
            )}
          </>
        )}
        {stash && (
          <div className="stash-actions">
            <button className="btn-outline green" onClick={() => act.stashApply(stash)}>
              Apply Stash
            </button>
            <button className="btn-outline" onClick={() => act.stashPop(stash)}>
              Pop Stash
            </button>
            <button className="btn-outline red" onClick={() => act.stashDrop(stash)}>
              Delete Stash
            </button>
          </div>
        )}
        {stash ? (
          <MessageBox
            message={stash.message.replace(/^(?:WIP on|On) [^:]+: /, '')}
            editable
            single
            tip="Click to rename this stash"
            onSave={(text) => act.stashRenameTo(stash, text.replace(/\s*\n\s*/g, ' '))}
          />
        ) : (
          <MessageBox
            message={info.message}
            editable={canReword}
            onSave={(text) => act.reword(sha, text)}
            onGenerate={() => act.aiCommitMessage(sha)}
            editRequest={editRequest}
          />
        )}
        <div className="author-line">
          <div className="author-people">
            <div className="person">
              <Avatar email={info.email} name={info.author} big />
              <div className="author-text">
                <div className="author-name" title={info.email}>
                  {info.author}
                </div>
                <div className="muted small">authored {when(info.time)}</div>
              </div>
            </div>
            {coauthorList.length > 0 && (
              <div className="coauthors">
                <span className="muted small">Co-authors:</span>
                {coauthorList.map((c, i) => (
                  <span key={i} className="coauthor" title={c.email}>
                    <Avatar email={c.email} name={c.name} size={20} />
                    <span className="coauthor-name">{c.name || c.email}</span>
                  </span>
                ))}
              </div>
            )}
            {(info.committer !== info.author || info.committerEmail !== info.email) && (
              <div className="person">
                <Avatar email={info.committerEmail} name={info.committer} big />
                <div className="author-text">
                  <div className="author-name" title={info.committerEmail}>
                    {info.committer}
                  </div>
                  <div className="muted small">committed {when(info.commitTime)}</div>
                </div>
              </div>
            )}
          </div>
          {!stash && info.parents.length > 0 && (
            <div className="parents small">
              <span className="muted">parent{info.parents.length > 1 ? 's' : ''}:</span>
              {info.parents.map((p) => (
                <button key={p} className="link mono" onClick={() => onSelectSha(p)}>
                  {short(p)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="change-counts">
        <span className="cc-list">
          {counts.modified > 0 && (
            <span className="cc mod" title={`${counts.modified} modified`}>
              <Icon name="edit" size={12} /> {counts.modified}
              <span className="cc-word"> modified</span>
            </span>
          )}
          {counts.added > 0 && (
            <span className="cc add" title={`${counts.added} added`}>
              <Icon name="plus" size={12} /> {counts.added}
              <span className="cc-word"> added</span>
            </span>
          )}
          {counts.deleted > 0 && (
            <span className="cc del" title={`${counts.deleted} deleted`}>
              <Icon name="minus" size={12} /> {counts.deleted}
              <span className="cc-word"> deleted</span>
            </span>
          )}
          {counts.renamed > 0 && (
            <span className="cc ren" title={`${counts.renamed} renamed`}>
              <Icon name="arrowRight" size={12} /> {counts.renamed}
              <span className="cc-word"> renamed</span>
            </span>
          )}
          {!files.length && <span className="muted">No file changes</span>}
        </span>
        <span className="cc-tools">
          <button
            className={`icon-btn tiny ${sortAZ ? 'on' : ''}`}
            title="Sort by filename"
            onClick={() => setSortAZ((v) => !v)}
          >
            <Icon name="sort" size={14} />
          </button>
          <ViewToggle mode={fileView} setMode={setFileView} />
        </span>
      </div>
      {picked.length > 1 && (
        <div className="selection-bar">
          <span>{picked.length} files selected</span>
          <span className="grow" />
          {!stash && (
            <button
              className="btn-outline"
              onClick={() =>
                act.restoreFiles(
                  sha,
                  picked.filter((f) => f.status !== 'D').map((f) => f.path),
                )
              }
            >
              Restore
            </button>
          )}
          <button className="icon-btn tiny" title="Clear selection" onClick={() => setSelected(new Set())}>
            ✕
          </button>
        </div>
      )}
      <div className="file-scroll">
        <FileList
          files={shown}
          mode={fileView}
          selected={selected}
          onSelect={setSelected}
          isActive={(f) => activeDiff?.kind === 'commit' && activeDiff.sha === sha && activeDiff.path === f.path}
          onClose={() => onOpenDiff(null)}
          onOpen={open}
          cursor={cursor}
          orderRef={orderRef}
          onContext={onFileMenu && ((e, f) => onFileMenu(e, f, { sha, stash, files: menuFiles(f) }))}
          onFolderContext={
            onFileMenu && ((e, dir, list) => onFileMenu(e, list[0], { sha, stash, files: list, folder: dir }))
          }
        />
      </div>
    </div>
  );
}
