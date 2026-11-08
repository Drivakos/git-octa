import { Suspense } from 'react';
import WipPanel from './WipPanel.jsx';
import CommitPanel from './CommitPanel.jsx';
import MultiCommitPanel from './MultiCommitPanel.jsx';
import SubmodulePanel from './SubmodulePanel.jsx';
import RecoveryPanel, { RecoveryGone } from './RecoveryPanel.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';
import { HostingPanelSkeleton } from './PanelSkeletons.jsx';
import { IssuePanel, PullRequestPanel } from './LazyPanels.js';

// The panel on the right: the details of whatever the graph or the left
// panel has selected (uncommitted changes, one or more commits, a stash, a
// reflog entry, a recovery point, a submodule, a pull request or an issue).
//
// `files`: what every file list here shares (the open diff, opening one, Path
// or Tree view); `nav`: the file the arrow keys are on (selection.js);
// `wip`: the commit message being written (useWipDraft).
export default function DetailsPanel({
  selection,
  setSelection,
  data,
  repo,
  repoPath,
  act,
  menus,
  files,
  nav,
  wip,
  pushAfterCommit,
  setPushAfterCommit,
  prefsEpoch,
  editRequest,
  editConflict,
  rewordable,
  regroupable,
  commitOf,
  selectedCommits,
  hostingRepo,
  onSelectSha,
}) {
  const status = data?.status;
  const stash = selection.type === 'stash' ? data?.stashes.find((s) => s.ref === selection.ref) : null;
  const recoveryPoint = selection.type === 'recovery' ? data?.recovery?.find((p) => p.ref === selection.ref) : null;
  const backToWip = () => setSelection({ type: 'wip' });
  return (
    <aside className="right">
      {selection.type === 'wip' && (
        <WipPanel
          status={status}
          act={act}
          {...files}
          onEditConflict={editConflict}
          onConflictMenu={menus.conflict}
          onFileMenu={menus.wipFile}
          onFolderMenu={menus.wipFolder}
          signing={data?.signing}
          pushAfterCommit={pushAfterCommit}
          setPushAfterCommit={setPushAfterCommit}
          repoPath={repoPath}
          prefsEpoch={prefsEpoch}
          summary={wip.wipMessage}
          setSummary={wip.setWipMessage}
          body={wip.wipBody}
          setBody={wip.setWipBody}
          {...nav}
        />
      )}
      {selection.type === 'commit' && (
        <CommitPanel
          key={selection.sha}
          sha={selection.sha}
          canReword={rewordable.has(selection.sha)}
          onRegroup={regroupable([commitOf(selection.sha)]) ? () => act.regroup([commitOf(selection.sha)]) : null}
          editRequest={editRequest}
          act={act}
          {...files}
          onSelectSha={onSelectSha}
          onFileMenu={menus.commitFile}
          {...nav}
        />
      )}
      {selection.type === 'commits' && selectedCommits.length > 1 && (
        <MultiCommitPanel
          commits={selectedCommits}
          act={act}
          onRegroup={regroupable(selectedCommits) ? () => act.regroup(selectedCommits) : null}
          {...files}
          onSelectSha={onSelectSha}
        />
      )}
      {selection.type === 'stash' && stash && (
        <CommitPanel
          key={stash.sha}
          sha={stash.sha}
          stash={stash}
          act={act}
          {...files}
          onSelectSha={onSelectSha}
          onFileMenu={menus.commitFile}
          {...nav}
        />
      )}
      {selection.type === 'reflog' && (
        <CommitPanel
          key={selection.entry.selector + selection.sha}
          sha={selection.sha}
          reflog={selection.entry}
          act={act}
          {...files}
          onSelectSha={onSelectSha}
          onFileMenu={menus.commitFile}
          {...nav}
        />
      )}
      {selection.type === 'recovery' && recoveryPoint && (
        <RecoveryPanel
          key={recoveryPoint.ref}
          point={recoveryPoint}
          branch={status?.branch}
          refreshKey={status}
          act={act}
          {...files}
          {...nav}
        />
      )}
      {selection.type === 'recovery' && data && !recoveryPoint && <RecoveryGone />}
      {selection.type === 'stash' && !stash && (
        <div className="panel">
          <p className="muted pad">That stash no longer exists.</p>
        </div>
      )}
      {selection.type === 'submodule' && (
        <SubmodulePanel
          path={selection.path}
          repoName={repo?.name ?? ''}
          refreshKey={data}
          act={act}
          onClose={backToWip}
        />
      )}
      {selection.type === 'pr' && hostingRepo && (
        <ErrorBoundary key={`pr:${selection.remote}#${selection.number}`} label="this pull request" onClose={backToWip}>
          <Suspense fallback={<HostingPanelSkeleton kind="pr" number={selection.number} />}>
            <PullRequestPanel
              key={`${selection.remote}#${selection.number}`}
              repo={hostingRepo}
              number={selection.number}
              act={act}
              inGraph={(sha) => !!data?.log.some((c) => c.sha === sha)}
              onSelectSha={onSelectSha}
              onClose={backToWip}
              {...files}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      {selection.type === 'issue' && hostingRepo && (
        <ErrorBoundary key={`issue:${selection.remote}#${selection.number}`} label="this issue" onClose={backToWip}>
          <Suspense fallback={<HostingPanelSkeleton kind="issue" number={selection.number} />}>
            <IssuePanel
              key={`${selection.remote}#${selection.number}`}
              repo={hostingRepo}
              number={selection.number}
              act={act}
              refs={data?.refs}
              status={status}
              onSelectSha={onSelectSha}
              onClose={backToWip}
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </aside>
  );
}
