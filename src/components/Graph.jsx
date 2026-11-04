import { useEffect, useMemo, useRef, useState } from 'react';
import { labelIds, laneColor, layoutGraph, ownedBy, pinnedChain, refOwners, withStashes, WIP } from '../graph.js';
import { short, trackCounts } from '../util.js';
import { formatDate } from '../datefmt.js';
import Icon, { PATHS } from '../icons.jsx';
import AgentChip from './AgentChip.jsx';
import Avatar, { SvgAvatar } from './Avatar.jsx';
import { dragSource, dropTarget } from '../dnd.js';
import { usePersistedState } from '../storage.js';
import { Empty, NoCommits } from './Motion.jsx';
import Splitter from './Splitter.jsx';

// Rows' ids, for the list's active descendant (screen readers).
const rowId = (sha) => `graph-row-${sha}`;
import { Bar, Shape } from './Loading.jsx';

const ROW = 30;
const MAX_LANES = 20;
const REFS_W = 190;
// The Refs, Author and Changes columns' widths; the first two shrink
// to an icon in the compact layout.
const ICON_W = 40;
const CHANGES_W = 200;
const FILES_W = 52;
// Default widths of the columns without one above; the header's edges drag
// them wider or narrower (Commit message takes what is left).
const AUTHOR_W = 160;
const DATE_W = 120;
const SHA_W = 80;
const COL_MIN = 48;
const COL_MAX = 640;
// The graph column: lanes, nodes and lines; "Slim Graph Column" draws
// narrow lanes with small dots instead of avatars.
const GEOMETRY = {
  normal: { lane: 22, nodeR: 10, line: 2, elbow: 8 },
  compact: { lane: 10, nodeR: 4, line: 1, elbow: 4 },
};

const laneX = (geo, j) => j * geo.lane + geo.lane / 2 + 6;

// A line from (x1, y1) along y to the node's row, then across to x2, with
// a rounded corner: how a column joins a node in another one.
function elbow(x1, y1, x2, y2, r) {
  const dir = x2 > x1 ? 1 : -1;
  const down = y2 > y1 ? 1 : -1;
  return `M${x1} ${y1}V${y2 - down * r}Q${x1} ${y2} ${x1 + dir * r} ${y2}H${x2}`;
}

