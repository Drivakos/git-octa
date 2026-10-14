import { useEffect, useMemo, useRef, useState } from 'react';
import { laneColor, layoutGraph, pinnedChain, withStashes, WIP } from '../graph.js';
import { short, trackCounts } from '../util.js';
import { formatDate } from '../datefmt.js';
import Icon, { PATHS } from '../icons.jsx';
import Avatar, { SvgAvatar } from './Avatar.jsx';
import { dragSource, dropTarget } from '../dnd.js';

const ROW = 30;
const LANE = 22;
const NODE_R = 10;
const MAX_LANES = 20;
const REFS_W = 190;
const ELBOW = 8;

const lx = (j) => j * LANE + LANE / 2 + 6;

// A line from (x1, y1) along y to the node's row, then across to x2, with
// a rounded corner: how a column joins a node in another one.
function elbow(x1, y1, x2, y2) {
  const dir = x2 > x1 ? 1 : -1;
  const down = y2 > y1 ? 1 : -1;
  return `M${x1} ${y1}V${y2 - down * ELBOW}Q${x1} ${y2} ${x1 + dir * ELBOW} ${y2}H${x2}`;
}

function GraphCell({ row, commit, width, isHead, hasRefs }) {
  const mid = ROW / 2;
  const cx = lx(row.col);
  const color = laneColor(row.col);
  const paths = [];
  for (const [k, e] of row.edges) {
    const x = lx(k);
    const stroke = laneColor(k);
    const line = (key, d, dashed) => paths.push(<path key={key} d={d} stroke={stroke} strokeDasharray={dashed ? '4 4' : undefined} />);
    if (e.pass) line(`p${k}`, `M${x} 0V${ROW}`, e.pass.dashed);
    if (e.end) line(`e${k}`, k === row.col ? `M${x} 0V${mid}` : elbow(x, 0, cx, mid), e.end.dashed);
    if (e.start) line(`s${k}`, k === row.col ? `M${x} ${mid}V${ROW}` : elbow(x, ROW, cx, mid), e.start.dashed);
  }

  let node;
  if (commit.stash) {
    // The stash marker: a dashed box with the stash icon.
    const s = NODE_R - 1;
    node = (
      <g>
        <rect x={cx - s} y={mid - s} width={s * 2} height={s * 2} rx="2" style={{ fill: 'var(--bg-graph)' }} stroke={color} strokeWidth="1.5" strokeDasharray="2 2" />
        <path d={PATHS.stash} transform={`translate(${cx - 6} ${mid - 6}) scale(0.5)`} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    );
  } else if (commit.sha === WIP) {
    node = <circle cx={cx} cy={mid} r={NODE_R - 1} style={{ fill: 'var(--bg-graph)' }} stroke={color} strokeWidth="2" strokeDasharray="3 3" />;
  } else if (commit.parents.length > 1) {
    node = <circle cx={cx} cy={mid} r={5} fill={color} />;
  } else {
    node = (
      <g>
        <SvgAvatar id={commit.sha} email={commit.email} name={commit.author} cx={cx} cy={mid} r={NODE_R} ring={color} />
        {isHead && <circle cx={cx} cy={mid} r={NODE_R + 3.5} fill="none" stroke={color} strokeWidth="1.5" opacity="0.7" />}
      </g>
    );
  }

  return (
    <svg className="graph-cell" width={width} height={ROW}>
      {/* the lane-coloured band from the node to its message */}
      <rect x={cx} y={4} width={Math.max(0, width - cx)} height={ROW - 8} fill={color} opacity={commit.sha === WIP || commit.stash ? 0.1 : 0.16} />
      {hasRefs && <line x1={0} y1={mid} x2={cx - NODE_R} y2={mid} stroke={color} strokeWidth="1.5" />}
      <g fill="none" strokeWidth="2">{paths}</g>
      {node}
    </svg>
  );
}

