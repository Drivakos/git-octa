import { useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import FileList, { ViewToggle } from './FileList.jsx';
import ResizeTop, { useSizes } from './ResizeTop.jsx';
import { keyLabel } from '../keys.js';
import { Spinner } from './Loading.jsx';

const OP_LABEL = { merge: 'Merge', 'cherry-pick': 'Cherry-pick', revert: 'Revert', rebase: 'Rebase' };
// "Merging <from> into <into>".
const OP_PHRASE = {
  merge: ['Merging', 'into'],
  rebase: ['Rebasing', 'onto'],
  'cherry-pick': ['Cherry-picking', 'onto'],
  revert: ['Reverting', 'on'],
};
const SUMMARY_LIMIT = 72;

function Group({ title, open, setOpen, action, children, tone, height, onResize }) {
  const sized = open && height;
  return (
    <div
      className={`file-group ${open ? 'grow' : ''} ${sized ? 'sized' : ''}`}
      style={sized ? { flexBasis: height } : undefined}
    >
      {open && onResize && <ResizeTop onResize={onResize} />}
      <div className={`group-head ${tone ?? ''}`}>
        <button className="group-toggle" aria-expanded={!!open} onClick={() => setOpen(!open)}>
          <Icon name="caret" size={12} className={open ? '' : 'rot-90'} />
          {title}
        </button>
        {action}
      </div>
      {open && <div className="file-scroll">{children}</div>}
    </div>
  );
}

// `summary` and `body` live in App: the summary is also the "Work in progress" message
// on the graph's WIP row, and Stash uses both as the stash's message.
export default function WipPanel({
  status,
  act,
  activeDiff,
  onOpenDiff,
  onEditConflict,
  onConflictMenu,
  onFileMenu,
  onFolderMenu,
  signing,
  fileView,
  setFileView,
  pushAfterCommit,
  setPushAfterCommit,
  repoPath,
  prefsEpoch,
  summary,
  setSummary,
  body,
  setBody,
  navRef,
  cursor,
}) {
  const [amend, setAmend] = useState(false);
  const [skipHooks, setSkipHooks] = useState(false);
  // Follows "Sign every commit" (commit.gpgsign) until changed here.
  const [sign, setSign] = useState(!!signing?.signCommits);
  useEffect(() => setSign(!!signing?.signCommits), [signing?.signCommits]);
  const [open, setOpen] = useState({ unstaged: true, staged: true, conflicted: true, options: false });
  const [sizes, setSize] = useSizes('wipSizes');
  const [sortAZ, setSortAZ] = useState(false);
  // Selected files (Ctrl/Shift+click), in one group at a time.
  const [sel, setSel] = useState({ group: null, paths: new Set() });
  const op = status?.operation;
  const [generating, setGenerating] = useState(false);
  const summaryRef = useRef(null);
  const generateRef = useRef(null);
  const commitRef = useRef(null);
  const amendRef = useRef(null);
  // The command palette, Ctrl+Shift+M and the graph's WIP row (Ctrl+Enter)
  // reach the message box through events.
  useEffect(() => {
    const focus = () => summaryRef.current?.focus();
    const ai = () => generateRef.current?.();
    const commitNow = () => commitRef.current?.();
    const commitAll = () => commitRef.current?.(true);
    const amendLast = () => {
      amendRef.current?.(true);
      focus();
    };
    window.addEventListener('octa:focus-commit', focus);
    window.addEventListener('octa:amend', amendLast);
    window.addEventListener('octa:ai-commit', ai);
    window.addEventListener('octa:commit', commitNow);
    window.addEventListener('octa:commit-all', commitAll);
    return () => {
      window.removeEventListener('octa:focus-commit', focus);
      window.removeEventListener('octa:amend', amendLast);
      window.removeEventListener('octa:ai-commit', ai);
      window.removeEventListener('octa:commit', commitNow);
      window.removeEventListener('octa:commit-all', commitAll);
    };
  }, []);
  // Preferences > Commit for this repository: a message template and defaults.
  const [repoPrefs, setRepoPrefs] = useState({});
  const template = repoPrefs.template?.apply ? repoPrefs.template : null;
  const fillTemplate = (t) => {
    setSummary(t?.summary ?? '');
    setBody(t?.body ?? '');
  };
  useEffect(() => {
    let live = true;
    api
      .repoSettings(repoPath)
      .then((r) => {
        if (!live) return;
        setRepoPrefs(r);
        setSkipHooks(!!r.skipHooks);
        if (r.template?.apply) {
          setSummary((cur) => cur || r.template.summary || '');
          setBody((cur) => cur || r.template.body || '');
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [repoPath, prefsEpoch]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!op) return;
    api
      .git('mergeMessage')
      .then((m) => {
        if (!m) return;
        const [first, ...rest] = m.split('\n');
        setSummary(first);
        setBody(rest.join('\n').trim());
      })
      .catch(() => {});
  }, [op]); // eslint-disable-line react-hooks/exhaustive-deps

  // The unstaged and staged files in the order the lists show them, for the
  // arrow keys (see stepFile in src/commands.jsx). A path can be in both, so
  // a file's key is its mode and its path.
  const unstagedOrder = useRef([]);
  const stagedOrder = useRef([]);
  const modeOf = (f) => (f.status === '?' ? 'untracked' : 'unstaged');
  useEffect(() => {
    if (!navRef || !status) return;
    const shown = (isOpen, order, list, mode) =>
      isOpen
        ? order.current
            .map((p) => list.find((f) => f.path === p))
            .filter(Boolean)
            .map((f) => ({ ...f, mode: mode(f) }))
        : [];
    const nav = {
      of: 'wip',
      files: () => [
        ...shown(open.unstaged, unstagedOrder, [...status.unstaged, ...status.untracked], modeOf),
        ...shown(open.staged, stagedOrder, status.staged, () => 'staged'),
      ],
      key: (f) => `${f.mode}:${f.path}`,
      open: (f) => onOpenDiff({ kind: 'wip', path: f.path, status: f.status, mode: f.mode }),
    };
    navRef.current = nav;
    return () => {
      if (navRef.current === nav) navRef.current = null;
    };
  });
  // The path the arrow keys are on, in the list for these modes.
  const cursorIn = (...modes) => {
    const at = cursor?.indexOf(':') ?? -1;
    return at > 0 && modes.includes(cursor.slice(0, at)) ? cursor.slice(at + 1) : null;
  };

  if (!status) return null;

  const sorted = (list) => (sortAZ ? [...list].sort((a, b) => a.path.localeCompare(b.path)) : list);
  const unstaged = sorted([...status.unstaged, ...status.untracked]);
  const staged = sorted(status.staged);
  const conflicted = status.conflicted;
  const selectedIn = (group, list) => (sel.group === group ? list.filter((f) => sel.paths.has(f.path)) : []);
  const picks = { unstaged: selectedIn('unstaged', unstaged), staged: selectedIn('staged', staged) };
  const selectProps = (group) => ({
    selected: sel.group === group ? sel.paths : null,
    onSelect: (paths) => setSel({ group, paths }),
  });
  // The context menu acts on the whole selection when the file is part of it.
  const menuFiles = (group, f) => (picks[group].length > 1 && sel.paths.has(f.path) ? picks[group] : [f]);
  const selectionBar = (group) => {
    const list = picks[group];
    if (list.length < 2) return null;
    const paths = list.map((f) => f.path);
    return (
      <div className="selection-bar">
        <span>{list.length} files selected</span>
        <span className="grow" />
        {group === 'unstaged' ? (
          <>
            <button className="btn-outline" onClick={() => act.discardFiles(list)}>
              Discard
            </button>
            <button className="btn-outline" onClick={() => act.stashFiles(paths)}>
              Stash
            </button>
            <button className="btn-outline green" onClick={() => act.stage(paths)}>
              Stage Selected
            </button>
          </>
        ) : (
          <>
            <button className="btn-outline" onClick={() => act.stashFiles(paths)}>
              Stash
            </button>
            <button className="btn-outline red" onClick={() => act.unstage(paths)}>
              Unstage Selected
            </button>
          </>
        )}
        <button
          className="icon-btn tiny"
          title="Clear selection"
          onClick={() => setSel({ group: null, paths: new Set() })}
        >
          ✕
        </button>
      </div>
    );
  };
  const isActive = (mode) => (f) =>
    activeDiff?.kind === 'wip' && activeDiff.path === f.path && activeDiff.mode === mode;
  const toggle = (key) => (v) => setOpen((o) => ({ ...o, [key]: v }));

  const toggleAmend = async (on) => {
    setAmend(on);
    if (on && !summary.trim() && !body.trim()) {
      const m = await api.git('lastMessage').catch(() => '');
      const [first, ...rest] = m.split('\n');
      setSummary(first ?? '');
      setBody(rest.join('\n').trim());
    }
  };

  const canCommit = summary.trim() && !conflicted.length && (staged.length || amend || op);

  // Ctrl+Shift+Enter: stage everything, then commit.
  const commit = async (all = false) => {
    const stageFirst = all === true && !amend && unstaged.length > 0;
    if (!(canCommit || (stageFirst && summary.trim() && !conflicted.length))) return;
    if (stageFirst && !(await act.stageAll())) return;
    // Preferences > Commit > Strip # comment lines from the message.
    const strip = (t) =>
      (repoPrefs.stripComments
        ? t
            .split('\n')
            .filter((l) => !l.startsWith('#'))
            .join('\n')
        : t
      ).trim();
    const message = [strip(summary), strip(body)].filter(Boolean).join('\n\n');
    if (await act.commit(message, amend, pushAfterCommit, skipHooks, sign)) {
      fillTemplate(template);
      setAmend(false);
      setSkipHooks(!!repoPrefs.skipHooks);
    }
  };

  commitRef.current = commit;
  amendRef.current = toggleAmend;

  // "Generate commit message with AI": staged changes (or, when
  // amending, the commit being amended) go to the configured provider.
  const canGenerate = !!(staged.length || (amend && status.oid));
  const generate = async () => {
    if (!canGenerate) {
      act.notify?.('There are no staged changes to describe. Stage some changes first.');
      return;
    }
    if (generating) return;
    setGenerating(true);
    try {
      const r = await act.aiCommitMessage(amend);
      if (r) {
        setSummary(r.summary);
        setBody(r.body);
      }
    } finally {
      setGenerating(false);
    }
  };
  generateRef.current = generate;

  const total = new Set([...unstaged, ...staged, ...conflicted].map((f) => f.path)).size;
  const n = staged.length;
  let commitLabel = amend
    ? 'Amend Last Commit'
    : op && (!n || op !== 'rebase')
      ? `Commit ${OP_LABEL[op]}`
      : n
        ? `Commit Changes to ${n} File${n === 1 ? '' : 's'}`
        : 'Stage Something to Commit';
  if (pushAfterCommit && (n || amend || op)) commitLabel += ' and Push';
  if (skipHooks && (n || amend || op)) commitLabel += ' (Skip Hooks)';

  return (
    <div className="panel wip-panel">
      <div className="wip-head">
        <button
          className="icon-btn tiny discard-all"
          title="Discard all changes"
          onClick={act.discardAll}
          disabled={!unstaged.length}
        >
          <Icon name="trash" size={14} />
        </button>
        {op ? (
          <span className="wip-title">
            {conflicted.length ? (
              <>
                <Icon name="warning" size={14} className="warn-icon" /> {OP_LABEL[op]} conflicts detected
              </>
            ) : (
              `${OP_LABEL[op]} in progress`
            )}
          </span>
        ) : (
          <span className="wip-title">
            {total} file change{total === 1 ? '' : 's'} on{' '}
            <span className="branch-pill">{status.branch ?? 'HEAD'}</span>
          </span>
        )}
      </div>
      {op && (
        <div className="op-line">
          {OP_PHRASE[op][0]} <span className="branch-pill from">{status.operationFrom}</span> {OP_PHRASE[op][1]}{' '}
          <span className="branch-pill">{status.operationInto}</span>
          {op === 'rebase' && status.rebaseStep && status.rebaseTotal && (
            <div className="op-step">
              Rebasing commit {status.rebaseStep} out of {status.rebaseTotal}
            </div>
          )}
          {status.setAside > 0 && (
            <div className="op-step" data-test="set-aside">
              {status.setAside === 1 ? '1 file' : `${status.setAside} files`} with your uncommitted changes set aside.
              They come back when you {op === 'rebase' ? 'finish or abort the rebase' : 'commit or abort'}.
            </div>
          )}
        </div>
      )}
      <div className="wip-tools">
        <button
          className={`icon-btn tiny ${sortAZ ? 'on' : ''}`}
          title="Sort files A–Z"
          onClick={() => setSortAZ((v) => !v)}
        >
          <Icon name="sort" size={14} />
        </button>
        <ViewToggle mode={fileView} setMode={setFileView} />
        <span className="wip-tools-spacer" />
      </div>

      {conflicted.length > 0 && (
        <Group
          title={`Conflicted Files (${conflicted.length})`}
          tone="conflict"
          open={open.conflicted}
          setOpen={toggle('conflicted')}
          action={
            <button className="btn-outline orange" onClick={() => act.markResolved(conflicted.map((f) => f.path))}>
              Mark all resolved
            </button>
          }
        >
          <FileList
            files={conflicted}
            mode={fileView}
            onOpen={(f) => onEditConflict(f.path)}
            onContext={onConflictMenu}
            pinnedActions
            onFolderContext={(e, dir, list) => onFolderMenu?.(e, dir, list, 'conflicted')}
            actionsFor={(f) => [{ label: 'Mark resolved', kind: 'orange', onClick: () => act.markResolved([f.path]) }]}
          />
        </Group>
      )}

      <Group
        title={`Unstaged (${unstaged.length})`}
        open={open.unstaged}
        setOpen={toggle('unstaged')}
        height={sizes.unstaged}
        onResize={conflicted.length > 0 ? (h) => setSize('unstaged', h) : undefined}
        action={
          unstaged.length > 0 && (
            <button className="btn-outline green" onClick={act.stageAll}>
              Stage All Changes
            </button>
          )
        }
      >
        {selectionBar('unstaged')}
        <FileList
          files={unstaged}
          mode={fileView}
          isActive={(f) => isActive(modeOf(f))(f)}
          {...selectProps('unstaged')}
          cursor={cursorIn('unstaged', 'untracked')}
          orderRef={unstagedOrder}
          onClose={() => onOpenDiff(null)}
          onOpen={(f) => onOpenDiff({ kind: 'wip', path: f.path, status: f.status, mode: modeOf(f) })}
          onContext={(e, f) => onFileMenu(e, f, modeOf(f), menuFiles('unstaged', f))}
          onFolderContext={(e, dir, list) => onFolderMenu?.(e, dir, list, 'unstaged')}
          actionsFor={(f) => [
            {
              label: 'Discard',
              icon: 'trash',
              title: 'Discard changes',
              kind: 'danger',
              onClick: () => act.discard(f),
            },
            { label: 'Stage File', kind: 'green', onClick: () => act.stage([f.path]) },
          ]}
        />
      </Group>

      <Group
        title={`Staged (${staged.length})`}
        open={open.staged}
        setOpen={toggle('staged')}
        height={sizes.staged}
        onResize={(h) => setSize('staged', h)}
        action={
          staged.length > 0 && (
            <button className="btn-outline red" onClick={act.unstageAll}>
              Unstage Everything
            </button>
          )
        }
      >
        {selectionBar('staged')}
        <FileList
          files={staged}
          mode={fileView}
          isActive={isActive('staged')}
          {...selectProps('staged')}
          cursor={cursorIn('staged')}
          orderRef={stagedOrder}
          onClose={() => onOpenDiff(null)}
          onOpen={(f) => onOpenDiff({ kind: 'wip', path: f.path, status: f.status, mode: 'staged' })}
          onContext={(e, f) => onFileMenu(e, f, 'staged', menuFiles('staged', f))}
          onFolderContext={(e, dir, list) => onFolderMenu?.(e, dir, list, 'staged')}
          actionsFor={(f) => [
            status.resolved?.includes(f.path)
              ? {
                  label: 'Mark conflicted',
                  kind: 'orange',
                  title: 'Undo Mark resolved',
                  onClick: () => act.markConflicted([f.path]),
                }
              : { label: 'Unstage File', kind: 'red', onClick: () => act.unstage([f.path]) },
          ]}
        />
      </Group>

      <div
        className={`commit-box ${sizes.commit ? 'sized' : ''}`}
        style={sizes.commit ? { flexBasis: sizes.commit } : undefined}
      >
        <ResizeTop min={160} onResize={(h) => setSize('commit', h)} />
        <div className="commit-tabs">
          <span className="commit-tab active">
            <Icon name="commit" size={14} /> Commit
          </span>
        </div>
        {status.oid && !status.branch && !op && (
          <div className="detached-warning" data-test="detached-warning">
            <strong>
              <Icon name="warning" size={13} /> No branch checked out (detached HEAD)
            </strong>
            <span>
              Commits you make here belong to no branch. Create a branch first to keep them once you check out something
              else.
            </span>
          </div>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={amend}
            disabled={!status.oid}
            onChange={(e) => toggleAmend(e.target.checked)}
          />
          Amend previous commit
        </label>
        <div className="message-box">
          <div className="summary-row">
            <input
              ref={summaryRef}
              className="summary"
              placeholder="Summary"
              aria-label="Commit summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && commit(e.shiftKey)}
            />
            <button
              className="ai-btn"
              disabled={!canGenerate || generating}
              onClick={generate}
              title={
                generating
                  ? 'Generating message…'
                  : canGenerate
                    ? 'Write the message with AI'
                    : 'No staged changes to describe'
              }
            >
              {generating ? <Spinner /> : <Icon name="sparkles" size={15} />}
            </button>
            <span
              className={`summary-count ${summary.length > SUMMARY_LIMIT ? 'over' : ''}`}
              title="Characters left for a summary that fits on one line"
            >
              {SUMMARY_LIMIT - summary.length}
            </span>
          </div>
          <textarea
            placeholder="Description"
            aria-label="Commit description"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && commit(e.shiftKey)}
          />
        </div>
        <div className="commit-options">
          <button
            className="group-toggle"
            aria-expanded={!!open.options}
            onClick={() => setOpen((o) => ({ ...o, options: !o.options }))}
          >
            <Icon name="caret" size={12} className={open.options ? '' : 'rot-90'} /> Commit options
          </button>
          {open.options && (
            <>
              <label className="check">
                <input
                  type="checkbox"
                  checked={pushAfterCommit}
                  onChange={(e) => setPushAfterCommit(e.target.checked)}
                />
                Push after committing
              </label>
              <label className="check" title="Commit without running the pre-commit and commit-msg hooks">
                <input type="checkbox" checked={skipHooks} onChange={(e) => setSkipHooks(e.target.checked)} />
                Skip Git hooks
              </label>
              <label
                className="check"
                title={
                  signing?.format === 'ssh'
                    ? `Sign with the SSH key ${signing.key}`
                    : signing?.key
                      ? `Sign with GPG key ${signing.key}`
                      : 'Sign with your GPG key (set it in Preferences > Commit Signing)'
                }
              >
                <input type="checkbox" checked={sign} onChange={(e) => setSign(e.target.checked)} />
                Sign commit ({signing?.format === 'ssh' ? 'SSH' : 'GPG'})
              </label>
            </>
          )}
        </div>
        {op === 'rebase' && !conflicted.length ? (
          <button className="commit-btn" onClick={act.rebaseContinue}>
            <Icon name="commit" size={15} /> Continue Rebase
          </button>
        ) : (
          <button
            className="commit-btn"
            disabled={!canCommit}
            onClick={() => commit()}
            title={keyLabel('Ctrl+Enter (Ctrl+Shift+Enter stages all changes first)')}
          >
            <Icon name="commit" size={15} /> {commitLabel}
          </button>
        )}
        {op === 'rebase' && (
          <button
            className="btn-outline abort-btn"
            title="Leave this commit out of the rebased branch"
            onClick={act.rebaseSkip}
          >
            Skip Commit
          </button>
        )}
        {op && (
          <button className="btn-outline red abort-btn" onClick={() => act.abort(op)}>
            Abort {OP_LABEL[op]}
          </button>
        )}
      </div>
    </div>
  );
}