function GraphCell({ row, commit, isHead, hasRefs, compact }) {
  const geo = compact ? GEOMETRY.compact : GEOMETRY.normal;
  const lx = (j) => laneX(geo, j);
  const nodeR = geo.nodeR;
  const mid = ROW / 2;
  const cx = lx(row.col);
  const color = laneColor(row.col);
  const paths = [];
  for (const [k, e] of row.edges) {
    const x = lx(k);
    const stroke = laneColor(k);
    const line = (key, d, dashed) =>
      paths.push(<path key={key} d={d} stroke={stroke} strokeDasharray={dashed ? '4 4' : undefined} />);
    if (e.pass) line(`p${k}`, `M${x} 0V${ROW}`, e.pass.dashed);
    if (e.end) line(`e${k}`, k === row.col ? `M${x} 0V${mid}` : elbow(x, 0, cx, mid, geo.elbow), e.end.dashed);
    if (e.start)
      line(`s${k}`, k === row.col ? `M${x} ${mid}V${ROW}` : elbow(x, ROW, cx, mid, geo.elbow), e.start.dashed);
  }

  let node;
  if (commit.stash) {
    // The stash marker: a dashed box with the stash icon.
    const s = compact ? nodeR : nodeR - 1;
    node = (
      <g>
        <rect
          x={cx - s}
          y={mid - s}
          width={s * 2}
          height={s * 2}
          rx="2"
          style={{ fill: 'var(--bg-graph)' }}
          stroke={color}
          strokeWidth="1.5"
          strokeDasharray="2 2"
        />
        {!compact && (
          <path
            d={PATHS.stash}
            transform={`translate(${cx - 6} ${mid - 6}) scale(0.5)`}
            fill="none"
            stroke={color}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </g>
    );
  } else if (commit.sha === WIP) {
    node = (
      <circle
        cx={cx}
        cy={mid}
        r={nodeR - 1}
        style={{ fill: 'var(--bg-graph)' }}
        stroke={color}
        strokeWidth={compact ? 1.5 : 2}
        strokeDasharray={compact ? '2 2' : '3 3'}
      />
    );
  } else if (commit.parents.length > 1) {
    node = <circle cx={cx} cy={mid} r={compact ? 3 : 5} fill={color} />;
  } else {
    node = (
      <g>
        {compact ? (
          <circle cx={cx} cy={mid} r={nodeR} fill={color} />
        ) : (
          <SvgAvatar
            id={commit.sha}
            email={commit.email}
            name={commit.author}
            cx={cx}
            cy={mid}
            r={nodeR}
            ring={color}
          />
        )}
        {isHead && (
          <circle
            cx={cx}
            cy={mid}
            r={nodeR + (compact ? 2.5 : 3.5)}
            fill="none"
            stroke={color}
            strokeWidth="1.5"
            opacity="0.7"
          />
        )}
      </g>
    );
  }

  return (
    // As wide as the Graph column (also while its edge is dragged).
    <svg className="graph-cell" width="100%" height={ROW}>
      {/* the lane-coloured band from the node to its message; the svg clips it */}
      <rect
        x={cx}
        y={4}
        width="100%"
        height={ROW - 8}
        fill={color}
        opacity={commit.sha === WIP || commit.stash ? 0.1 : 0.16}
      />
      {hasRefs && <line x1={0} y1={mid} x2={cx - nodeR} y2={mid} stroke={color} strokeWidth="1.5" />}
      <g fill="none" strokeWidth={geo.line}>
        {paths}
      </g>
      {node}
    </svg>
  );
}

// The Changes column: files changed and a bar of lines added / deleted,
// scaled to `scale` lines (the bar's full width).
function ChangesCell({ stats, scale, width }) {
  if (!stats) return null;
  const total = stats.additions + stats.deletions;
  const barMax = Math.max(0, width - FILES_W - 20);
  const bar = total ? Math.max(3, (Math.min(total, scale) / scale) * barMax) : 0;
  return (
    <>
      <span className="changes-files" style={{ width: FILES_W }}>
        <Icon name="file" size={12} />
        {stats.files > 999 ? '999+' : stats.files}
      </span>
      {bar > 0 && (
        <span className="changes-bar" style={{ width: bar }}>
          {stats.additions > 0 && (
            <span className="changes-added" style={{ width: `${(stats.additions / total) * 100}%` }} />
          )}
          {stats.deletions > 0 && (
            <span className="changes-deleted" style={{ width: `${(stats.deletions / total) * 100}%` }} />
          )}
        </span>
      )}
    </>
  );
}

const changesTitle = (s) =>
  s
    ? [
        s.files && `${s.files} files changed`,
        s.additions && `${s.additions} lines added`,
        s.deletions && `${s.deletions} lines deleted`,
      ]
        .filter(Boolean)
        .join(', ')
    : '';

// Group refs on one commit into labels: a local branch and
// remote branches with the same name share one label.
function buildLabels(refs, status) {
  const map = new Map();
  const get = (sha) => {
    if (!map.has(sha)) map.set(sha, []);
    return map.get(sha);
  };
  refs?.local.forEach((b) =>
    get(b.sha).push({ key: `l:${b.name}`, name: b.name, local: b, remotes: [], current: b.current }),
  );
  refs?.remote.forEach((rb) => {
    const list = get(rb.sha);
    const label = list.find((l) => l.local && l.name === rb.branch);
    if (label) label.remotes.push(rb);
    else list.push({ key: `r:${rb.name}`, name: rb.name, local: null, remotes: [rb] });
  });
  refs?.tags.forEach((t) => get(t.sha).push({ key: `t:${t.name}`, name: t.name, tag: t, remotes: [] }));
  if (status && !status.branch && status.oid)
    get(status.oid).unshift({ key: 'HEAD', name: 'HEAD', head: true, remotes: [] });
  for (const [sha, list] of map)
    list.forEach((l) => {
      l.sha = sha;
    });
  for (const list of map.values())
    list.sort((a, b) => (b.current ? 1 : 0) - (a.current ? 1 : 0) || (b.head ? 1 : 0) - (a.head ? 1 : 0));
  return map;
}

function InlineInput({ initial, placeholder, color, onSubmit, onCancel }) {
  const [value, setValue] = useState(initial ?? '');
  return (
    <input
      className="ref-input"
      style={{ borderColor: color }}
      autoFocus
      spellCheck={false}
      placeholder={placeholder}
      value={value}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={onCancel}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && value.trim()) onSubmit(value.trim());
        if (e.key === 'Escape') onCancel();
      }}
    />
  );
}

