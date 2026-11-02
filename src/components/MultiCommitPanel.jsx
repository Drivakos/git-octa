import { useEffect, useMemo, useState } from 'react';
import * as api from '../api.js';
import { combinedRange } from '../multi.js';
import { short } from '../util.js';
import Avatar from './Avatar.jsx';
import Icon from '../icons.jsx';
import FileList, { ViewToggle } from './FileList.jsx';
import { BusyBar } from './Loading.jsx';

// The panel for several selected commits: the commits, what can be done
// with them, and their combined diff when they form one change.
export default function MultiCommitPanel({
  commits,
  act,
  onRegroup,
  activeDiff,
  onOpenDiff,
  onSelectSha,
  fileView,
  setFileView,
}) {
  const key = commits.map((c) => c.sha).join(',');
  // Keyed on the selection: the array itself is rebuilt on every render.
  const range = useMemo(() => combinedRange(commits), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const [files, setFiles] = useState(null);
  const [error, setError] = useState(null);
  const label = range ? `${range.from ? short(range.from) : 'start'} → ${short(range.to)}` : '';

  useEffect(() => {
    let live = true;
    setFiles(null);
    setError(null);
    if (range)
      api
        .git('rangeFiles', range.from, range.to)
        .then((f) => live && setFiles(f))
        .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [range]);

  const n = commits.length;
  return (
    <div className="panel commit-panel multi-commit">
      <div className="commit-head">
        <span>{n} commits selected</span>
      </div>
      <div className="multi-actions">
        {onRegroup && (
          <button
            className="btn-outline regroup-btn"
            onClick={onRegroup}
            title="AI splits and regroups the changes in these commits into new commits. You review the result before anything changes."
          >
            <Icon name="sparkles" size={14} /> Regroup {n} commits with AI
          </button>
        )}
        <button
          className="btn-outline"
          onClick={() => act.cherryPickMany(commits)}
          title="Copy these commits onto the current branch, oldest first. You choose whether to commit them or only stage the changes."
        >
          Cherry pick {n} commits
        </button>
        <button
          className="btn-outline"
          onClick={() => act.revertMany(commits)}
          title="Add new commits that undo the changes of these commits, newest first. The original commits stay in the history."
        >
          Revert {n} commits
        </button>
        <button
          className="btn-outline"
          onClick={() => act.rebaseSelection(commits, 'squash')}
          title="Combine these commits into one, keeping all their messages. Rewrites the branch's history."
        >
          Squash {n} commits
        </button>
        <button
          className="btn-outline red"
          onClick={() => act.rebaseSelection(commits, 'drop')}
          title="Remove these commits and their changes from the branch. Rewrites the branch's history."
        >
          Drop {n} commits
        </button>
        <button
          className="btn-outline"
          onClick={() => act.moveCommits(commits, 'up')}
          title="Move these commits one place newer, above the commit that comes after them. Rewrites the branch's history."
        >
          Move {n} commits up
        </button>
        <button
          className="btn-outline"
          onClick={() => act.moveCommits(commits, 'down')}
          title="Move these commits one place older, below the commit that comes before them. Rewrites the branch's history."
        >
          Move {n} commits down
        </button>
        <button
          className="btn-outline"
          onClick={() => act.createPatches(commits)}
          title="Save these commits to one .patch file, which git am can apply to another repository."
        >
          Save commits as a patch
        </button>
      </div>
      <div className="multi-list">
        {commits.map((c) => (
          <button
            key={c.sha}
            className="history-item"
            onClick={() => onSelectSha(c.sha)}
            title="Select only this commit"
          >
            <Avatar email={c.email} name={c.author} />
            <span className="history-text">
              <span className="history-subject">{c.subject}</span>
              <span className="muted small">
                {c.author} · <span className="mono">{short(c.sha)}</span>
              </span>
            </span>
          </button>
        ))}
      </div>
      {range ? (
        <>
          <div className="change-counts">
            <span className="cc-list muted">
              {files ? `${files.length} files changed, ${label}` : <BusyBar inline label="Loading the changed files" />}
            </span>
            <ViewToggle mode={fileView} setMode={setFileView} />
          </div>
          {error && <p className="error-text pad">{error}</p>}
          <div className="file-scroll">
            {files && (
              <FileList
                files={files}
                mode={fileView}
                isActive={(f) =>
                  activeDiff?.kind === 'range' &&
                  activeDiff.to === range.to &&
                  activeDiff.from === range.from &&
                  activeDiff.path === f.path
                }
                onClose={() => onOpenDiff(null)}
                onOpen={(f) =>
                  onOpenDiff({
                    kind: 'range',
                    from: range.from,
                    to: range.to,
                    path: f.path,
                    orig: f.orig,
                    status: f.status,
                    label,
                  })
                }
              />
            )}
          </div>
        </>
      ) : (
        <p className="muted pad small">
          There's no single diff for these commits. To see one, select commits that follow one another with no merge
          commits among them, or exactly two commits.
        </p>
      )}
    </div>
  );
}
