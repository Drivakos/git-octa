import { useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import { short } from '../util.js';
import { formatDate } from '../datefmt.js';
import FileList, { ViewToggle, countByKind } from './FileList.jsx';
import { Bar, Shape } from './Loading.jsx';

// A recovery point (selection.type 'recovery'): what Git Octa saved before a
// coding agent discarded or rewrote something. Shows how the files differ now,
// the commits it kept, and the ways back: restore files, put the branch back,
// keep a commit on a branch.

const FILE_WIDTHS = [58, 72, 44, 66];

// The point's header: what happened and when. Shared with the skeleton, which
// knows it already from the left panel.
function Head({ point }) {
  return (
    <>
      <div className="commit-head">
        <span>
          <Icon name="history" size={13} /> Recovery point
        </span>
      </div>
      <div className="recovery-about">
        <div className="commit-subject">Before {point.label}</div>
        <div className="muted small">
          Saved {formatDate(point.time, 'dateTime')}
          {point.branch ? ` on ${point.branch}` : ''}
          {point.head ? ` at ${short(point.head)}` : ''}
        </div>
      </div>
    </>
  );
}

function FilesSkeleton() {
  return (
    <>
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
    </>
  );
}

// A commit the point kept: the subject once it loads, and Create Branch.
function KeptCommit({ sha, act, suggestion, note }) {
  const [subject, setSubject] = useState(null);
  useEffect(() => {
    let live = true;
    api
      .git('commitInfo', sha)
      .then((i) => live && setSubject(i.message.split('\n')[0]))
      .catch(() => live && setSubject(''));
    return () => {
      live = false;
    };
  }, [sha]);
  return (
    <div className="recovery-kept">
      <span className="mono sha-chip">{short(sha)}</span>
      <span className="recovery-kept-subject" title={subject ?? undefined}>
        {subject === null ? <Bar w="60%" h={10} /> : subject}
      </span>
      {note && <span className="muted small">{note}</span>}
      <button className="btn-outline" onClick={() => act.recoveryBranch(sha, suggestion)}>
        Create Branch
      </button>
    </div>
  );
}

export default function RecoveryPanel({
  point,
  branch,
  refreshKey,
  act,
  activeDiff,
  onOpenDiff,
  fileView,
  setFileView,
  navRef,
  cursor,
}) {
  const [changes, setChanges] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(new Set());

  // How the working copy differs from the point, again after each refresh.
  useEffect(() => {
    let live = true;
    api
      .git('recoveryChanges', point.ref)
      .then((c) => live && (setChanges(c), setError(null)))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [point.ref, refreshKey]);

  // Files new since aren't in the point: nothing to restore or compare.
  const files = changes?.filter((f) => f.status !== 'A') ?? null;
  const newSince = changes ? changes.length - files.length : 0;
  const label = `${short(point.sha)} ↔ working copy`;
  const open = (f) => onOpenDiff({ kind: 'compare', sha: point.sha, path: f.path, status: f.status, label });
  const orderRef = useRef([]);
  useEffect(() => {
    if (!navRef || !files) return;
    const nav = {
      of: point.sha,
      files: () => orderRef.current.map((p) => files.find((f) => f.path === p)).filter(Boolean),
      key: (f) => f.path,
      open,
    };
    navRef.current = nav;
    return () => {
      if (navRef.current === nav) navRef.current = null;
    };
  });

  const canRollBack = !!point.head && !!point.branch && point.branch === branch;
  // A deleted branch's name, from the label ("deleting branch feature at 1a2b3c4d").
  const deleted = /^deleting branch (\S+) at /.exec(point.label)?.[1] ?? '';
  const picked = files?.filter((f) => selected.has(f.path)) ?? [];
  const counts = files ? countByKind(files) : null;

  return (
    <div className="panel commit-panel recovery-panel">
      <Head point={point} />
      <div className="commit-meta">
        <div className="stash-actions">
          {canRollBack && (
            <button className="btn-outline green" onClick={() => act.recoveryRollback(point)}>
              Put {point.branch} Back
            </button>
          )}
          <button className="btn-outline" onClick={() => act.recoveryRestoreFiles(point)} disabled={!files?.length}>
            Restore All Files
          </button>
          <button className="btn-outline red" onClick={() => act.recoveryDelete(point)}>
            Delete
          </button>
          <button className="btn-outline" onClick={() => act.recoveryCleanUp()} data-test="recovery-clean-up">
            Clean Up…
          </button>
        </div>
        <p className="muted small">Kept until you delete it.</p>
        {point.branch && !canRollBack && (
          <p className="muted small">Check out {point.branch} to put it back the way it was.</p>
        )}
        {(point.head || point.removed.length > 0) && (
          <div className="recovery-kept-list">
            <div className="muted small">Commits it keeps</div>
            {point.head && (
              <KeptCommit
                sha={point.head}
                act={act}
                suggestion=""
                note={point.branch ? `${point.branch} was here` : 'HEAD was here'}
              />
            )}
            {point.removed.map((sha) => (
              <KeptCommit key={sha} sha={sha} act={act} suggestion={deleted} note="removed" />
            ))}
          </div>
        )}
      </div>
      {error ? (
        <p className="error-text pad">{error}</p>
      ) : !files ? (
        <Shape label="Comparing with your files">
          <FilesSkeleton />
        </Shape>
      ) : (
        <>
          <div className="change-counts">
            <span className="cc-list">
              {counts.modified > 0 && (
                <span className="cc mod" title={`${counts.modified} changed since`}>
                  <Icon name="edit" size={12} /> {counts.modified}
                  <span className="cc-word"> changed since</span>
                </span>
              )}
              {counts.deleted > 0 && (
                <span className="cc del" title={`${counts.deleted} gone since`}>
                  <Icon name="minus" size={12} /> {counts.deleted}
                  <span className="cc-word"> gone since</span>
                </span>
              )}
              {!files.length && <span className="muted">Your files match this point</span>}
            </span>
            <span className="cc-tools">
              <ViewToggle mode={fileView} setMode={setFileView} />
            </span>
          </div>
          {newSince > 0 && (
            <p className="muted small pad">
              {newSince === 1 ? '1 file is' : `${newSince} files are`} new since. Restoring files leaves{' '}
              {newSince === 1 ? 'it' : 'them'} alone.
            </p>
          )}
          {picked.length > 1 && (
            <div className="selection-bar">
              <span>{picked.length} files selected</span>
              <span className="grow" />
              <button
                className="btn-outline"
                onClick={() =>
                  act.recoveryRestoreFiles(
                    point,
                    picked.map((f) => f.path),
                  )
                }
              >
                Restore
              </button>
              <button className="icon-btn tiny" title="Clear selection" onClick={() => setSelected(new Set())}>
                ✕
              </button>
            </div>
          )}
          <div className="file-scroll">
            <FileList
              files={files}
              mode={fileView}
              selected={selected}
              onSelect={setSelected}
              isActive={(f) =>
                activeDiff?.kind === 'compare' && activeDiff.sha === point.sha && activeDiff.path === f.path
              }
              onClose={() => onOpenDiff(null)}
              onOpen={open}
              cursor={cursor}
              orderRef={orderRef}
              actionsFor={(f) => [
                {
                  label: 'Restore',
                  title: `Put ${f.path} back the way it was`,
                  onClick: () => act.recoveryRestoreFiles(point, [f.path]),
                },
              ]}
            />
          </div>
        </>
      )}
    </div>
  );
}

// While the left panel's list of points hasn't caught up with a selection.
export function RecoveryGone() {
  return (
    <div className="panel">
      <p className="muted pad">That recovery point no longer exists.</p>
    </div>
  );
}