// The upstream indicator: how far a local branch is ahead of /
// behind its upstream. Double-click pulls or pushes.
function TrackIndicator({ label, onTrack }) {
  const t = trackCounts(label.local?.track);
  if (!t.ahead && !t.behind) return null;
  const up = label.local.upstream;
  const tip =
    t.ahead && t.behind
      ? `${t.behind} commit(s) behind and ${t.ahead} commit(s) ahead of ${up}\nDouble-click to pull changes`
      : t.behind
        ? `${t.behind} commit(s) behind ${up}\nDouble-click to pull changes`
        : `${t.ahead} commit(s) ahead of ${up}\nDouble-click to push changes`;
  return (
    <span
      className="ref-track"
      title={tip}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onTrack?.(label, t);
      }}
    >
      {t.behind > 0 && (
        <span>
          <Icon name="down" size={10} />
          {t.behind}
        </span>
      )}
      {t.ahead > 0 && (
        <span>
          <Icon name="up" size={10} />
          {t.ahead}
        </span>
      )}
    </span>
  );
}

// Drag a label onto another one for a merge / rebase / push menu.
// `iconOnly`: the compact Refs column, one icon per label.
// `onHoverLabel` highlights the label's rows while the pointer is on it.
function RefPill({ l, style, onContext, onCheckout, onTrack, onRefDrop, iconOnly, faded, onHoverLabel }) {
  const dnd = l.head ? {} : { ...dragSource(l), ...dropTarget(l, onRefDrop) };
  return (
    <span
      {...dnd}
      className={`ref-label ${l.current ? 'current' : ''} ${l.tag ? 'tag' : ''} ${iconOnly ? 'icon-only' : ''} ${faded ? 'faded' : ''}`}
      style={style}
      title={[
        l.name,
        ...l.remotes.map((r) => r.name),
        ...(l.local?.worktree ? [`Checked out in the worktree at ${l.local.worktree}`] : []),
      ].join('\n')}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onCheckout(l);
      }}
      onContextMenu={(e) => {
        e.stopPropagation();
        onContext(e, l);
      }}
      onMouseEnter={() => onHoverLabel?.(l)}
      onMouseLeave={() => onHoverLabel?.(null)}
    >
      {iconOnly ? (
        <Icon
          name={l.current ? 'check' : l.local ? 'laptop' : l.tag ? 'tag' : l.remotes.length ? 'cloud' : 'commit'}
          size={12}
        />
      ) : (
        <>
          {l.current && <Icon name="check" size={12} />}
          <span className="ref-name">{l.name}</span>
          <TrackIndicator label={l} onTrack={onTrack} />
          {l.local && <Icon name="laptop" size={12} />}
          {l.local?.worktree && <Icon name="worktree" size={12} />}
          {l.remotes.length > 0 && <Icon name="cloud" size={12} />}
          {l.tag && <Icon name="tag" size={12} />}
        </>
      )}
    </span>
  );
}

const pillStyle = (color) => ({ background: `${color}38`, borderColor: `${color}aa` });

function RefLabels({
  labels,
  color,
  onContext,
  onCheckout,
  onTrack,
  onRefDrop,
  renaming,
  inline,
  iconOnly,
  faded,
  onHoverLabel,
}) {
  if (!labels?.length) return null;
  const [first, ...rest] = labels;
  const style = pillStyle(color);
  return (
    <>
      {renaming && first.local?.name === renaming ? (
        <InlineInput initial={first.name} color={color} onSubmit={inline.onSubmit} onCancel={inline.onCancel} />
      ) : (
        <RefPill
          l={first}
          style={style}
          onContext={onContext}
          onCheckout={onCheckout}
          onTrack={onTrack}
          onRefDrop={onRefDrop}
          iconOnly={iconOnly}
          faded={faded}
          onHoverLabel={onHoverLabel}
        />
      )}
      {rest.length > 0 && !iconOnly && (
        <span className={`ref-more ${faded ? 'faded' : ''}`} style={style}>
          +{rest.length}
        </span>
      )}
    </>
  );
}