// Group refs on one commit into labels: a local branch and
// remote branches with the same name share one label.
function buildLabels(refs, status) {
  const map = new Map();
  const get = (sha) => { if (!map.has(sha)) map.set(sha, []); return map.get(sha); };
  refs?.local.forEach((b) => get(b.sha).push({ key: `l:${b.name}`, name: b.name, local: b, remotes: [], current: b.current }));
  refs?.remote.forEach((rb) => {
    const list = get(rb.sha);
    const label = list.find((l) => l.local && l.name === rb.branch);
    if (label) label.remotes.push(rb);
    else list.push({ key: `r:${rb.name}`, name: rb.name, local: null, remotes: [rb] });
  });
  refs?.tags.forEach((t) => get(t.sha).push({ key: `t:${t.name}`, name: t.name, tag: t, remotes: [] }));
  if (status && !status.branch && status.oid) get(status.oid).unshift({ key: 'HEAD', name: 'HEAD', head: true, remotes: [] });
  for (const [sha, list] of map) list.forEach((l) => { l.sha = sha; });
  for (const list of map.values()) list.sort((a, b) => (b.current ? 1 : 0) - (a.current ? 1 : 0) || (b.head ? 1 : 0) - (a.head ? 1 : 0));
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
  const tip = t.ahead && t.behind ? `${t.behind} commit(s) behind and ${t.ahead} commit(s) ahead of ${up}\nDouble-click to pull changes`
    : t.behind ? `${t.behind} commit(s) behind ${up}\nDouble-click to pull changes`
      : `${t.ahead} commit(s) ahead of ${up}\nDouble-click to push changes`;
  return (
    <span className="ref-track" title={tip} onDoubleClick={(e) => { e.stopPropagation(); onTrack?.(label, t); }}>
      {t.behind > 0 && <span><Icon name="down" size={10} />{t.behind}</span>}
      {t.ahead > 0 && <span><Icon name="up" size={10} />{t.ahead}</span>}
    </span>
  );
}

// Drag a label onto another one for a merge / rebase / push menu.
function RefPill({ l, style, onContext, onCheckout, onTrack, onRefDrop }) {
  const dnd = l.head ? {} : { ...dragSource(l), ...dropTarget(l, onRefDrop) };
  return (
    <span
      {...dnd}
      className={`ref-label ${l.current ? 'current' : ''} ${l.tag ? 'tag' : ''}`}
      style={style}
      title={[l.name, ...l.remotes.map((r) => r.name)].join('\n')}
      onDoubleClick={(e) => { e.stopPropagation(); onCheckout(l); }}
      onContextMenu={(e) => { e.stopPropagation(); onContext(e, l); }}
    >
      {l.current && <Icon name="check" size={12} />}
      <span className="ref-name">{l.name}</span>
      <TrackIndicator label={l} onTrack={onTrack} />
      {l.local && <Icon name="laptop" size={12} />}
      {l.remotes.length > 0 && <Icon name="cloud" size={12} />}
      {l.tag && <Icon name="tag" size={12} />}
    </span>
  );
}

const pillStyle = (color) => ({ background: `${color}38`, borderColor: `${color}aa` });

function RefLabels({ labels, color, onContext, onCheckout, onTrack, onRefDrop, renaming, inline }) {
  if (!labels?.length) return null;
  const [first, ...rest] = labels;
  const style = pillStyle(color);
  return (
    <>
      {renaming && first.local?.name === renaming
        ? <InlineInput initial={first.name} color={color} onSubmit={inline.onSubmit} onCancel={inline.onCancel} />
        : <RefPill l={first} style={style} onContext={onContext} onCheckout={onCheckout} onTrack={onTrack} onRefDrop={onRefDrop} />}
      {rest.length > 0 && <span className="ref-more" style={style}>+{rest.length}</span>}
    </>
  );
}

// The hover list: every label on the commit at full width, over the
// graph. Double-click one to check it out.
function RefPopover({ hover, onEnter, onLeave, onContext, onCheckout, onTrack, onRefDrop }) {
  const { labels, color, rect } = hover;
  const style = pillStyle(color);
  return (
    <div className="ref-popover" style={{ left: rect.left, top: rect.top, minWidth: rect.width, background: `color-mix(in srgb, ${color} 22%, var(--bg-graph))`, borderColor: `${color}aa` }}
      onMouseEnter={onEnter} onMouseLeave={onLeave} onClick={(e) => e.stopPropagation()}>
      {labels.map((l) => (
        <RefPill key={l.key} l={l} style={l.current ? style : undefined} onContext={onContext} onTrack={onTrack} onRefDrop={onRefDrop}
          onCheckout={(x) => { onCheckout(x); onLeave(); }} />
      ))}
    </div>
  );
}

// The "// WIP" box on the WIP row: the work-in-progress message. It
// is the commit summary too, and Stash uses it as the stash's name.
function WipInput({ value, onChange }) {
  return (
    <input
      className="wip-box wip-input"
      data-test="wip-input"
      placeholder="// WIP"
      title="Name your work in progress: it becomes the commit summary, and Stash uses it as the stash name"
      spellCheck={false}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        // Keep graph shortcuts (arrows, j/k, …) out of the text box.
        e.stopPropagation();
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) window.dispatchEvent(new Event(e.shiftKey ? 'octa:commit-all' : 'octa:commit'));
        else if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
      }}
    />
  );
}

