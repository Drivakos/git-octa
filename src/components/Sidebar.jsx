import { Fragment, createContext, useContext, useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import Icon from '../icons.jsx';
import { fullDate, reflogAction, relTime, short, trackCounts } from '../util.js';
import { defaultIssueFilters, defaultPullRequestFilters, hostLink, issuesTitle, matches } from '../hosting.js';
import { dragSource, dropTarget } from '../dnd.js';
import ResizeTop, { useSizes } from './ResizeTop.jsx';
import { keyLabel } from '../keys.js';
import { Bar, Shape } from './Loading.jsx';
import AgentChip from './AgentChip.jsx';

// Heights the user dragged open sections to.
const Sizes = createContext({ sizes: {}, setSize: () => {} });

// A ref count: one number, or "shown/all" while they differ.
function Count({ value }) {
  if (value == null) return null;
  const [n, all] = Array.isArray(value) ? value : [value, value];
  return (
    <span className="count">
      {n === all ? (
        n
      ) : (
        <>
          <b>{n}</b>/<span>{all}</span>
        </>
      )}
    </span>
  );
}

// The warning shown in place of the Remote section's icon.
const FETCH_FAILED = 'Background fetch failed. Run Fetch to see the error.';

function Section({ id, icon, warning, title, count, collapsed, toggle, action, onContext, children }) {
  const { sizes, setSize } = useContext(Sizes);
  const height = collapsed ? undefined : sizes[id];
  return (
    <section
      className={`side-section ${collapsed ? '' : 'open'} ${height ? 'sized' : ''}`}
      style={height ? { flexBasis: height } : undefined}
    >
      {!collapsed && <ResizeTop min={72} onResize={(h) => setSize(id, h)} />}
      <div
        className="side-head"
        role="button"
        tabIndex={0}
        aria-expanded={!collapsed}
        onClick={() => toggle(id)}
        onContextMenu={onContext}
      >
        <Icon name="chevron" size={12} className={collapsed ? '' : 'rot90'} />
        {warning ? (
          <span className="side-warning" title={warning} data-test={`${id}-warning`}>
            <Icon name="warning" size={14} />
          </span>
        ) : (
          <Icon name={icon} size={14} />
        )}
        <span className="side-title">{title}</span>
        {action && (
          <button
            className="icon-btn tiny side-action"
            title={action.title}
            onClick={(e) => {
              e.stopPropagation();
              if (collapsed) toggle(id);
              action.onClick(e);
            }}
          >
            <Icon name="plus" size={13} />
          </button>
        )}
        <Count value={count} />
      </div>
      {!collapsed && <div className="side-items">{children}</div>}
    </section>
  );
}

// The left panel collapses to an icon strip while a file is open.
function Rail({ refs, stashes, hosting, fetchFailed, onExpand }) {
  const issueRemotes = (hosting?.remotes ?? []).filter((r) => r.features.issues);
  const items = [
    ['laptop', 'Local', refs.local.length],
    fetchFailed ? ['warning', 'Remote', refs.remote.length, FETCH_FAILED] : ['cloud', 'Remote', refs.remote.length],
    ['tag', 'Tags', refs.tags.length],
    ['stash', 'Stashes', stashes?.length ?? 0],
    ...(hosting?.remotes.length
      ? [['pr', 'Pull Requests', hosting.remotes.reduce((n, r) => n + r.pulls.length, 0)]]
      : []),
    ...(issueRemotes.length
      ? [['issue', issuesTitle(issueRemotes), issueRemotes.reduce((n, r) => n + r.issues.length, 0)]]
      : []),
  ];
  return (
    <aside className="sidebar rail">
      <button className="rail-btn expand" title="Show the left panel" onClick={onExpand}>
        <Icon name="chevron" size={14} />
      </button>
      {items.map(([icon, title, count, warning]) => (
        <button
          key={title}
          className={`rail-btn ${warning ? 'warning' : ''}`}
          title={warning ?? title}
          onClick={onExpand}
        >
          <Icon name={icon} size={16} />
          <span>{count}</span>
        </button>
      ))}
    </aside>
  );
}

// The eye on a branch row hides it from the graph; focused branches are the
// only ones the graph shows.
function ViewToggle({ refname, current, refView, act }) {
  const hidden = refView.hide.includes(refname);
  const focused = refView.focus.includes(refname);
  const dimmed = hidden || (refView.focus.length > 0 && !focused && !current);
  return (
    <span className={`ref-view ${hidden || focused ? 'on' : ''}`} onClick={(e) => e.stopPropagation()}>
      {focused ? (
        <button className="icon-btn tiny" title="Stop focusing" onClick={() => act.toggleFocus(refname)}>
          <Icon name="focus" size={12} />
        </button>
      ) : (
        <button
          className="icon-btn tiny"
          title={hidden ? 'Show in graph' : current ? 'The checked-out branch is always shown' : 'Hide from graph'}
          disabled={current && !hidden}
          onClick={() => act.toggleHide(refname)}
        >
          <Icon name={dimmed ? 'eyeOff' : 'eye'} size={12} />
        </button>
      )}
    </span>
  );
}

// A remote's badge: its host's mark (GitHub, GitLab, Bitbucket, Azure DevOps), else its initial.
const PROVIDER_ICON = {
  github: 'github',
  'github-es': 'github',
  gitlab: 'gitlab',
  'gitlab-sm': 'gitlab',
  bitbucket: 'bitbucket',
  'bitbucket-dc': 'bitbucket',
  azure: 'azure',
};
function RemoteAvatar({ name, provider }) {
  if (PROVIDER_ICON[provider])
    return (
      <span className="remote-avatar hosted">
        <Icon name={PROVIDER_ICON[provider]} size={12} />
      </span>
    );
  return <span className="remote-avatar">{name[0]?.toUpperCase()}</span>;
}
// Before the hosting list loads, a remote's provider from its URL alone
// (self-hosted servers are only known to the main process).
const providerOfUrl = (url) =>
  /github\.com[:/]/i.test(url)
    ? 'github'
    : /bitbucket\.org[:/]/i.test(url)
      ? 'bitbucket'
      : /gitlab\.com[:/]/i.test(url)
        ? 'gitlab'
        : /(?:dev\.azure\.com|visualstudio\.com)[:/]/i.test(url)
          ? 'azure'
          : null;

const FLOW_KINDS = [
  ['feature', 'Feature'],
  ['release', 'Release'],
  ['hotfix', 'Hotfix'],
  ['support', 'Support'],
];

// Branch folders: names split on "/", with folders and
// branches sorted together by name (case-insensitively) at each level.
function folderTree(items, nameOf, depth = 0) {
  const folders = new Map();
  const nodes = [];
  for (const item of items) {
    const parts = nameOf(item).split('/');
    if (parts.length > depth + 1) {
      if (!folders.has(parts[depth])) folders.set(parts[depth], []);
      folders.get(parts[depth]).push(item);
    } else nodes.push({ item, label: parts[depth] ?? nameOf(item) });
  }
  for (const [folder, list] of folders)
    nodes.push({ folder, children: folderTree(list, nameOf, depth + 1), items: list });
  return nodes.sort((a, b) => ((a.folder ?? a.label).toLowerCase() < (b.folder ?? b.label).toLowerCase() ? -1 : 1));
}

// Rows for a folder tree: a folder row (click to fold it) then its contents,
// each level indented a step further.
// `onFolderMenu(e, folder, items)` is the folder row's menu.
function TreeRows({ nodes, path, depth, indent, collapsed, toggle, open, row, onFolderMenu, prefix = '' }) {
  return nodes.map((n) => {
    if (!n.folder) return row(n.item, n.label, indent + depth * 14);
    const key = `${path}/${n.folder}`;
    const folded = !open && collapsed[key];
    const folderName = `${prefix}${n.folder}`;
    return (
      <div key={key}>
        <div
          className={`side-item folder ${n.items.some((b) => b.current) ? 'has-current' : ''}`}
          style={{ paddingLeft: indent + depth * 14 }}
          onClick={() => toggle(key)}
          onContextMenu={onFolderMenu ? (e) => onFolderMenu(e, folderName, n.items) : undefined}
        >
          <Icon name="chevron" size={11} className={folded ? 'fold-chevron' : 'fold-chevron rot90'} />
          <span className="item-check">
            <Icon name="folder" size={12} />
          </span>
          <span className="item-name">{n.folder}</span>
          {folded && <span className="track muted">{n.items.length}</span>}
        </div>
        {!folded && (
          <TreeRows
            nodes={n.children}
            path={key}
            depth={depth + 1}
            indent={indent}
            collapsed={collapsed}
            toggle={toggle}
            open={open}
            row={row}
            onFolderMenu={onFolderMenu}
            prefix={`${folderName}/`}
          />
        )}
      </div>
    );
  });
}

const REFLOG_WIDTHS = [78, 62, 86, 54];

// The Reflog section: everywhere HEAD pointed, newest first, read when the
// section opens and again after each refresh while it is open. Entries on no
// branch any more are marked: the reflog is the way back to them.
function ReflogSection({ collapsed, toggle, refreshKey, match, ratio, selection, onSelect, menus }) {
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState(null);
  const open = !collapsed.reflog;
  useEffect(() => {
    if (!open) return;
    let live = true;
    api
      .git('reflog')
      .then((list) => live && (setEntries(list), setError(null)))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [open, refreshKey]);
  const shown = entries?.filter((r) => match(reflogAction(r.action)) || match(r.sha)) ?? [];
  return (
    <Section
      id="reflog"
      icon="list"
      title="Reflog"
      count={entries ? ratio(shown.length, entries.length) : undefined}
      collapsed={collapsed.reflog}
      toggle={toggle}
    >
      {error ? (
        <div className="side-empty error-text">{error}</div>
      ) : !entries ? (
        <Shape label="Loading the reflog">
          {REFLOG_WIDTHS.map((w) => (
            <div className="side-item" key={w}>
              <span className="item-check" />
              <Bar w={`${w}%`} h={10} />
              <Bar w={22} h={10} style={{ marginLeft: 'auto' }} />
            </div>
          ))}
        </Shape>
      ) : !entries.length ? (
        <div className="side-empty">Nothing yet</div>
      ) : (
        shown.map((r) => (
          <div
            key={r.selector}
            className={`side-item ${selection.type === 'reflog' && selection.entry?.selector === r.selector ? 'selected' : ''}`}
            title={`${r.selector} · ${short(r.sha)}${r.lost ? ' · on no branch' : ''}\n${r.action}\n${fullDate(r.time)}`}
            onClick={() => onSelect(r)}
            onContextMenu={(e) => menus.reflog(e, r)}
            data-test="reflog-item"
          >
            <span className="item-check" />
            <span className="item-name">{reflogAction(r.action)}</span>
            {r.lost && <span className="reflog-lost">no branch</span>}
            <span className="track muted">{relTime(r.time)}</span>
          </div>
        ))
      )}
    </Section>
  );
}

// The filter rows (name and count) while pull requests or issues load.
const FilterRowsSkeleton = () => (
  <Shape label="Loading">
    {[96, 64, 80].map((w) => (
      <div className="side-item group" key={w}>
        <Icon name="chevron" size={11} className="rot90" />
        <Bar w={w} h={10} />
        <Bar w={14} h={10} style={{ marginLeft: 'auto' }} />
      </div>
    ))}
  </Shape>
);

// The Pull Requests and Issues sections. Each filter is a row
// with its count, then each repository (by remote) with its matching items.
// The panel's filter box doesn't apply here; the section has its own search.
// Shown while the repository has a hosted remote (Issues: one with issues).
function HostingSection({ kind, hosting, loading, collapsed, toggle, act, menus, row }) {
  const [q, setQ] = useState('');
  const pr = kind === 'pr';
  const id = pr ? 'pullRequests' : 'issues';
  const itemsOf = (r) => (pr ? r.pulls : r.issues);
  const remotes = (hosting?.remotes ?? []).filter((r) => pr || r.features.issues);
  const filters =
    (pr ? hosting?.prFilters : hosting?.issueFilters) ??
    (pr
      ? defaultPullRequestFilters(
          !!hosting?.user,
          remotes.some((r) => r.features.assignees),
        )
      : defaultIssueFilters(!!hosting?.user));
  const search = (item) => !q || `#${item.number} ${item.title}`.toLowerCase().includes(q.toLowerCase());
  const repos = remotes.map((r) => ({ ...r, items: itemsOf(r).filter(search) }));
  const count = repos.reduce((n, r) => n + r.items.length, 0);
  const errors = repos.filter((r) => r.error);
  const action = pr
    ? { title: 'Create Pull Request', onClick: () => act.createPullRequest() }
    : { title: 'Create Issue', onClick: () => repos[0] && act.openUrl(hostLink(repos[0], 'newIssue')) };
  return (
    <Section
      id={id}
      icon={pr ? 'pr' : 'issue'}
      title={pr ? 'Pull Requests' : issuesTitle(remotes)}
      count={loading ? null : count}
      collapsed={collapsed[id]}
      toggle={toggle}
      action={action}
    >
      <div className="side-search">
        <input
          placeholder={pr ? 'Search pull requests' : 'Search issues'}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          spellCheck={false}
        />
        <button className="icon-btn tiny" title="Create a filter" onClick={() => act.editHostingFilter(kind, filters)}>
          <Icon name="filter" size={12} />
        </button>
      </div>
      {loading && <FilterRowsSkeleton />}
      {errors.map((r) => (
        <Fragment key={r.remote}>
          <div className="side-empty warn-text" title={r.error}>
            {r.remote}: {r.error}
          </div>
          {r.errorLink && (
            <div className="side-empty link-row" title={r.errorLink.url} onClick={() => act.openUrl(r.errorLink.url)}>
              {r.errorLink.label}
            </div>
          )}
        </Fragment>
      ))}
      {!loading && !hosting?.connected && (
        <div className="side-empty link-row" onClick={act.openIntegrations}>
          Connect {(hosting?.missing ?? ['GitHub']).join(' and ')} to see your {pr ? 'pull requests' : 'issues'}
        </div>
      )}
      {!loading &&
        filters.map((f) => {
          const key = `${id}:${f.id}`;
          const lists = repos
            .map((r) => ({ ...r, items: r.items.filter((it) => matches(it, f.query, kind, r.user)) }))
            .filter((r) => r.items.length);
          return (
            <div key={f.id}>
              <div
                className="side-item group"
                title={f.query || undefined}
                onClick={() => toggle(key)}
                onContextMenu={(e) => menus.hostingFilter(e, kind, filters, f)}
              >
                <Icon name="chevron" size={11} className={collapsed[key] ? '' : 'rot90'} />
                <span className="item-name">{f.name}</span>
                <span className="track muted">{lists.reduce((n, r) => n + r.items.length, 0)}</span>
              </div>
              {!collapsed[key] &&
                lists.map((r) => {
                  const rkey = `${key}:${r.remote}`;
                  return (
                    <div key={r.remote}>
                      <div className="side-item group nested-group" title={r.slug} onClick={() => toggle(rkey)}>
                        <Icon name="chevron" size={11} className={collapsed[rkey] ? '' : 'rot90'} />
                        <RemoteAvatar name={r.remote} provider={r.provider} />
                        <span className="item-name">{r.remote}</span>
                      </div>
                      {!collapsed[rkey] && r.items.map((it) => row(it, r))}
                    </div>
                  );
                })}
            </div>
          );
        })}
    </Section>
  );
}

// The panel opens with the ref sections expanded and the rest folded at the
// bottom of the panel.
const DEFAULT_COLLAPSED = { pullRequests: true, issues: true, tags: true, submodules: true, reflog: true };

export default function Sidebar({
  refs,
  refView = { hide: [], focus: [] },
  submodules = [],
  worktrees = [],
  agentTasks = {},
  lfs,
  gitflow,
  sparse,
  repoPath,
  stashes,
  recovery = [],
  refreshKey,
  hosting,
  fetchFailed,
  selection,
  onSelectSha,
  onSelectPullRequest,
  onSelectIssue,
  onSelectStash,
  onSelectRecovery,
  onSelectReflog,
  act,
  menus,
  compact,
  onExpand,
  onCollapse,
}) {
  const [q, setQ] = useState('');
  const [collapsed, setCollapsed] = useState(DEFAULT_COLLAPSED);
  // Local branches picked with Ctrl/Shift+click, for
  // Labels such as "Delete 3 local branches".
  const [picked, setPicked] = useState([]);
  const anchor = useRef(null);
  useEffect(() => {
    setPicked([]);
  }, [repoPath]);
  const filterRef = useRef(null);
  const toggle = (id) => setCollapsed((c) => ({ ...c, [id]: !c[id] }));
  const [sizes, setSize] = useSizes('sideSizes');

  useEffect(() => {
    const onKey = (e) => {
      // e.code: on macOS ⌥ turns e.key into another character.
      if ((e.ctrlKey || e.metaKey) && e.altKey && e.code === 'KeyF') {
        e.preventDefault();
        filterRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Keyboard and screen readers: every row is a list item that Tab reaches;
  // the rows are many and varied, so they're set up here rather than one by one.
  const asideRef = useRef(null);
  useEffect(() => {
    const el = asideRef.current;
    if (!el) return;
    for (const list of el.querySelectorAll('.side-items')) list.setAttribute('role', 'list');
    for (const item of el.querySelectorAll('.side-item')) {
      item.setAttribute('role', 'listitem');
      if (!item.hasAttribute('tabindex')) item.tabIndex = 0;
    }
  });
  // Enter / Space click a row, the menu key or Shift+F10 opens its menu,
  // ↑ ↓ move between the rows and section titles.
  const onRowKey = (e) => {
    const t = e.target;
    if (!t.matches?.('.side-item, .side-head') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      t.click();
    } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const r = t.getBoundingClientRect();
      t.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.bottom }),
      );
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      const rows = [...asideRef.current.querySelectorAll('.side-head, .side-item')];
      rows[rows.indexOf(t) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }
  };

  if (!refs) return <aside className={`sidebar ${compact ? 'rail' : ''}`} />;
  if (compact)
    return <Rail refs={refs} stashes={stashes} hosting={hosting} fetchFailed={fetchFailed} onExpand={onExpand} />;

  const match = (s) => !q || s.toLowerCase().includes(q.toLowerCase());
  const local = refs.local.filter((b) => match(b.name));
  const remote = refs.remote.filter((b) => match(b.name));
  const tags = refs.tags.filter((t) => match(t.name));
  const stashList = (stashes ?? []).filter((s) => match(s.name));
  const recoveryList = recovery.filter((p) => match(p.label));
  const ratio = (shown, all) => (q ? [shown, all] : all);
  const selSha = selection.type === 'commit' ? selection.sha : null;
  const isDimmed = (ref, current) =>
    !current && (refView.hide.includes(ref) || (refView.focus.length > 0 && !refView.focus.includes(ref)));

  // The header: how many refs the graph shows ("Viewing"), the
  // focused view, or the filter's matches, with a way back to all of them.
  const allRefs = [
    ...refs.local.map((b) => [`refs/heads/${b.name}`, b.current]),
    ...refs.remote.map((b) => [`refs/remotes/${b.name}`, false]),
    ...refs.tags.map((t) => [`refs/tags/${t.name}`, false]),
  ];
  const focusing = refView.focus.length > 0;
  const shown = q
    ? local.length + remote.length + tags.length + stashList.length
    : allRefs.filter(([r, current]) => !isDimmed(r, current)).length;
  const status =
    refView.auto && focusing
      ? ['Auto-Focus', 'Turn Off', act.toggleAutoFocusBranches]
      : focusing
        ? ['Focused', 'Stop Focusing', act.showAllRefs]
        : q
          ? ['Filtering', 'Clear filter', () => setQ('')]
          : ['Viewing', 'Show All', act.showAllRefs];

  // Branches and tags drag onto each other, and onto the graph's labels.
  const dnd = (ref) => ({ ...dragSource(ref), ...dropTarget(ref, menus.refDrop) });
  const localRef = (b) => ({ name: b.name, sha: b.sha, local: b, remotes: [], current: b.current });

  // Local branches in the order shown, for Shift+click ranges.
  const localOrder = [];
  const flatten = (nodes) => nodes.forEach((n) => (n.folder ? flatten(n.children) : localOrder.push(n.item.name)));
  const localTree = folderTree(local, (b) => b.name);
  flatten(localTree);
  const pickLocal = (e, b) => {
    if (e.ctrlKey || e.metaKey) {
      const base = picked.length ? picked : [];
      setPicked(base.includes(b.name) ? base.filter((n) => n !== b.name) : [...base, b.name]);
      anchor.current = b.name;
      return true;
    }
    if (e.shiftKey && anchor.current && localOrder.includes(anchor.current)) {
      const [a, z] = [localOrder.indexOf(anchor.current), localOrder.indexOf(b.name)].sort((x, y) => x - y);
      setPicked(localOrder.slice(a, z + 1));
      return true;
    }
    anchor.current = b.name;
    setPicked([]);
    return false;
  };
  const pickedBranches = refs.local.filter((b) => picked.includes(b.name));

  const localRow = (b, label, pad) => {
    const t = trackCounts(b.track);
    const isPinned = refView.pinned === `refs/heads/${b.name}`;
    return (
      <div
        key={b.name}
        {...dnd(localRef(b))}
        className={`side-item ${b.current ? 'current' : ''} ${selSha === b.sha ? 'selected' : ''} ${picked.includes(b.name) && picked.length > 1 ? 'picked' : ''} ${isDimmed(`refs/heads/${b.name}`, b.current) ? 'dimmed' : ''}`}
        style={{ paddingLeft: pad }}
        title={b.upstream ? `${b.name} → ${b.upstream}` : b.name}
        onClick={(e) => {
          if (!pickLocal(e, b)) onSelectSha(b.sha);
        }}
        onDoubleClick={() => (b.worktree ? act.openWorktree(b.worktree) : !b.current && act.checkout(b.name, true))}
        onContextMenu={(e) =>
          picked.length > 1 && picked.includes(b.name) ? menus.locals(e, pickedBranches) : menus.local(e, b)
        }
      >
        <span className="item-check">
          {b.current ? <Icon name="check" size={12} /> : <Icon name="branch" size={12} />}
        </span>
        <span className="item-name">{label}</span>
        {b.worktree && (
          <button
            className="icon-btn tiny worktree-btn"
            title={`Checked out in the worktree at ${b.worktree}\nClick to open it`}
            data-test="branch-worktree"
            onClick={(e) => {
              e.stopPropagation();
              act.openWorktree(b.worktree);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <Icon name="worktree" size={12} />
          </button>
        )}
        {isPinned && (
          <span className="track muted" title="Pinned to the left of the graph">
            <Icon name="pin" size={11} />
          </span>
        )}
        {t.gone && <span className="track muted">gone</span>}
        {t.ahead > 0 && (
          <span className="track">
            {t.ahead}
            <Icon name="push" size={11} />
          </span>
        )}
        {t.behind > 0 && (
          <span className="track">
            {t.behind}
            <Icon name="pull" size={11} />
          </span>
        )}
        <ViewToggle refname={`refs/heads/${b.name}`} current={b.current} refView={refView} act={act} />
      </div>
    );
  };
  const remoteRow = (b, label, pad) => (
    <div
      key={b.name}
      {...dnd({ name: b.name, sha: b.sha, local: null, remotes: [b] })}
      className={`side-item ${selSha === b.sha ? 'selected' : ''} ${isDimmed(`refs/remotes/${b.name}`, false) ? 'dimmed' : ''}`}
      style={{ paddingLeft: pad }}
      title={b.name}
      onClick={() => onSelectSha(b.sha)}
      onDoubleClick={() => act.checkoutRemote(b, true)}
      onContextMenu={(e) => menus.remoteBranch(e, b)}
    >
      <span className="item-check">
        <Icon name="branch" size={12} />
      </span>
      <span className="item-name">{label}</span>
      <ViewToggle refname={`refs/remotes/${b.name}`} current={false} refView={refView} act={act} />
    </div>
  );

  // The hosting sections: once the list says which remotes are hosted, or
  // while it loads for remotes that look hosted.
  const hosted = hosting ? hosting.remotes.length > 0 : refs.remotes.some((r) => providerOfUrl(r.url));
  const withIssues = hosting ? hosting.remotes.some((r) => r.features.issues) : hosted;
  const providerOf = (r) => hosting?.remotes.find((h) => h.remote === r.name)?.provider ?? providerOfUrl(r.url);
  const pullRequestRow = (pr, repo) => (
    <div
      key={pr.number}
      className={`side-item ${selection.type === 'pr' && selection.remote === repo.remote && selection.number === pr.number ? 'selected' : ''}`}
      style={{ paddingLeft: 52 }}
      title={`#${pr.number} ${pr.title}\n${pr.author ?? 'Someone'} wants to merge ${pr.head.owner && pr.head.repo !== pr.base.repo ? `${pr.head.owner}:` : ''}${pr.head.ref} into ${pr.base.ref}`}
      onClick={() => onSelectPullRequest(repo, pr.number)}
      onDoubleClick={() => act.openUrl(pr.url)}
      onContextMenu={(e) => menus.pullRequest(e, pr, repo)}
    >
      <span className={`item-check pr-icon ${pr.draft ? 'draft' : ''}`}>
        <Icon name="pr" size={12} />
      </span>
      <span className="item-name">
        #{pr.number} {pr.title}
      </span>
    </div>
  );
  const issueRow = (issue, repo) => (
    <div
      key={issue.number}
      className={`side-item ${selection.type === 'issue' && selection.remote === repo.remote && selection.number === issue.number ? 'selected' : ''}`}
      style={{ paddingLeft: 52 }}
      title={[
        `#${issue.number} ${issue.title}`,
        issue.labels.length ? `Labels: ${issue.labels.join(', ')}` : '',
        issue.assignees.length ? `Assignees: ${issue.assignees.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('\n')}
      onClick={() => onSelectIssue(repo, issue.number)}
      onDoubleClick={() => act.openUrl(issue.url)}
      onContextMenu={(e) => menus.issue(e, issue)}
    >
      <span className="item-check issue-icon">
        <Icon name="issue" size={12} />
      </span>
      <span className="item-name">
        #{issue.number} {issue.title}
      </span>
    </div>
  );

  return (
    <aside className="sidebar" ref={asideRef} onKeyDown={onRowKey} aria-label="Branches, remotes, tags and more">
      <div className="side-top">
        <div className="viewing">
          <button className="icon-btn tiny collapse-btn" title="Collapse the left panel" onClick={onCollapse}>
            <Icon name="chevron" size={13} className="rot180" />
          </button>
          {status[0]} <Count value={[shown, allRefs.length]} />
          {(focusing || q || shown !== allRefs.length) && (
            <button className="link small show-all" onClick={status[2]}>
              {status[1]}
            </button>
          )}
        </div>
        <div className="side-filter">
          <input
            ref={filterRef}
            placeholder={keyLabel('Filter (Ctrl+Alt+F)')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            spellCheck={false}
          />
          <Icon name="search" size={13} />
        </div>
      </div>
      <Sizes.Provider value={{ sizes, setSize }}>
        <div className="side-scroll">
          {gitflow?.initialized && (
            <Section
              id="gitflow"
              icon="branch"
              title="Gitflow"
              collapsed={collapsed.gitflow}
              toggle={toggle}
              count={refs.local.filter((b) => FLOW_KINDS.some(([k]) => b.name.startsWith(gitflow.prefix[k]))).length}
              action={{ title: 'Start a feature, release or hotfix', onClick: (e) => menus.gitflow(e) }}
            >
              {FLOW_KINDS.map(([kind, Kind]) => {
                const prefix = gitflow.prefix[kind];
                const branches = local.filter((b) => b.name.startsWith(prefix) && b.name.length > prefix.length);
                const key = `gitflow:${kind}`;
                return (
                  <div key={kind}>
                    <div className="side-item group" onClick={() => toggle(key)}>
                      <Icon name="chevron" size={11} className={collapsed[key] ? '' : 'rot90'} />
                      <span className="item-name">{Kind}</span>
                      <span className="track muted">{branches.length}</span>
                      <button
                        className="icon-btn tiny"
                        title={`Start ${Kind}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          act.gitflowStart(kind);
                        }}
                      >
                        <Icon name="plus" size={12} />
                      </button>
                    </div>
                    {!collapsed[key] &&
                      branches.map((b) => (
                        <div
                          key={b.name}
                          {...dnd(localRef(b))}
                          className={`side-item nested ${b.current ? 'current' : ''} ${selSha === b.sha ? 'selected' : ''}`}
                          title={b.name}
                          onClick={() => onSelectSha(b.sha)}
                          onDoubleClick={() => !b.current && act.checkout(b.name, true)}
                          onContextMenu={(e) => menus.local(e, b)}
                        >
                          <span className="item-name">
                            {b.current && <Icon name="check" size={11} />} {b.name.slice(prefix.length)}
                          </span>
                        </div>
                      ))}
                  </div>
                );
              })}
            </Section>
          )}
          <Section
            id="local"
            icon="laptop"
            title="Local"
            count={ratio(local.length, refs.local.length)}
            collapsed={collapsed.local}
            toggle={toggle}
            onContext={(e) => menus.localSection(e)}
          >
            {pickedBranches.length > 1 && (
              <div className="side-empty picked-bar">
                {pickedBranches.length} branches selected{' '}
                <button className="link small" onClick={() => setPicked([])}>
                  Clear
                </button>
              </div>
            )}
            <TreeRows
              nodes={localTree}
              path="local"
              depth={0}
              indent={18}
              collapsed={collapsed}
              toggle={toggle}
              open={Boolean(q)}
              row={localRow}
              onFolderMenu={(e, folder, items) => menus.branchFolder(e, folder, items)}
            />
          </Section>

          <Section
            id="remote"
            icon="cloud"
            warning={fetchFailed ? FETCH_FAILED : null}
            title="Remote"
            count={ratio(remote.length, refs.remote.length)}
            collapsed={collapsed.remote}
            toggle={toggle}
            action={{ title: 'Add remote', onClick: act.addRemote }}
          >
            {refs.remotes.map((r) => {
              const branches = remote.filter((b) => b.remote === r.name);
              const key = `remote:${r.name}`;
              if (q && !branches.length) return null;
              return (
                <div key={r.name}>
                  <div
                    className="side-item group"
                    title={r.url}
                    onClick={() => toggle(key)}
                    onContextMenu={(e) => menus.remote(e, r)}
                  >
                    <Icon name="chevron" size={11} className={collapsed[key] ? '' : 'rot90'} />
                    <RemoteAvatar name={r.name} provider={providerOf(r)} />
                    <span className="item-name">{r.name}</span>
                  </div>
                  {!collapsed[key] && (
                    <TreeRows
                      nodes={folderTree(branches, (b) => b.branch)}
                      path={key}
                      depth={0}
                      indent={36}
                      collapsed={collapsed}
                      toggle={toggle}
                      open={Boolean(q)}
                      row={remoteRow}
                    />
                  )}
                </div>
              );
            })}
            {refs.remotes.length === 0 && <div className="side-empty">No remotes. Use + to add one.</div>}
          </Section>

          {worktrees.length > 0 && (
            <Section
              id="worktrees"
              icon="worktree"
              title="Worktrees"
              count={worktrees.length}
              collapsed={collapsed.worktrees}
              toggle={toggle}
              action={{ title: 'Add Worktree', onClick: () => act.createWorktree() }}
            >
              {worktrees.map((w) => (
                <div
                  key={w.path}
                  className={`side-item ${w.path === repoPath ? 'current' : ''}`}
                  title={w.path}
                  onDoubleClick={() => w.path !== repoPath && act.openWorktree(w.path)}
                  onContextMenu={(e) => menus.worktree(e, w)}
                >
                  <span className="item-check">
                    {w.path === repoPath ? <Icon name="check" size={12} /> : <Icon name="worktree" size={12} />}
                  </span>
                  <span className="item-name">
                    {w.branch ?? (w.detached ? `detached ${w.sha?.slice(0, 7)}` : w.path)}
                  </span>
                  {agentTasks[w.path] && <AgentChip task={agentTasks[w.path]} />}
                  <span className="track muted" title={w.lockReason ? `Locked: ${w.lockReason}` : undefined}>
                    {w.main ? 'main' : w.path.split('/').pop()}
                    {w.locked ? ' · locked' : ''}
                    {w.prunable ? ' · missing' : ''}
                  </span>
                </div>
              ))}
            </Section>
          )}
          <Section
            id="stashes"
            icon="stash"
            title="Stashes"
            count={ratio(stashList.length, stashes?.length ?? 0)}
            collapsed={collapsed.stashes}
            toggle={toggle}
            onContext={(e) => menus.stashSection(e)}
          >
            {refView.hideStashes && stashList.length > 0 && <div className="side-empty">Hidden from the graph</div>}
            {stashList.map((s) => (
              <div
                key={s.ref}
                className={`side-item ${selection.type === 'stash' && selection.ref === s.ref ? 'selected' : ''} ${refView.hideStashes ? 'dimmed' : ''}`}
                title={[s.name, s.body].filter(Boolean).join('\n\n')}
                onClick={() => onSelectStash(s)}
                onContextMenu={(e) => menus.stash(e, s)}
              >
                <span className="item-check" />
                <span className="item-name">{s.name}</span>
              </div>
            ))}
          </Section>
          {recovery.length > 0 && (
            <Section
              id="recovery"
              icon="history"
              title="Recovery Points"
              count={ratio(recoveryList.length, recovery.length)}
              collapsed={collapsed.recovery}
              toggle={toggle}
              onContext={(e) => menus.recoverySection(e)}
            >
              {recoveryList.map((p) => (
                <div
                  key={p.ref}
                  className={`side-item ${selection.type === 'recovery' && selection.ref === p.ref ? 'selected' : ''}`}
                  title={`Saved before ${p.label}\n${fullDate(p.time)}`}
                  onClick={() => onSelectRecovery(p)}
                  onContextMenu={(e) => menus.recovery(e, p)}
                >
                  <span className="item-check" />
                  <span className="item-name">Before {p.label}</span>
                  <span className="track muted">{relTime(p.time)}</span>
                </div>
              ))}
            </Section>
          )}
          <ReflogSection
            collapsed={collapsed}
            toggle={toggle}
            refreshKey={refreshKey}
            match={match}
            ratio={ratio}
            selection={selection}
            onSelect={onSelectReflog}
            menus={menus}
          />
          {hosted &&
            ['pr', ...(withIssues ? ['issue'] : [])].map((kind) => (
              <HostingSection
                key={kind}
                kind={kind}
                hosting={hosting}
                loading={!hosting}
                collapsed={collapsed}
                toggle={toggle}
                act={act}
                menus={menus}
                row={kind === 'pr' ? pullRequestRow : issueRow}
              />
            ))}
          {refs.tags.length > 0 && (
            <Section
              id="tags"
              icon="tag"
              title="Tags"
              count={ratio(tags.length, refs.tags.length)}
              collapsed={collapsed.tags}
              toggle={toggle}
              onContext={(e) => menus.tagSection(e)}
            >
              {refView.hideTags && <div className="side-empty">Hidden from the graph</div>}
              {tags.map((t) => (
                <div
                  key={t.name}
                  {...dnd({ name: t.name, sha: t.sha, local: null, remotes: [], tag: t })}
                  className={`side-item ${selSha === t.sha ? 'selected' : ''} ${refView.hideTags ? 'dimmed' : ''}`}
                  onClick={() => onSelectSha(t.sha)}
                  onContextMenu={(e) => menus.tag(e, t)}
                >
                  <span className="item-check">
                    <Icon name="tag" size={12} />
                  </span>
                  <span className="item-name">{t.name}</span>
                </div>
              ))}
            </Section>
          )}
          {
            <Section
              id="submodules"
              icon="file"
              title="Submodules"
              count={submodules.length}
              collapsed={collapsed.submodules}
              toggle={toggle}
              action={{ title: 'Add Submodule', onClick: act.addSubmodule }}
            >
              {submodules.length === 0 && <div className="side-empty">No submodules. Use + to add one.</div>}
              {submodules.map((m) => (
                <div
                  key={m.path}
                  className={`side-item ${selection?.type === 'submodule' && selection.path === m.path ? 'selected' : ''}`}
                  title={`${m.path} @ ${m.sha.slice(0, 7)}`}
                  onClick={() => act.selectSubmodule(m.path)}
                  onDoubleClick={() => m.state !== 'uninitialized' && act.openSubmodule(m.path)}
                  onContextMenu={(e) => menus.submodule(e, m)}
                >
                  <span className="item-check" />
                  <span className="item-name">{m.path}</span>
                  {m.state !== 'ok' && (
                    <span className={`track ${m.state === 'conflict' ? 'warn' : 'muted'}`}>
                      {{ uninitialized: 'not initialized', changed: 'changed', conflict: 'conflict' }[m.state]}
                    </span>
                  )}
                </div>
              ))}
            </Section>
          }
          {sparse?.enabled && (
            <Section
              id="sparse"
              icon="folder"
              title={sparse.cone ? 'Sparse Checkout' : 'Sparse Checkout (patterns)'}
              count={sparse.paths.length}
              collapsed={collapsed.sparse}
              toggle={toggle}
              action={{ title: 'Change sparse checkout paths', onClick: act.sparseEdit }}
            >
              {sparse.paths.length === 0 && (
                <div className="side-empty" onContextMenu={(e) => menus.sparse(e)}>
                  Top-level files only
                </div>
              )}
              {sparse.paths.map((p) => (
                <div
                  key={p}
                  className="side-item"
                  title={sparse.cone ? `${p}/ is checked out` : `Pattern: ${p}`}
                  onContextMenu={(e) => menus.sparse(e)}
                  onDoubleClick={act.sparseEdit}
                >
                  <span className="item-check">
                    <Icon name={sparse.cone ? 'folder' : 'file'} size={12} />
                  </span>
                  <span className="item-name mono">{sparse.cone ? `${p}/` : p}</span>
                </div>
              ))}
            </Section>
          )}
          {lfs?.patterns.length > 0 && (
            <Section
              id="lfs"
              icon="cloud"
              title="LFS"
              count={lfs.patterns.length}
              collapsed={collapsed.lfs}
              toggle={toggle}
              action={{ title: 'Track a pattern with LFS', onClick: act.lfsAddPattern }}
              onContext={(e) => menus.lfsPattern(e, null)}
            >
              {!lfs.installed && (
                <div className="side-empty warn-text" title="Install git-lfs to download LFS files">
                  git-lfs is not installed; LFS files are pointers
                </div>
              )}
              {lfs.patterns.map((p) => (
                <div
                  key={p}
                  className="side-item"
                  title={`${p} is stored in Git LFS`}
                  onContextMenu={(e) => menus.lfsPattern(e, p)}
                >
                  <span className="item-check" />
                  <span className="item-name mono">{p}</span>
                </div>
              ))}
            </Section>
          )}
        </div>
      </Sizes.Provider>
    </aside>
  );
}