// The hover list: every label on the commit at full width, over the
// graph. Double-click one to check it out.
function RefPopover({ hover, onEnter, onLeave, onContext, onCheckout, onTrack, onRefDrop, onHoverLabel }) {
  const { labels, color, rect } = hover;
  const style = pillStyle(color);
  return (
    <div
      className="ref-popover"
      style={{
        left: rect.left,
        top: rect.top,
        minWidth: rect.width,
        // One line per label: grow to the window edge, then ellipsize.
        maxWidth: `calc(100vw - ${rect.left}px - 8px)`,
        background: `color-mix(in srgb, ${color} 22%, var(--bg-graph))`,
        borderColor: `${color}aa`,
      }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onClick={(e) => e.stopPropagation()}
    >
      {labels.map((l) => (
        <RefPill
          key={l.key}
          l={l}
          style={l.current ? style : undefined}
          onContext={onContext}
          onTrack={onTrack}
          onRefDrop={onRefDrop}
          onHoverLabel={onHoverLabel}
          onCheckout={(x) => {
            onCheckout(x);
            onLeave();
          }}
        />
      ))}
    </div>
  );
}

// The "Work in progress" box on the WIP row: the work-in-progress message. It
// is the commit summary too, and Stash uses it as the stash's name.
function WipInput({ value, onChange }) {
  return (
    <input
      className="wip-box wip-input"
      data-test="wip-input"
      placeholder="Work in progress"
      title="Name your work in progress: it becomes the commit summary, and Stash uses it as the stash name"
      spellCheck={false}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        // Keep graph shortcuts (arrows, j/k, …) out of the text box.
        e.stopPropagation();
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey))
          window.dispatchEvent(new Event(e.shiftKey ? 'octa:commit-all' : 'octa:commit'));
        else if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
      }}
    />
  );
}

// "Show … in graph" options; `desc` is 'always', 'hover' or 'never'.
// `compactGraph` is "Slim Graph Column"; `compactRefs` / `compactAuthor`
// narrow those columns to icons (only the compact layout sets them).
export const DEFAULT_COLUMNS = {
  refs: true,
  graph: true,
  message: true,
  desc: 'always',
  author: false,
  date: false,
  sha: false,
  changes: false,
  compactGraph: false,
  compactRefs: false,
  compactAuthor: false,
};
// "Switch to compact columns": every column, the narrow ones as icons.
export const COMPACT_COLUMNS = {
  ...DEFAULT_COLUMNS,
  author: true,
  date: true,
  sha: true,
  changes: true,
  compactGraph: true,
  compactRefs: true,
  compactAuthor: true,
};

// The graph while a repository opens: the same columns, at the widths they
// were dragged to, with rows of commits to come.
const SKELETON_ROWS = 18;
const MSG_WIDTHS = [62, 45, 78, 54, 38, 70, 49, 83, 58, 42];
export function GraphSkeleton({ columns }) {
  const cols = { ...DEFAULT_COLUMNS, ...columns };
  const geo = cols.compactGraph ? GEOMETRY.compact : GEOMETRY.normal;
  const [widths] = usePersistedState('columnWidths', {});
  const vars = {
    '--w-refs': `${cols.compactRefs ? ICON_W : (widths.refs ?? REFS_W)}px`,
    '--w-graph': `${widths.graph ?? (cols.compactGraph ? 60 : 70)}px`,
    '--w-author': `${widths.author ?? AUTHOR_W}px`,
    '--w-changes': `${widths.changes ?? CHANGES_W}px`,
    '--w-date': `${widths.date ?? DATE_W}px`,
    '--w-sha': `${widths.sha ?? SHA_W}px`,
  };
  const node = geo.nodeR * 2;
  return (
    <Shape className={`graph desc-${cols.desc}`} style={vars} label="Loading repository">
      <div className="graph-header">
        {cols.refs && <span className="c-refs">{cols.compactRefs ? <Icon name="branch" size={12} /> : 'Refs'}</span>}
        {cols.graph && <span className="c-graph">Graph</span>}
        <span className="c-msg">{cols.message ? 'Commit message' : ''}</span>
        {cols.author && (
          <span className={`c-author ${cols.compactAuthor ? 'compact' : ''}`}>
            {cols.compactAuthor ? <Icon name="user" size={12} /> : 'Author'}
          </span>
        )}
        {cols.changes && <span className="c-changes">Changes</span>}
        {cols.date && <span className="c-date">Date / Time</span>}
        {cols.sha && <span className="c-sha">SHA</span>}
      </div>
      <div className="graph-scroll">
        {Array.from({ length: SKELETON_ROWS }, (_, i) => {
          const lane = i % 7 === 3 || i % 7 === 4 ? 1 : 0;
          return (
            <div className="graph-row" key={i} style={{ position: 'relative' }}>
              {cols.refs && (
                <span className="c-refs">
                  {i % 6 === 0 && (
                    <Bar w={cols.compactRefs ? 20 : 70 + (i % 4) * 14} h={20} style={{ borderRadius: 3 }} />
                  )}
                </span>
              )}
              {cols.graph && (
                <span className="c-graph" style={{ display: 'flex', alignItems: 'center' }}>
                  <Bar w={node} h={node} round style={{ marginLeft: laneX(geo, lane) - geo.nodeR }} />
                </span>
              )}
              <span className="c-msg">
                <span className="msg-text" style={{ flex: 1 }}>
                  <Bar w={`${MSG_WIDTHS[i % MSG_WIDTHS.length]}%`} h={10} />
                </span>
              </span>
              {cols.author && (
                <span className={`c-author ${cols.compactAuthor ? 'compact' : ''}`}>
                  <Bar w={18} h={18} round />
                  {!cols.compactAuthor && <Bar w={70 + (i % 3) * 12} h={10} style={{ marginLeft: 6 }} />}
                </span>
              )}
              {cols.changes && (
                <span className="c-changes">
                  <Bar w="60%" h={8} />
                </span>
              )}
              {cols.date && (
                <span className="c-date">
                  <Bar w="70%" h={10} />
                </span>
              )}
              {cols.sha && (
                <span className="c-sha">
                  <Bar w={52} h={10} />
                </span>
              )}
            </div>
          );
        })}
      </div>
    </Shape>
  );
}