// "Show … in graph" options; `desc` is 'always', 'hover' or 'never'.
export const DEFAULT_COLUMNS = { refs: true, graph: true, message: true, desc: 'always', author: false, date: false, sha: false };

export default function Graph({
  log, stashes, refs, status, selection, focus, search, columns, onColumnsMenu,
  onSelect, onCommitMenu, onStashMenu, onLabelMenu, onLabelCheckout, onLabelTrack, onRefDrop, onEndReached, wipCounts, inline, wipMessage = '', onWipMessage,
  pinned, onJumpToPinned, searchHits,
}) {
  const cols = { ...DEFAULT_COLUMNS, ...columns };
  const headSha = status?.oid;
  const showWip = Boolean(wipCounts);
  const commits = useMemo(() => {
    const rows = withStashes(log, stashes);
    return showWip ? [{ sha: WIP, parents: headSha ? [headSha] : [], subject: '// WIP', author: '', email: '' }, ...rows] : rows;
  }, [log, stashes, showWip, headSha]);
  // "Pin to Left": that branch's line takes the leftmost column.
  const pinnedSha = pinned && (pinned.startsWith('refs/heads/') ? refs?.local.find((b) => `refs/heads/${b.name}` === pinned)
    : refs?.remote.find((b) => `refs/remotes/${b.name}` === pinned))?.sha;
  const chain = useMemo(() => (pinnedSha ? pinnedChain(commits, pinnedSha) : null), [commits, pinnedSha]);
  const layout = useMemo(() => layoutGraph(commits, chain), [commits, chain]);
  const labels = useMemo(() => buildLabels(refs, status), [refs, status]);

  const matches = useMemo(() => {
    const q = search?.trim().toLowerCase();
    if (!q) return null;
    // The search over the whole history, once it has answered.
    if (searchHits) return searchHits;
    return new Set(commits.filter((c) => c.sha !== WIP).filter((c) => c.subject.toLowerCase().includes(q) || c.author.toLowerCase().includes(q) || c.sha.startsWith(q)).map((c) => c.sha));
  }, [commits, search, searchHits]);

  const scrollRef = useRef(null);
  // The ref popover; closing waits a moment so the pointer can move onto it.
  const [hover, setHover] = useState(null);
  const hideTimer = useRef(null);
  const keepHover = () => clearTimeout(hideTimer.current);
  const dropHover = () => { clearTimeout(hideTimer.current); hideTimer.current = setTimeout(() => setHover(null), 120); };
  const showHover = (e, rowLabels, color) => {
    keepHover();
    const cell = e.currentTarget;
    const name = cell.querySelector('.ref-name');
    if (!rowLabels?.length || (rowLabels.length === 1 && !(name && name.scrollWidth > name.clientWidth))) { setHover(null); return; }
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
    if (top < el.scrollTop || top > el.scrollTop + el.clientHeight - ROW * 2) el.scrollTop = Math.max(0, top - el.clientHeight / 3);
  }, [focus, commits]);

  const graphW = Math.max(70, Math.min(layout.maxCols, MAX_LANES) * LANE + 12);
  const start = Math.max(0, Math.floor(scroll / ROW) - 15);
  const end = Math.min(commits.length, Math.ceil((scroll + height) / ROW) + 15);
  const selSha = selection.type === 'commit' || selection.type === 'stash' || selection.type === 'pr' ? selection.sha : selection.type === 'wip' ? WIP : null;
  const picked = selection.type === 'commits' ? new Set(selection.shas) : null;

  return (
    <div className={`graph desc-${cols.desc}`}>
      <div className="graph-header">
        {cols.refs && <span className="c-refs" style={{ width: REFS_W }}>Branch / Tag</span>}
        {cols.graph && <span className="c-graph" style={{ width: graphW }}>Graph</span>}
        <span className="c-msg">{cols.message ? 'Commit message' : ''}</span>
        {cols.author && <span className="c-author">Author</span>}
        {cols.date && <span className="c-date">Date / Time</span>}
        {cols.sha && <span className="c-sha">SHA</span>}
        {pinnedSha && <button className="icon-btn tiny header-pin" title="Jump to pinned branch" onClick={() => onJumpToPinned?.(pinnedSha)}><Icon name="pin" size={13} /></button>}
        <button className="icon-btn tiny header-gear" title="Choose columns" onClick={onColumnsMenu}><Icon name="gear" size={13} /></button>
      </div>
      <div className="graph-scroll" ref={scrollRef} onScroll={(e) => {
        const el = e.currentTarget;
        setScroll(el.scrollTop);
        setHover(null);
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - ROW * 10) onEndReached?.();
      }}>
        {commits.length === 0 && <div className="empty-graph muted">No commits yet. Stage some files and make the first commit.</div>}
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
            // A ref dropped anywhere on a labelled row goes to its first label.
            const drop = rowLabels?.[0] && !rowLabels[0].head ? dropTarget(rowLabels[0], onRefDrop) : null;
            return (
              <div
                key={c.sha}
                {...drop}
                className={`graph-row ${selected ? 'selected' : ''} ${dim ? 'dim' : ''} ${c.parents.length > 1 ? 'merge' : ''} ${isWip ? 'wip' : ''} ${stash ? 'stash' : ''}`}
                style={{ top: idx * ROW, '--lane': color, ...(selected ? { background: `${color}30` } : null) }}
                onClick={(e) => onSelect(isWip ? { type: 'wip' } : stash ? { type: 'stash', ref: stash.ref, sha: stash.sha } : { type: 'commit', sha: c.sha }, e)}
                onContextMenu={(e) => (stash ? onStashMenu?.(e, stash) : !isWip && onCommitMenu(e, c))}
              >
                {cols.refs && <span className="c-refs" style={{ width: REFS_W }}
                  onMouseEnter={(e) => !inline && showHover(e, rowLabels, color)} onMouseLeave={dropHover}>
                  {inline?.kind === 'create' && inline.sha === (isWip ? WIP : c.sha) ? (
                    <InlineInput placeholder="Enter branch name" color={color} onSubmit={inline.onSubmit} onCancel={inline.onCancel} />
                  ) : (
                    <RefLabels labels={rowLabels} color={color} onContext={onLabelMenu} onCheckout={onLabelCheckout} onTrack={onLabelTrack} onRefDrop={onRefDrop}
                      renaming={inline?.kind === 'rename' ? inline.name : null} inline={inline} />
                  )}
                  {(rowLabels?.length > 0 || (inline?.kind === 'create' && inline.sha === (isWip ? WIP : c.sha))) && <span className="ref-line" style={{ background: color }} />}
                </span>}
                {cols.graph && <span className="c-graph" style={{ width: graphW }}>
                  <GraphCell row={row} commit={c} width={graphW} isHead={isHead} hasRefs={cols.refs && rowLabels?.length > 0} />
                </span>}
                <span className="c-msg" title={isWip ? '' : [c.subject, c.description].filter(Boolean).join('\n\n')}>
                  <span className="msg-bar" style={{ background: color }} />
                  {isWip && wipCounts.conflict ? (
                    <span className="conflict-banner"><Icon name="warning" size={13} /> {wipCounts.conflict}</span>
                  ) : isWip ? (
                    <span className="wip-msg">
                      <WipInput value={wipMessage} onChange={onWipMessage} />
                      <span className="wip-counts">
                        {wipCounts.modified > 0 && <span className="wc mod"><Icon name="edit" size={12} />{wipCounts.modified}</span>}
                        {wipCounts.added > 0 && <span className="wc add"><Icon name="plus" size={12} />{wipCounts.added}</span>}
                        {wipCounts.deleted > 0 && <span className="wc del"><Icon name="minus" size={12} />{wipCounts.deleted}</span>}
                        {wipCounts.conflicted > 0 && <span className="wc del">!{wipCounts.conflicted}</span>}
                      </span>
                    </span>
                  ) : cols.message ? (
                    <span className="msg-text">
                      {c.subject}
                      {c.description && cols.desc !== 'never' && <span className="msg-desc">{c.description}</span>}
                    </span>
                  ) : null}
                </span>
                {cols.author && (
                  <span className="c-author" title={c.email}>
                    {!isWip && !stash && <><Avatar email={c.email} name={c.author} />{c.author}</>}
                  </span>
                )}
                {cols.date && <span className="c-date">{isWip ? '' : formatDate(c.time, 'dateTime')}</span>}
                {cols.sha && <span className="c-sha mono">{isWip || stash ? '' : short(c.sha)}</span>}
              </div>
            );
          })}
        </div>
      </div>
      {hover && !inline && (
        <RefPopover hover={hover} onEnter={keepHover} onLeave={dropHover} onContext={onLabelMenu}
          onCheckout={onLabelCheckout} onTrack={onLabelTrack} onRefDrop={onRefDrop} />
      )}
    </div>
  );
}
