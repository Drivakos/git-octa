import { useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import { formatDate } from '../datefmt.js';
import { hostLink, issueBranchName } from '../hosting.js';
import FileList, { ViewToggle } from './FileList.jsx';
import { Spinner } from './Loading.jsx';
import { HostingBodySkeleton } from './PanelSkeletons.jsx';

// The pull request and issue views (the right panel, in place of
// the commit details) and its Create Pull Request panel, for a hosted remote
// (GitHub, Bitbucket Cloud or Data Center). `repo` is its entry in the hosting
// list; its `features` say what its host has (labels, assignees, reopening…).

const when = (iso) => (iso ? formatDate(Date.parse(iso) / 1000, 'dateTime') : '');

// GitHub and Bitbucket render bodies to HTML. DOMPurify keeps only the
// markup Markdown produces; links and images must be http(s), mailto or #,
// task-list checkboxes are read-only and links open in the browser.
const MARKDOWN_TAGS = (
  'a abbr b blockquote br caption cite code col colgroup dd del details div dl dt em figcaption figure ' +
  'h1 h2 h3 h4 h5 h6 hr i img input ins kbd li mark ol p pre q rp rt ruby s samp small span strike strong ' +
  'sub summary sup table tbody td tfoot th thead tr tt u ul var'
).split(' ');
const MARKDOWN_ATTRS = 'align alt checked class colspan dir height href open rowspan src start title type width'.split(
  ' ',
);
const CLASSES = new Set(['task-list-item']);

function sanitize(html) {
  const body = DOMPurify.sanitize(html ?? '', {
    ALLOWED_TAGS: MARKDOWN_TAGS,
    ALLOWED_ATTR: MARKDOWN_ATTRS,
    RETURN_DOM: true,
  });
  for (const el of body.querySelectorAll('*')) {
    for (const name of ['href', 'src']) {
      if (el.hasAttribute(name) && !/^(https?:|mailto:|#)/i.test(el.getAttribute(name).trim()))
        el.removeAttribute(name);
    }
    if (el.hasAttribute('class')) {
      const kept = [...el.classList].filter((c) => CLASSES.has(c));
      if (kept.length) el.setAttribute('class', kept.join(' '));
      else el.removeAttribute('class');
    }
    if (el.tagName === 'INPUT') {
      if (el.type !== 'checkbox') el.remove();
      else el.setAttribute('disabled', '');
    }
    if (el.tagName === 'A') {
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noreferrer');
    }
  }
  return body.innerHTML;
}

export function Markdown({ html, text, empty = 'No description provided.' }) {
  const clean = useMemo(() => (html ? sanitize(html) : null), [html]);
  if (clean) return <div className="md" dangerouslySetInnerHTML={{ __html: clean }} />;
  if (text?.trim()) return <div className="md plain">{text}</div>;
  return <div className="md muted">{empty}</div>;
}

function GhAvatar({ user, size = 20 }) {
  if (!user?.avatar)
    return (
      <span className="gh-avatar" style={{ width: size, height: size }}>
        {user?.login?.[0]?.toUpperCase() ?? '?'}
      </span>
    );
  return <img className="gh-avatar" src={user.avatar} width={size} height={size} alt="" />;
}

const STATE = {
  open: ['Open', 'open'],
  draft: ['Draft', 'draft'],
  merged: ['Merged', 'merged'],
  closed: ['Closed', 'closed'],
};
function StateBadge({ state }) {
  const [label, cls] = STATE[state] ?? STATE.open;
  return <span className={`gh-state ${cls}`}>{label}</span>;
}

function Field({ label, children }) {
  return (
    <div className="gh-field">
      <div className="gh-field-label">{label}</div>
      <div className="gh-field-value">{children}</div>
    </div>
  );
}

const people = (list) => (list.length ? list.join(', ') : <span className="muted">None</span>);
const labelChips = (list) =>
  list.length ? (
    list.map((l) => (
      <span key={l} className="gh-label">
        {l}
      </span>
    ))
  ) : (
    <span className="muted">None</span>
  );

// Comments and reviews, oldest first, with a box to add a comment.
function Timeline({ items, onComment }) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const verb = {
    APPROVED: 'approved',
    CHANGES_REQUESTED: 'requested changes',
    COMMENTED: 'reviewed',
    DISMISSED: 'reviewed',
    PENDING: 'started a review',
  };
  const submit = async () => {
    setBusy(true);
    try {
      await onComment(draft);
      setDraft('');
    } catch {
      /* reported by the caller */
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="gh-timeline">
      {items.map((c) => (
        <div
          key={`${c.state ?? 'c'}-${c.id}`}
          className={`gh-comment ${c.state ? `review ${c.state.toLowerCase()}` : ''}`}
        >
          <div className="gh-comment-head">
            <GhAvatar user={c.user} />
            <b>{c.user?.login ?? 'unknown user'}</b>
            <span className="muted">
              {c.state ? (verb[c.state] ?? 'reviewed') : 'commented'} {when(c.created)}
            </span>
          </div>
          {(c.html || c.body) && <Markdown html={c.html} text={c.body} empty="" />}
        </div>
      ))}
      <div className="gh-add-comment">
        <textarea
          rows={3}
          placeholder="Add a comment"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={busy}
        />
        <button className="btn-outline" disabled={busy || !draft.trim()} onClick={submit}>
          Add Comment
        </button>
      </div>
    </div>
  );
}

// Loads one pull request or issue; `reload` fetches it again.
function useDetails(action, remote, number) {
  const [state, setState] = useState({ data: null, error: null });
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    let live = true;
    setState((s) => (s.data?.number === number ? s : { data: null, error: null }));
    api
      .hosting(remote, action, number)
      .then((data) => live && setState({ data, error: null }))
      .catch((e) => live && setState({ data: null, error: e.message }));
    return () => {
      live = false;
    };
  }, [action, remote, number, epoch]);
  return [state.data, state.error, () => setEpoch((n) => n + 1)];
}

function PanelHead({ icon, title, url, onRefresh, onClose, act }) {
  return (
    <div className="commit-head gh-head">
      <span>
        <Icon name={icon} size={13} /> {title}
      </span>
      <span className="gh-head-actions">
        <button className="icon-btn tiny" title="Open in browser" onClick={() => act.openUrl(url)}>
          <Icon name="external" size={13} />
        </button>
        <button className="icon-btn tiny" title="Copy link" onClick={() => act.copy(url)}>
          <Icon name="copy" size={13} />
        </button>
        <button className="icon-btn tiny" title="Refresh" onClick={onRefresh}>
          <Icon name="refresh" size={13} />
        </button>
        <button className="icon-btn tiny" title="Close" onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </span>
    </div>
  );
}

const CHECK_ICON = { success: ['check', 'ok'], failure: ['close', 'bad'], pending: ['history', 'pending'] };

function BuildStatus({ checks, act }) {
  if (!checks.length) return null;
  const n = (s) => checks.filter((c) => c.state === s).length;
  const [ok, failed, pending] = [n('success'), n('failure'), n('pending')];
  const summary =
    failed === checks.length
      ? 'Every check failed'
      : failed
        ? 'Not every check passed'
        : pending
          ? 'Some checks are still running'
          : 'Every check passed';
  const parts = [ok && `${ok} successful`, failed && `${failed} failed`, pending && `${pending} pending`]
    .filter(Boolean)
    .join(', ');
  return (
    <div className="gh-block">
      <div className="gh-block-title">Build Status</div>
      <div className={`gh-checks-summary ${failed ? 'bad' : pending ? 'pending' : 'ok'}`}>
        {summary}
        <span className="muted"> · {parts}</span>
      </div>
      {checks.map((c, i) => (
        <div
          key={`${c.name}-${i}`}
          className={`gh-check ${c.url ? 'link' : ''}`}
          onClick={() => c.url && act.openUrl(c.url)}
          title={c.url ? 'View in browser' : undefined}
        >
          <span className={`gh-check-icon ${CHECK_ICON[c.state]?.[1] ?? 'pending'}`}>
            <Icon name={CHECK_ICON[c.state]?.[0] ?? 'history'} size={12} />
          </span>
          <span className="item-name">{c.name}</span>
        </div>
      ))}
    </div>
  );
}

// Reviewers: who approved or asked for changes (latest review each), and who
// is still asked to review.
function reviewerStates(pr) {
  const latest = new Map();
  for (const r of pr.reviews)
    if (r.user && r.state !== 'COMMENTED' && r.state !== 'PENDING') latest.set(r.user.login, r.state);
  for (const r of pr.reviews)
    if (r.user && !latest.has(r.user.login) && r.state === 'COMMENTED') latest.set(r.user.login, r.state);
  const out = [...latest].map(([login, state]) => ({ login, state }));
  for (const login of pr.reviewers) if (!latest.has(login)) out.push({ login, state: 'REQUESTED' });
  return out;
}
const REVIEW_TEXT = {
  APPROVED: ['approved', 'ok'],
  CHANGES_REQUESTED: ['requested changes', 'bad'],
  COMMENTED: ['commented', ''],
  DISMISSED: ['dismissed', ''],
  REQUESTED: ['pending', 'pending'],
};

const MERGE_METHODS = [
  ['merge', 'Merge commit', 'Joins this branch into the base branch with a new merge commit.'],
  ['squash', 'Squash and merge', 'Folds this branch into one new commit on the base branch.'],
  ['rebase', 'Rebase and merge', 'Replays each commit of this branch on top of the base branch.'],
  ['ff', 'Fast-forward', 'The base branch will move to this branch’s head, without a merge commit.'],
];
// Rebasing and fast-forwarding keep the branch's own commits, so there is no message to write.
const hasMessage = (method) => method === 'merge' || method === 'squash';

// Each host's own wording for a merge commit.
function mergeTitle(repo, pr) {
  if (repo.provider.startsWith('github'))
    return `Merge pull request #${pr.number} from ${pr.head.owner ?? repo.slug.split('/')[0]}/${pr.head.ref}`;
  if (repo.provider.startsWith('gitlab')) return `Merge branch '${pr.head.ref}' into '${pr.base.ref}'`;
  if (repo.provider === 'azure') return `Merged PR ${pr.number}: ${pr.title}`;
  return `Merged in ${pr.head.ref} (pull request #${pr.number})`;
}
// What closing a pull request is called there.
const CLOSE_WORD = { bitbucket: 'Decline', 'bitbucket-dc': 'Decline', azure: 'Abandon' };

function MergeForm({ pr, repo, info, act, onDone }) {
  // Bitbucket Cloud allows methods per target branch, so the pull request says.
  const allowed = pr.mergeMethods ?? info.mergeMethods;
  const methods = MERGE_METHODS.filter(([m]) => allowed[m]);
  const [method, setMethod] = useState(methods[0]?.[0] ?? 'merge');
  const defaultTitle = method === 'squash' ? `${pr.title} (#${pr.number})` : mergeTitle(repo, pr);
  const [title, setTitle] = useState(null);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [merged, setMerged] = useState(false);
  if (!methods.length) return null;
  const conflict = pr.mergeableState === 'dirty';
  const blocked = pr.draft || pr.mergeable === false;
  const header = MERGE_METHODS.find(([m]) => m === method);
  const merge = async () => {
    setBusy(true);
    try {
      await api.hosting(repo.remote, 'merge', pr.number, {
        method,
        title: title ?? defaultTitle,
        message: message ?? (method === 'squash' ? '' : pr.title),
        sha: pr.head.sha,
      });
      setMerged(true);
      act.refreshHosting();
      onDone();
    } catch (e) {
      act.toastError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (merged || pr.state === 'merged') {
    const sameRepo = !pr.head.repo || pr.head.repo.toLowerCase() === repo.slug.toLowerCase();
    return (
      <div className="gh-block gh-merged">
        <div className="ok-text">Pull request merged</div>
        {sameRepo && (
          <>
            <div className="muted small">
              Its changes are in, so <span className="ref-chip">{pr.head.ref}</span> is no longer needed.
            </div>
            <button
              className="btn-outline red"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await api.hosting(repo.remote, 'deleteBranch', pr.head.ref);
                  act.toast(`Deleted ${pr.head.ref} on ${repo.providerName}`);
                } catch (e) {
                  act.toastError(e.message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Delete branch
            </button>
          </>
        )}
      </div>
    );
  }
  return (
    <div className="gh-block">
      <div className="gh-block-title">Merge Pull Request</div>
      {conflict && <div className="warn-text">Merging would conflict</div>}
      {pr.draft && <div className="muted small">Draft: mark it ready to merge</div>}
      {(pr.blockers ?? []).map((b) => (
        <div key={b} className="warn-text small">
          {b}
        </div>
      ))}
      <select
        value={method}
        onChange={(e) => {
          setMethod(e.target.value);
          setTitle(null);
          setMessage(null);
        }}
        disabled={busy}
      >
        {methods.map(([m, label]) => (
          <option key={m} value={m}>
            {label}
          </option>
        ))}
      </select>
      <div className="muted small">{header[2]}</div>
      {hasMessage(method) && (
        <>
          <input
            value={title ?? defaultTitle}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Merge commit summary"
            disabled={busy}
          />
          <textarea
            rows={3}
            value={message ?? (method === 'squash' ? '' : pr.title)}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Extra details (optional)"
            disabled={busy}
          />
        </>
      )}
      <button className="btn-outline green" disabled={busy || blocked} onClick={merge}>
        Confirm {header[1]}
      </button>
    </div>
  );
}

function ReviewForm({ pr, repo, act, onDone }) {
  const [event, setEvent] = useState('COMMENT');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const options = [
    ['COMMENT', 'Comment', 'Leave comments without approving.'],
    ['APPROVE', 'Approve', 'Sign off on the changes so they can merge.'],
    ['REQUEST_CHANGES', 'Request Changes', 'Ask for changes before this can merge.'],
  ].filter(([v]) => v !== 'REQUEST_CHANGES' || repo.features.requestChanges !== false);
  const submit = async () => {
    setBusy(true);
    try {
      await api.hosting(repo.remote, 'review', pr.number, event, body);
      setBody('');
      act.toast('Review submitted');
      onDone();
    } catch (e) {
      act.toastError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="gh-block">
      <div className="gh-block-title">Submit a Review</div>
      <textarea
        rows={3}
        placeholder="Leave a comment"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        disabled={busy}
      />
      {options.map(([v, label, sub]) => (
        <label key={v} className="gh-radio">
          <input
            type="radio"
            name={`review-${pr.number}`}
            checked={event === v}
            onChange={() => setEvent(v)}
            disabled={busy}
          />
          <span>
            <b>{label}</b>
            <span className="muted small"> {sub}</span>
          </span>
        </label>
      ))}
      <button className="btn-outline green" disabled={busy || (event !== 'APPROVE' && !body.trim())} onClick={submit}>
        Submit Review
      </button>
    </div>
  );
}

export function PullRequestPanel({
  repo,
  number,
  act,
  inGraph,
  onSelectSha,
  onClose,
  activeDiff,
  onOpenDiff,
  fileView,
  setFileView,
}) {
  const [pr, error, reload] = useDetails('pullRequest', repo.remote, number);
  const [info, setInfo] = useState(null);
  const [base, setBase] = useState(null);
  useEffect(() => {
    api
      .hosting(repo.remote, 'repoInfo')
      .then(setInfo)
      .catch(() => setInfo(null));
  }, [repo.remote]);
  // Its changes come from this repository when both commits are fetched.
  useEffect(() => {
    setBase(null);
    if (pr?.base.sha && pr.head.sha)
      api
        .git('mergeBase', pr.base.sha, pr.head.sha)
        .then(setBase)
        .catch(() => setBase(null));
  }, [pr?.base.sha, pr?.head.sha]);
  const url = hostLink(repo, 'pull', { n: number });
  const { features } = repo;
  // Bitbucket declines pull requests and Azure DevOps abandons them.
  const close = CLOSE_WORD[repo.provider] ?? 'Close';
  const head = (
    <PanelHead icon="pr" title={`Pull Request #${number}`} url={url} onRefresh={reload} onClose={onClose} act={act} />
  );
  if (error)
    return (
      <div className="panel">
        {head}
        <p className="error-text pad">{error}</p>
      </div>
    );
  if (!pr)
    return (
      <div className="panel gh-panel">
        {head}
        <HostingBodySkeleton kind="pr" />
      </div>
    );

  const state = pr.state === 'open' && pr.draft ? 'draft' : pr.state;
  const fork = pr.head.repo && pr.head.repo.toLowerCase() !== repo.slug.toLowerCase();
  const files = pr.files.map((f) => ({
    path: f.path,
    orig: f.orig,
    status: { added: 'A', removed: 'D', renamed: 'R', copied: 'C' }[f.status] ?? 'M',
  }));
  const timeline = [...pr.comments, ...pr.reviews].sort((a, b) => Date.parse(a.created) - Date.parse(b.created));
  const comment = async (body) => {
    try {
      await api.hosting(repo.remote, 'comment', number, body, 'pr');
      reload();
    } catch (e) {
      act.toastError(e.message);
      throw e;
    }
  };
  const setState = async (next) => {
    try {
      await api.hosting(repo.remote, 'setState', number, 'pr', next);
      reload();
      act.refreshHosting();
    } catch (e) {
      act.toastError(e.message);
    }
  };
  return (
    <div className="panel gh-panel" data-test="pr-panel">
      {head}
      <div className="gh-scroll">
        <div className="gh-title">
          <StateBadge state={state} /> <span>{pr.title}</span> <span className="muted">#{pr.number}</span>
        </div>
        <div className="gh-sub">
          <GhAvatar user={{ login: pr.author, avatar: pr.avatar }} />
          <span>
            <b>{pr.author}</b> wants to merge{' '}
            <span
              className={`ref-chip ${inGraph(pr.head.sha) ? 'link' : ''}`}
              title={
                inGraph(pr.head.sha) ? 'Click to open, double-click to switch to it.' : 'Double-click to switch to it.'
              }
              onClick={() => inGraph(pr.head.sha) && onSelectSha(pr.head.sha)}
              onDoubleClick={() => act.checkoutPullRequest(pr, repo)}
            >
              {fork ? `${pr.head.owner}:` : ''}
              {pr.head.ref}
            </span>{' '}
            into <span className="ref-chip">{pr.base.ref}</span>
          </span>
        </div>
        {!inGraph(pr.head.sha) && pr.state === 'open' && (
          <div className="muted small gh-note">
            The head of this pull request is not in your local graph yet. Fetch to bring this repository up to date.
          </div>
        )}
        <div className="gh-actions">
          <button className="btn-outline" onClick={() => act.checkoutPullRequest(pr, repo)}>
            Checkout {pr.head.ref}
          </button>
          {pr.state === 'open' && (
            <button className="btn-outline" onClick={() => setState('closed')}>
              {close} pull request
            </button>
          )}
          {pr.state === 'closed' && features.reopen && (
            <button className="btn-outline" onClick={() => setState('open')}>
              Reopen pull request
            </button>
          )}
        </div>
        <div className="muted small gh-stats">
          {pr.stats.commits} commit{pr.stats.commits === 1 ? '' : 's'} · {pr.stats.files} file
          {pr.stats.files === 1 ? '' : 's'} changed
          {pr.stats.additions != null && (
            <>
              {' '}
              · <span className="add-text">+{pr.stats.additions}</span>{' '}
              <span className="del-text">−{pr.stats.deletions}</span>
            </>
          )}
        </div>
        <BuildStatus checks={pr.checks} act={act} />
        <div className="gh-block">
          <Field label="Reviewers">
            {reviewerStates(pr).length ? (
              reviewerStates(pr).map((r) => (
                <div key={r.login} className="gh-reviewer">
                  <span>{r.login}</span>{' '}
                  <span className={`small ${REVIEW_TEXT[r.state]?.[1] ?? ''}`}>{REVIEW_TEXT[r.state]?.[0] ?? ''}</span>
                </div>
              ))
            ) : (
              <span className="muted">None</span>
            )}
          </Field>
          {features.assignees && <Field label="Assignees">{people(pr.assignees)}</Field>}
          {features.labels && <Field label="Labels">{labelChips(pr.labels)}</Field>}
          {pr.milestone && <Field label="Milestone">{pr.milestone}</Field>}
        </div>
        <div className="gh-block">
          <div className="gh-block-title">Description</div>
          <Markdown html={pr.html} text={pr.body} />
        </div>
        <div className="change-counts">
          <span className="cc-list">{files.length === 1 ? '1 file changed' : `${files.length} files changed`}</span>
          <ViewToggle mode={fileView} setMode={setFileView} />
        </div>
        <div className="gh-files">
          <FileList
            files={files}
            mode={fileView}
            isActive={(f) =>
              activeDiff?.kind === 'range' && activeDiff.to === pr.head.sha && activeDiff.path === f.path
            }
            onClose={() => onOpenDiff(null)}
            onOpen={(f) =>
              base
                ? onOpenDiff({
                    kind: 'range',
                    from: base,
                    to: pr.head.sha,
                    path: f.path,
                    orig: f.orig,
                    status: f.status,
                    label: `#${pr.number}`,
                  })
                : act.openUrl(hostLink(repo, 'files', { n: pr.number }))
            }
          />
        </div>
        {pr.state === 'open' && info?.canPush && (
          <MergeForm key={pr.head.sha} pr={pr} repo={repo} info={info} act={act} onDone={reload} />
        )}
        {pr.state === 'merged' && (
          <MergeForm pr={pr} repo={repo} info={info ?? { mergeMethods: { merge: true } }} act={act} onDone={reload} />
        )}
        {pr.state === 'open' && <ReviewForm pr={pr} repo={repo} act={act} onDone={reload} />}
        <div className="gh-block-title gh-timeline-title">Activity</div>
        <Timeline items={timeline} onComment={comment} />
      </div>
    </div>
  );
}

export function IssuePanel({ repo, number, act, refs, status, onSelectSha, onClose }) {
  const [issue, error, reload] = useDetails('issue', repo.remote, number);
  const [name, setName] = useState(null);
  const [baseOn, setBaseOn] = useState(null);
  const url = hostLink(repo, 'issue', { n: number });
  const head = (
    <PanelHead icon="issue" title={`Issue #${number}`} url={url} onRefresh={reload} onClose={onClose} act={act} />
  );
  if (error)
    return (
      <div className="panel">
        {head}
        <p className="error-text pad">{error}</p>
      </div>
    );
  if (!issue)
    return (
      <div className="panel gh-panel">
        {head}
        <HostingBodySkeleton kind="issue" />
      </div>
    );

  const local = refs?.local ?? [];
  const linked = local.filter((b) => b.name.split('/').pop().startsWith(`${number}-`));
  const base = baseOn ?? status?.branch ?? local[0]?.name ?? '';
  const comment = async (body) => {
    try {
      await api.hosting(repo.remote, 'comment', number, body, 'issue');
      reload();
    } catch (e) {
      act.toastError(e.message);
      throw e;
    }
  };
  const setState = async (next) => {
    try {
      await api.hosting(repo.remote, 'setState', number, 'issue', next);
      reload();
      act.refreshHosting();
    } catch (e) {
      act.toastError(e.message);
    }
  };
  const branchName = name ?? issueBranchName(issue);
  return (
    <div className="panel gh-panel" data-test="issue-panel">
      {head}
      <div className="gh-scroll">
        <div className="gh-title">
          <StateBadge state={issue.state} /> <span>{issue.title}</span> <span className="muted">#{issue.number}</span>
        </div>
        <div className="gh-sub">
          <span>
            Created by <b>{issue.author}</b> {when(issue.created)}
          </span>
        </div>
        <div className="gh-actions">
          {issue.state === 'open' ? (
            <button className="btn-outline" onClick={() => setState('closed')}>
              Close issue
            </button>
          ) : (
            <button className="btn-outline" onClick={() => setState('open')}>
              Reopen issue
            </button>
          )}
        </div>
        <div className="gh-block">
          <Field label="State">{issue.state === 'open' ? 'Open' : 'Closed'}</Field>
          <Field label="Assignees">{people(issue.assignees)}</Field>
          <Field label="Labels">{labelChips(issue.labels)}</Field>
          {issue.milestone && <Field label="Milestone">{issue.milestone}</Field>}
        </div>
        <div className="gh-block">
          <div className="gh-block-title">Description</div>
          <Markdown html={issue.html} text={issue.body} />
        </div>
        <div className="gh-block">
          <div className="gh-block-title">Branches</div>
          {linked.map((b) => (
            <div
              key={b.name}
              className="gh-check link"
              title="Click to open, double-click to switch to it."
              onClick={() => onSelectSha(b.sha)}
              onDoubleClick={() => !b.current && act.checkout(b.name)}
            >
              <span className="item-check">
                <Icon name={b.current ? 'check' : 'branch'} size={12} />
              </span>
              <span className="item-name">{b.name}</span>
            </div>
          ))}
          <label className="gh-input-label">Branch name</label>
          <input
            value={branchName}
            placeholder="e.g. fix/login-timeout"
            onChange={(e) => setName(e.target.value)}
            data-test="issue-branch-name"
          />
          <label className="gh-input-label">Start from</label>
          <select value={base} onChange={(e) => setBaseOn(e.target.value)}>
            {local.map((b) => (
              <option key={b.name} value={b.name}>
                {b.name}
              </option>
            ))}
          </select>
          <button
            className="btn-outline green"
            disabled={!branchName.trim() || !base}
            onClick={() => {
              const sha = local.find((b) => b.name === base)?.sha;
              act.doCreateBranch(branchName.trim(), sha, true);
              setName(null);
            }}
          >
            Create branch
          </button>
        </div>
        <div className="gh-block-title gh-timeline-title">Comments</div>
        <Timeline items={issue.comments} onComment={comment} />
      </div>
    </div>
  );
}

// Chips with a picker for the names not chosen yet.
function PickMany({ label, placeholder, options, value, onChange }) {
  const rest = options.filter((o) => !value.includes(o));
  return (
    <div className="gh-pick">
      <label className="gh-input-label">{label}</label>
      <div className="gh-chips">
        {value.map((v) => (
          <span key={v} className="gh-label">
            {v}{' '}
            <button
              className="icon-btn tiny"
              title={`Remove ${v}`}
              onClick={() => onChange(value.filter((x) => x !== v))}
            >
              <Icon name="close" size={10} />
            </button>
          </span>
        ))}
        <select
          value=""
          onChange={(e) => e.target.value && onChange([...value, e.target.value])}
          disabled={!rest.length}
        >
          <option value="">{rest.length ? placeholder : options.length ? 'All added' : 'None found'}</option>
          {rest.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

// The Create Pull Request panel: from a branch on one hosted remote to a
// branch on another of the same host (or the same remote), with title,
// description, template, reviewers, assignees and labels (GitHub) and draft.
// `from` / `to` ({ remote, branch }) preset the head and base, e.g. for a
// branch dragged onto another.
export function CreatePullRequest({ hosting, refs, log, branch, from: presetFrom, to: presetTo, act, onClose }) {
  const remotes = hosting.remotes;
  const branchesOf = (remote) => (refs?.remote ?? []).filter((b) => b.remote === remote && b.branch !== 'HEAD');
  const up = refs?.local.find((b) => b.name === branch)?.upstream;
  const upRemote =
    up && remotes.filter((r) => up.startsWith(`${r.remote}/`)).sort((a, b) => b.remote.length - a.remote.length)[0];
  const [fromRemote, setFromRemote] = useState(presetFrom?.remote ?? upRemote?.remote ?? remotes[0].remote);

  const [fromBranch, setFromBranch] = useState(
    presetFrom?.branch ?? (upRemote ? up.slice(upRemote.remote.length + 1) : ''),
  );
  const fromPreset = presetFrom?.remote ?? upRemote?.remote ?? remotes[0].remote;
  const providerOf = (name) => remotes.find((r) => r.remote === name)?.provider;
  const [toRemote, setToRemote] = useState(
    presetTo?.remote ?? remotes.find((r) => r.provider === providerOf(fromPreset))?.remote ?? remotes[0].remote,
  );
  const [toBranch, setToBranch] = useState(presetTo?.branch ?? '');
  const [info, setInfo] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [title, setTitle] = useState(null);
  const [body, setBody] = useState(null);
  const [reviewers, setReviewers] = useState([]);
  const [assignees, setAssignees] = useState([]);
  const [labels, setLabels] = useState([]);
  const [draft, setDraft] = useState(false);
  const [busy, setBusy] = useState(false);
  const to = remotes.find((r) => r.remote === toRemote);
  const from = remotes.find((r) => r.remote === fromRemote);
  // A pull request stays on one host.
  const targets = remotes.filter((r) => r.provider === from.provider);
  const { features } = to;

  useEffect(() => {
    setInfo(null);
    api
      .hosting(toRemote, 'repoInfo')
      .then((i) => {
        setInfo(i);
        setToBranch((b) => b || i.defaultBranch);
      })
      .catch((e) => setInfo({ error: e.message, labels: [], assignees: [], mergeMethods: {} }));
  }, [toRemote]);
  useEffect(() => {
    api
      .prTemplates()
      .then(setTemplates)
      .catch(() => setTemplates([]));
  }, []);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && !document.querySelector('.modal') && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const fromSha = branchesOf(fromRemote).find((b) => b.branch === fromBranch)?.sha;
  const defaultTitle =
    log?.find((c) => c.sha === fromSha)?.subject ??
    fromBranch.replace(/[-_/]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
  const defaultBody = templates.length === 1 ? templates[0].body : '';
  const head =
    from.slug.toLowerCase() === to.slug.toLowerCase() ? fromBranch : `${from.slug.split('/')[0]}:${fromBranch}`;
  const ready =
    fromBranch && toBranch && (title ?? defaultTitle).trim() && !(from.slug === to.slug && fromBranch === toBranch);

  const create = async () => {
    setBusy(true);
    try {
      const r = await api.hosting(toRemote, 'createPullRequest', {
        head,
        headBranch: fromBranch,
        headRepo: from.slug,
        base: toBranch,
        title: (title ?? defaultTitle).trim(),
        body: body ?? defaultBody,
        draft,
        reviewers,
        assignees,
        labels,
      });
      act.toast('Pull request opened');
      for (const w of r.warnings) act.toastError(w);
      act.refreshHosting();
      act.selectPullRequest(to, r.number);
      onClose();
    } catch (e) {
      act.toastError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="slidey" data-test="create-pr">
      <div className="slidey-head">
        <span>
          <Icon name="pr" size={14} /> Create Pull Request
        </span>
        <button className="icon-btn tiny" title="Close" onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </div>
      <div className="slidey-body">
        <div className="gh-pair">
          <div>
            <label className="gh-input-label">From Repo</label>
            <select
              value={fromRemote}
              onChange={(e) => {
                setFromRemote(e.target.value);
                setFromBranch('');
                if (providerOf(e.target.value) !== to.provider) {
                  setToRemote(remotes.find((r) => r.provider === providerOf(e.target.value)).remote);
                  setToBranch('');
                }
              }}
            >
              {remotes.map((r) => (
                <option key={r.remote} value={r.remote}>
                  {r.remote} ({r.slug})
                </option>
              ))}
            </select>
            <select value={fromBranch} onChange={(e) => setFromBranch(e.target.value)} data-test="pr-from-branch">
              <option value="">Select a branch…</option>
              {branchesOf(fromRemote).map((b) => (
                <option key={b.name} value={b.branch}>
                  {b.branch}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="gh-input-label">To Repo</label>
            <select
              value={toRemote}
              onChange={(e) => {
                setToRemote(e.target.value);
                setToBranch('');
              }}
            >
              {targets.map((r) => (
                <option key={r.remote} value={r.remote}>
                  {r.remote} ({r.slug})
                </option>
              ))}
            </select>
            <select value={toBranch} onChange={(e) => setToBranch(e.target.value)} data-test="pr-to-branch">
              <option value="">Select a branch…</option>
              {[
                ...new Set([
                  ...(info?.defaultBranch ? [info.defaultBranch] : []),
                  ...branchesOf(toRemote).map((b) => b.branch),
                ]),
              ].map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
        </div>
        {!fromBranch && (
          <div className="muted small">
            Push your branch to a {from.providerName} remote first; pull requests are made from remote branches.
          </div>
        )}
        {info?.error && <div className="error-text small">{info.error}</div>}
        <label className="gh-input-label">Title</label>
        <input
          value={title ?? defaultTitle}
          placeholder="Pull request title"
          onChange={(e) => setTitle(e.target.value)}
          data-test="pr-title"
        />
        {templates.length > 1 && (
          <>
            <label className="gh-input-label">Template</label>
            <select
              value=""
              onChange={(e) => {
                const t = templates.find((x) => x.name === e.target.value);
                if (t) setBody(t.body);
              }}
            >
              <option value="">Add template...</option>
              {templates.map((t) => (
                <option key={t.name} value={t.name}>
                  {t.name}
                </option>
              ))}
            </select>
          </>
        )}
        <label className="gh-input-label">Description</label>
        <textarea
          rows={8}
          value={body ?? defaultBody}
          placeholder="Pull request description"
          onChange={(e) => setBody(e.target.value)}
          data-test="pr-body"
        />
        <PickMany
          label="Reviewers"
          placeholder="Add reviewers..."
          options={(info?.assignees ?? []).filter((a) => a !== to.user)}
          value={reviewers}
          onChange={setReviewers}
        />
        {features.assignees && (
          <PickMany
            label="Assignees"
            placeholder="Add assignees..."
            options={info?.assignees ?? []}
            value={assignees}
            onChange={setAssignees}
          />
        )}
        {features.labels && (
          <PickMany
            label="Labels"
            placeholder="Add labels..."
            options={info?.labels ?? []}
            value={labels}
            onChange={setLabels}
          />
        )}
        {features.draft && (
          <label className="check gh-draft">
            <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} /> Submit as draft
          </label>
        )}
      </div>
      <div className="slidey-foot">
        <button
          className="link small"
          onClick={() => act.openUrl(hostLink(to, 'compare', { base: toBranch, head, branch: fromBranch }))}
          disabled={!fromBranch}
        >
          Continue editing on {to.providerName}
        </button>
        <span className="grow" />
        <button className="btn-outline" onClick={onClose}>
          Cancel
        </button>
        <button className="btn-outline green" disabled={busy || !ready} onClick={create}>
          {busy ? <Spinner /> : null} Create Pull Request
        </button>
      </div>
    </div>
  );
}