export default function Graph({
  log,
  stashes,
  refs,
  status,
  selection,
  focus,
  search,
  columns,
  onColumnsMenu,
  onSelect,
  onCopySha,
  onCommitMenu,
  onStashMenu,
  onWipMenu,
  wipAgent,
  onLabelMenu,
  onLabelCheckout,
  onLabelTrack,
  onRefDrop,
  onEndReached,
  wipCounts,
  inline,
  wipMessage = '',
  onWipMessage,
  pinned,
  onJumpToPinned,
  searchHits,
  stats,
  onNeedStats,
  highlightRows = true,
  fadedRefs = true,
}) {
  const cols = { ...DEFAULT_COLUMNS, ...columns };
  const geo = cols.compactGraph ? GEOMETRY.compact : GEOMETRY.normal;
  // Widths (px) the columns were dragged to; unset is the default.
  const [widths, setWidths] = usePersistedState('columnWidths', {});
  const rootRef = useRef(null);
  const refsW = cols.compactRefs ? ICON_W : (widths.refs ?? REFS_W);
  const changesW = widths.changes ?? CHANGES_W;
  const headSha = status?.oid;
  const showWip = Boolean(wipCounts);
  const commits = useMemo(() => {
    const rows = withStashes(log, stashes);
    return showWip
      ? [{ sha: WIP, parents: headSha ? [headSha] : [], subject: 'Work in progress', author: '', email: '' }, ...rows]
      : rows;
  }, [log, stashes, showWip, headSha]);
  // "Pin to Left": that branch's line takes the leftmost column.
  const pinnedSha =
    pinned &&
    (pinned.startsWith('refs/heads/')
      ? refs?.local.find((b) => `refs/heads/${b.name}` === pinned)
      : refs?.remote.find((b) => `refs/remotes/${b.name}` === pinned)
    )?.sha;
  const chain = useMemo(() => (pinnedSha ? pinnedChain(commits, pinnedSha) : null), [commits, pinnedSha]);
  const layout = useMemo(() => layoutGraph(commits, chain), [commits, chain]);
  const labels = useMemo(() => buildLabels(refs, status), [refs, status]);
  // Which labels each row belongs to, for highlighting and faded labels.
  const owners = useMemo(
    () => (highlightRows || fadedRefs ? refOwners(commits, labels) : null),
    [commits, labels, highlightRows, fadedRefs],
  );
  // The label under the pointer: rows that aren't its branch's are dimmed.
  const [hoverLabel, setHoverLabel] = useState(null);
  const hoverIds = useMemo(
    () => (hoverLabel && highlightRows ? labelIds(hoverLabel) : null),
    [hoverLabel, highlightRows],
  );
  // The bar's full width stands for this many lines: nearly the largest
  // change loaded, so one huge commit doesn't flatten every other bar.
  const statsScale = useMemo(() => {
    const totals = Object.values(stats ?? {})
      .map((s) => s.additions + s.deletions)
      .sort((a, b) => a - b);
    return Math.max(1, totals[Math.floor((totals.length - 1) * 0.95)] ?? 1);
  }, [stats]);

  const matches = useMemo(() => {
    const q = search?.trim().toLowerCase();
    if (!q) return null;
    // The search over the whole history, once it has answered.
    if (searchHits) return searchHits;
    return new Set(
      commits
        .filter((c) => c.sha !== WIP)
        .filter((c) => c.subject.toLowerCase().includes(q) || c.author.toLowerCase().includes(q) || c.sha.startsWith(q))
        .map((c) => c.sha),
    );
  }, [commits, search, searchHits]);

  const scrollRef = useRef(null);
  // The ref popover; closing waits a moment so the pointer can move onto it.
  const [hover, setHover] = useState(null);
  const hideTimer = useRef(null);
  const keepHover = () => clearTimeout(hideTimer.current);
  const dropHover = () => {
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setHover(null), 120);
  };
  const showHover = (e, rowLabels, color) => {
    keepHover();
    const cell = e.currentTarget;
    const name = cell.querySelector('.ref-name');
    if (
      !rowLabels?.length ||
      (rowLabels.length === 1 && !cols.compactRefs && !(name && name.scrollWidth > name.clientWidth))
    ) {
      setHover(null);
      return;
    }
    const r = cell.getBoundingClientRect();
    setHover({ labels: rowLabels, color, rect: { left: r.left + 4, top: r.top + 3, width: r.width - 8 } });
  };
  useEffect(() => () => clearTimeout(hideTimer.current), []);
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(800);

  useEffect(() => {
    const el = scrollRef.current;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!focus) return;
    const idx = commits.findIndex((c) => c.sha === focus.sha);
    const el = scrollRef.current;
    if (idx === -1 || !el) return;
    const top = idx * ROW;
    if (top < el.scrollTop || top > el.scrollTop + el.clientHeight - ROW * 2)
      el.scrollTop = Math.max(0, top - el.clientHeight / 3);
  }, [focus, commits]);

  const graphW = Math.max(cols.compactGraph ? 60 : 70, Math.min(layout.maxCols, MAX_LANES) * geo.lane + 12);
  const graphColW = widths.graph ?? graphW;
  const vars = {
    '--w-refs': `${refsW}px`,
    '--w-graph': `${graphColW}px`,
    '--w-author': `${widths.author ?? AUTHOR_W}px`,
    '--w-changes': `${changesW}px`,
    '--w-date': `${widths.date ?? DATE_W}px`,
    '--w-sha': `${widths.sha ?? SHA_W}px`,
  };
  const grip = (key, width, dir = 1) => (
    <Splitter
      className="col-split"
      hostRef={rootRef}
      name={`--w-${key}`}
      width={width}
      min={COL_MIN}
      max={COL_MAX}
      dir={dir}
      onResize={(w) => setWidths((m) => ({ ...m, [key]: w ?? undefined }))}
    />
  );
  // Commit message takes the room the other columns leave, so an edge to its
  // right resizes the column after it (dragging left widens that one). The
  // last column's edge and an icon-only Author have none.
  const tail = ['author', 'changes', 'date', 'sha'].filter((k) => cols[k]);
  const tailGrip = (key) => {
    const next = tail[key ? tail.indexOf(key) + 1 : 0];
    return next && !(next === 'author' && cols.compactAuthor) ? grip(next, colW[next], -1) : null;
  };
  const colW = {
    author: widths.author ?? AUTHOR_W,
    changes: changesW,
    date: widths.date ?? DATE_W,
    sha: widths.sha ?? SHA_W,
  };
  const start = Math.max(0, Math.floor(scroll / ROW) - 15);
  const end = Math.min(commits.length, Math.ceil((scroll + height) / ROW) + 15);
  // Ask for the Changes column's numbers of the rows on screen.
  useEffect(() => {
    if (!cols.changes || !onNeedStats) return;
    const missing = commits
      .slice(start, end)
      .filter((c) => c.sha !== WIP && stats?.[c.sha] === undefined)
      .map((c) => c.sha);
    if (missing.length) onNeedStats(missing);
  }, [cols.changes, onNeedStats, commits, start, end, stats]);
  const selSha =
    selection.type === 'commit' || selection.type === 'stash' || selection.type === 'pr'
      ? selection.sha
      : selection.type === 'wip'
        ? WIP
        : null;
  const picked = selection.type === 'commits' ? new Set(selection.shas) : null;

  return (
    <div ref={rootRef} className={`graph desc-${cols.desc}`} style={vars}>
      <div className="graph-header">
        {cols.refs && (
          <span className="c-refs" title={cols.compactRefs ? 'Refs' : undefined}>
            {cols.compactRefs ? <Icon name="branch" size={12} /> : 'Refs'}
            {!cols.compactRefs && grip('refs', refsW)}
          </span>
        )}
        {cols.graph && (
          <span className="c-graph">
            Graph
            {grip('graph', graphColW)}
          </span>
        )}
        <span className="c-msg">
          {cols.message ? 'Commit message' : ''}
          {tailGrip(null)}
        </span>
        {cols.author && (
          <span
            className={`c-author ${cols.compactAuthor ? 'compact' : ''}`}
            title={cols.compactAuthor ? 'Author' : undefined}
          >
            {cols.compactAuthor ? <Icon name="user" size={12} /> : 'Author'}
            {tailGrip('author')}
          </span>
        )}
        {cols.changes && (
          <span className="c-changes">
            Changes
            {tailGrip('changes')}
          </span>
        )}
        {cols.date && (
          <span className="c-date">
            Date / Time
            {tailGrip('date')}
          </span>
        )}
        {cols.sha && (
          <span className="c-sha">
            SHA
            {tailGrip('sha')}
          </span>
        )}
        {pinnedSha && (
          <button
            className="icon-btn tiny header-pin"
            title="Scroll to the pinned branch"
            onClick={() => onJumpToPinned?.(pinnedSha)}
          >
            <Icon name="pin" size={13} />
          </button>
        )}
        <button className="icon-btn tiny header-gear" title="Choose columns" onClick={onColumnsMenu}>
          <Icon name="gear" size={13} />
        </button>
      </div>
      <div
        className="graph-scroll"
        ref={scrollRef}
        role="listbox"
        aria-label="Commits"
        tabIndex={0}
        aria-activedescendant={selSha ? rowId(selSha) : undefined}
        // The menu key or Shift+F10 opens the selected commit's menu.
        onKeyDown={(e) => {
          if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
          const row = selSha && document.getElementById(rowId(selSha));
          if (!row) return;
          e.preventDefault();
          const r = row.getBoundingClientRect();
          row.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX: r.left + 200,
              clientY: r.bottom,
            }),
          );
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          setScroll(el.scrollTop);
          setHover(null);
          setHoverLabel(null);
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - ROW * 10) onEndReached?.();
        }}
      >
        {commits.length === 0 && (
          <div className="empty-graph">
            <Empty art={<NoCommits />} title="No commits yet">
              Stage some files and make the first commit.
            </Empty>
          </div>
        )}
        <div style={{ height: commits.length * ROW, position: 'relative' }}>
          {commits.slice(start, end).map((c, i) => {
            const idx = start + i;
            const row = layout.rows[idx];
            const color = laneColor(row.col);
            const isWip = c.sha === WIP;
            const isHead = c.sha === headSha;
            const stash = c.stash;
            const rowLabels = isWip || stash ? null : labels.get(c.sha);
            const dim = matches && !isWip && !matches.has(c.sha);
            const selected = picked ? picked.has(c.sha) : selSha === c.sha;
            const owner = owners?.get(c.sha);
            const refDim = hoverIds && !isWip && !ownedBy(owner, hoverIds, !!hoverLabel.tag);
            // The faded label: the branch a commit without labels belongs to,
            // shown while the row is hovered or selected.
            const faded = fadedRefs && !rowLabels && !isWip && !stash ? owner?.inherited : null;
            const creating = inline?.kind === 'create' && inline.sha === (isWip ? WIP : c.sha);
            // A ref dropped anywhere on a labelled row goes to its first label.
            const drop = rowLabels?.[0] && !rowLabels[0].head ? dropTarget(rowLabels[0], onRefDrop) : null;
            return (
              <div
                key={c.sha}
                {...drop}
                id={rowId(c.sha)}
                role="option"
                aria-selected={selected}
                aria-setsize={commits.length}
                aria-posinset={idx + 1}
                className={`graph-row ${selected ? 'selected' : ''} ${dim ? 'dim' : ''} ${refDim ? 'ref-dim' : ''} ${selected && !picked ? 'show-faded' : ''} ${c.parents.length > 1 ? 'merge' : ''} ${isWip ? 'wip' : ''} ${stash ? 'stash' : ''}`}
                style={{ top: idx * ROW, '--lane': color, ...(selected ? { background: `${color}30` } : null) }}
                onClick={(e) =>
                  onSelect(
                    isWip
                      ? { type: 'wip' }
                      : stash
                        ? { type: 'stash', ref: stash.ref, sha: stash.sha }
                        : { type: 'commit', sha: c.sha },
                    e,
                  )
                }
                onContextMenu={(e) => (stash ? onStashMenu?.(e, stash) : isWip ? onWipMenu?.(e) : onCommitMenu(e, c))}
              >
                {cols.refs && (
                  <span
                    className="c-refs"
                    onMouseEnter={(e) => !inline && showHover(e, rowLabels, color)}
                    onMouseLeave={dropHover}
                  >
                    {creating ? (
                      <InlineInput
                        placeholder="Enter branch name"
                        color={color}
                        onSubmit={inline.onSubmit}
                        onCancel={inline.onCancel}
                      />
                    ) : faded ? (
                      <span className="faded-refs">
                        <RefLabels
                          labels={faded}
                          color={color}
                          onContext={onLabelMenu}
                          onCheckout={onLabelCheckout}
                          onTrack={onLabelTrack}
                          onRefDrop={onRefDrop}
                          iconOnly={cols.compactRefs}
                          faded
                          onHoverLabel={selected && !picked ? setHoverLabel : undefined}
                        />
                      </span>
                    ) : (
                      <RefLabels
                        labels={rowLabels}
                        color={color}
                        onContext={onLabelMenu}
                        onCheckout={onLabelCheckout}
                        onTrack={onLabelTrack}
                        onRefDrop={onRefDrop}
                        renaming={inline?.kind === 'rename' ? inline.name : null}
                        inline={inline}
                        iconOnly={cols.compactRefs}
                        onHoverLabel={setHoverLabel}
                      />
                    )}
                    {(rowLabels?.length > 0 || creating) && <span className="ref-line" style={{ background: color }} />}
                  </span>
                )}
                {cols.graph && (
                  <span className="c-graph">
                    <GraphCell
                      row={row}
                      commit={c}
                      isHead={isHead}
                      hasRefs={cols.refs && rowLabels?.length > 0}
                      compact={cols.compactGraph}
                    />
                  </span>
                )}
                <span className="c-msg" title={isWip ? '' : [c.subject, c.description].filter(Boolean).join('\n\n')}>
                  <span className="msg-bar" style={{ background: color }} />
                  {isWip && wipCounts.conflict ? (
                    <span className="conflict-banner">
                      <Icon name="warning" size={13} /> {wipCounts.conflict}
                    </span>
                  ) : isWip ? (
                    <span className="wip-msg">
                      <WipInput value={wipMessage} onChange={onWipMessage} />
                      <span className="wip-counts">
                        {wipCounts.modified > 0 && (
                          <span className="wc mod">
                            <Icon name="edit" size={12} />
                            {wipCounts.modified}
                          </span>
                        )}
                        {wipCounts.added > 0 && (
                          <span className="wc add">
                            <Icon name="plus" size={12} />
                            {wipCounts.added}
                          </span>
                        )}
                        {wipCounts.deleted > 0 && (
                          <span className="wc del">
                            <Icon name="minus" size={12} />
                            {wipCounts.deleted}
                          </span>
                        )}
                        {wipCounts.conflicted > 0 && <span className="wc del">!{wipCounts.conflicted}</span>}
                      </span>
                      {wipAgent && <AgentChip task={wipAgent} />}
                    </span>
                  ) : cols.message ? (
                    <span className="msg-text">
                      {c.subject}
                      {c.description && cols.desc !== 'never' && <span className="msg-desc">{c.description}</span>}
                    </span>
                  ) : null}
                </span>
                {cols.author && (
                  <span
                    className={`c-author ${cols.compactAuthor ? 'compact' : ''}`}
                    title={cols.compactAuthor && c.author ? `${c.author} <${c.email}>` : c.email}
                  >
                    {!isWip && !stash && (
                      <>
                        <Avatar email={c.email} name={c.author} />
                        {!cols.compactAuthor && c.author}
                      </>
                    )}
                  </span>
                )}
                {cols.changes && (
                  <span className="c-changes" title={isWip ? '' : changesTitle(stats?.[c.sha])}>
                    {!isWip && <ChangesCell stats={stats?.[c.sha]} scale={statsScale} width={changesW} />}
                  </span>
                )}
                {cols.date && <span className="c-date">{isWip ? '' : formatDate(c.time, 'dateTime')}</span>}
                {cols.sha && (
                  <span className="c-sha mono">
                    {!isWip && !stash && (
                      // A click copies the full SHA instead of selecting the row.
                      <span
                        className="sha-copy"
                        title="Copy commit SHA"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCopySha(c.sha);
                        }}
                      >
                        {short(c.sha)}
                      </span>
                    )}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {hover && !inline && (
        <RefPopover
          hover={hover}
          onEnter={keepHover}
          onLeave={dropHover}
          onContext={onLabelMenu}
          onCheckout={onLabelCheckout}
          onTrack={onLabelTrack}
          onRefDrop={onRefDrop}
          onHoverLabel={setHoverLabel}
        />
      )}
    </div>
  );
}
