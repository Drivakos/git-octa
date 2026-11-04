import { useEffect, useMemo, useRef, useState } from 'react';
import * as api from '../api.js';
import { hunkPatch, linesPatch, parseDiff, revertPatch } from '../diff.js';
import { highlightHunk, highlightLines, highlighterReady, langFor, loadHighlighter, markHtml } from '../highlight.js';
import Icon from '../icons.jsx';
import { fileSize as bytes, hue, relTime, short, splitPath } from '../util.js';
import Avatar from './Avatar.jsx';
import { StatusIcon } from './FileList.jsx';
import { keyLabel } from '../keys.js';
import { Bar, Shape } from './Loading.jsx';
import Notice from './Notice.jsx';

const MODE_LABEL = { unstaged: 'Unstaged', staged: 'Staged', untracked: 'Untracked' };
const IMAGE_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  avif: 'image/avif',
};
const LARGE = 1_500_000;
const FULL_FILE = 1_000_000;

// Number each line of a hunk, then mark the changed words in paired -/+ lines.
function numbered(hunk) {
  let o = hunk.oldStart;
  let n = hunk.newStart;
  const lines = hunk.lines.map((line) => {
    const t = line[0];
    if (t === '+') return { t: 'add', text: line.slice(1), n: n++ };
    if (t === '-') return { t: 'del', text: line.slice(1), o: o++ };
    if (t === '\\') return { t: 'meta', text: line };
    return { t: 'ctx', text: line.slice(1), o: o++, n: n++ };
  });
  for (const [a, b] of pairs(lines)) {
    if (!a || !b) continue;
    let p = 0;
    while (p < a.text.length && p < b.text.length && a.text[p] === b.text[p]) p++;
    let s = 0;
    while (
      s < a.text.length - p &&
      s < b.text.length - p &&
      a.text[a.text.length - 1 - s] === b.text[b.text.length - 1 - s]
    )
      s++;
    const changedA = a.text.length - p - s;
    const changedB = b.text.length - p - s;
    // Only highlight when the lines are mostly alike; otherwise it is noise.
    if (p + s > 0 && changedA < a.text.length * 0.8 && changedB < b.text.length * 0.8) {
      a.mark = [p, a.text.length - s];
      b.mark = [p, b.text.length - s];
    }
  }
  return lines;
}

// Pair runs of deletions with the additions that follow them.
function pairs(lines) {
  const out = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (l.t === 'ctx' || l.t === 'meta') {
      out.push([l, l, true]);
      i++;
      continue;
    }
    const dels = [];
    const adds = [];
    while (i < lines.length && lines[i].t === 'del') dels.push(lines[i++]);
    while (i < lines.length && lines[i].t === 'add') adds.push(lines[i++]);
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) out.push([dels[k] ?? null, adds[k] ?? null]);
  }
  return out;
}

// `html` is the line coloured by its language (highlight.js output, so the
// text in it is already escaped).
function Code({ line }) {
  if (line.html)
    return <span dangerouslySetInnerHTML={{ __html: line.mark ? markHtml(line.html, line.mark) : line.html }} />;
  if (!line.mark) return line.text || ' ';
  const [from, to] = line.mark;
  return (
    <>
      {line.text.slice(0, from)}
      <span className="word">{line.text.slice(from, to)}</span>
      {line.text.slice(to)}
    </>
  );
}

// A long table draws BLOCK rows at a time: the blocks near the screen, which
// then stay drawn; each other block is one empty row of about its height
// (rows are 1.65em tall unless a line wraps). A 25,000-line Inline View or
// File View then opens at once instead of stalling the window.
const BLOCK = 250;
const FIRST_BLOCKS = new Set([0, 1]);
function LazyRows({ rows, cols, render }) {
  const [drawn, setDrawn] = useState({ rows, blocks: FIRST_BLOCKS });
  const blocks = drawn.rows === rows ? drawn.blocks : FIRST_BLOCKS;
  const count = Math.ceil(rows.length / BLOCK);
  const holders = useRef(new Map());
  useEffect(() => {
    if (count <= FIRST_BLOCKS.size) return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        const near = entries.filter((e) => e.isIntersecting).map((e) => Number(e.target.dataset.block));
        if (near.length)
          setDrawn((d) => ({ rows, blocks: new Set([...(d.rows === rows ? d.blocks : FIRST_BLOCKS), ...near]) }));
      },
      { rootMargin: '1500px 0px' },
    );
    for (const el of holders.current.values()) io.observe(el);
    return () => io.disconnect();
  }, [rows, count, blocks]);
  return range(count).map((b) => {
    const from = b * BLOCK;
    const n = Math.min(BLOCK, rows.length - from);
    return blocks.has(b) ? (
      <tbody key={b}>{range(n, from).map((i) => render(rows[i], i))}</tbody>
    ) : (
      <tbody key={b}>
        <tr
          className="diff-hold"
          data-block={b}
          ref={(el) => (el ? holders.current.set(b, el) : holders.current.delete(b))}
          style={{ height: `${n * 1.65}em` }}
        >
          <td colSpan={cols} />
        </tr>
      </tbody>
    );
  });
}

// With `onPick`, clicking the gutter of a changed line selects it for
// staging / unstaging / discarding lines (Shift extends the selection).
function UnifiedLines({ lines, selected, onPick }) {
  const pickable = (l) => onPick && (l.t === 'add' || l.t === 'del');
  return (
    <table className={`diff-table ${onPick ? 'selectable' : ''}`}>
      <LazyRows
        rows={lines}
        cols={4}
        render={(l, i) => {
          const gutter = pickable(l)
            ? { onClick: (e) => onPick(i, e.shiftKey), title: 'Select this line (Shift: range)' }
            : {};
          return (
            <tr key={i} className={`${l.t} ${selected?.has(i) ? 'picked' : ''}`}>
              <td className="ln" {...gutter}>
                {l.o ?? ''}
              </td>
              <td className="ln" {...gutter}>
                {l.n ?? ''}
              </td>
              <td className="sign" {...gutter}>
                {l.t === 'add' ? '+' : l.t === 'del' ? '-' : ''}
              </td>
              <td className="code">
                <Code line={l} />
              </td>
            </tr>
          );
        }}
      />
    </table>
  );
}

function SplitLines({ lines }) {
  const cell = (l, side) => {
    if (!l)
      return (
        <>
          <td className="ln empty" />
          <td className="code empty" />
        </>
      );
    return (
      <>
        <td className={`ln ${l.t}`}>{side === 'old' ? (l.o ?? '') : (l.n ?? '')}</td>
        <td className={`code ${l.t}`}>
          <Code line={l} />
        </td>
      </>
    );
  };
  const rows = useMemo(() => pairs(lines), [lines]);
  return (
    <table className="diff-table split">
      <LazyRows
        rows={rows}
        cols={4}
        render={([a, b], i) => (
          <tr key={i}>
            {cell(a, 'old')}
            {cell(b, 'new')}
          </tr>
        )}
      />
    </table>
  );
}

// Skeletons of the views below, built from their own tables, line by line.
const CODE_WIDTHS = [64, 38, 82, 55, 0, 71, 46, 90, 33, 60, 77, 0, 52, 68, 41, 86];
const code = (i) => CODE_WIDTHS[i % CODE_WIDTHS.length] && `${CODE_WIDTHS[i % CODE_WIDTHS.length]}%`;
const cell = (w, end) => (
  <div className="sk-flow" style={end ? { justifyContent: 'flex-end' } : null}>
    {w ? <Bar w={w} h={8} /> : null}
  </div>
);
const lineNo = <td className="ln">{cell(14, true)}</td>;
const range = (n, from = 0) => Array.from({ length: n }, (_, i) => from + i);

function SkeletonLines({ rows, view }) {
  if (view === 'split')
    return (
      <table className="diff-table split">
        <tbody>
          {rows.map((i) => (
            <tr key={i}>
              {lineNo}
              <td className="code">{cell(code(i))}</td>
              {lineNo}
              <td className="code">{cell(code(i + 5))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  return (
    <table className="diff-table">
      <tbody>
        {rows.map((i) => (
          <tr key={i}>
            {lineNo}
            {lineNo}
            <td className="sign" />
            <td className="code">{cell(code(i))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Hunks (or, inline, the whole file) while the diff loads.
function DiffSkeleton({ view }) {
  if (view === 'inline')
    return (
      <Shape className="hunk inline" label="Loading the diff">
        <SkeletonLines rows={range(18)} />
      </Shape>
    );
  return (
    <Shape label="Loading the diff">
      {[9, 6].map((n, h) => (
        <div className="hunk" key={h}>
          <div className="hunk-header">
            <span className="sk-flow">
              <Bar w={150} h={9} />
            </span>
            <span className="hunk-actions sk-flow">
              <Bar w={84} h={18} style={{ borderRadius: 3 }} />
            </span>
          </div>
          <SkeletonLines rows={range(n, h * 9)} view={view} />
        </div>
      ))}
    </Shape>
  );
}

// The file view: its bar, then numbered lines.
const FileSkeleton = () => (
  <Shape className="file-view" label="Loading the file">
    <div className="file-view-bar">
      <span className="small sk-flow">
        <Bar w={60} h={9} />
      </span>
    </div>
    <table className="diff-table file-lines">
      <tbody>
        {range(24).map((i) => (
          <tr key={i}>
            {lineNo}
            <td className="code">{cell(code(i))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </Shape>
);

// Blame: blocks of lines, each opened by its commit's author, sha and age.
const BLAME_BLOCKS = [4, 2, 6, 3, 5, 4];
const BlameSkeleton = () => {
  let n = 0;
  return (
    <Shape label="Loading the blame">
      <table className="diff-table blame">
        <tbody>
          {BLAME_BLOCKS.flatMap((size, b) =>
            range(size).map((j) => {
              const i = n++;
              return (
                <tr key={i} className={j === 0 ? 'block-start' : ''}>
                  <td className="blame-gutter" style={{ borderLeftColor: 'var(--skeleton)' }}>
                    {j === 0 ? (
                      <div className="sk-flow">
                        <Bar w={18} h={18} round />
                        <Bar w={70 + (b % 3) * 16} h={9} />
                        <Bar w={48} h={9} />
                        <Bar w={40} h={9} />
                      </div>
                    ) : (
                      cell(0)
                    )}
                  </td>
                  {lineNo}
                  <td className="code">{cell(code(i))}</td>
                </tr>
              );
            }),
          )}
        </tbody>
      </table>
    </Shape>
  );
};

// File history: the list of commits, and the first one's changes.
const HistorySkeleton = ({ view }) => (
  <Shape className="history" label="Loading the file history">
    <div className="history-list">
      {[72, 55, 84, 48, 66, 78, 52, 60].map((w, i) => (
        <div className="history-item" key={i}>
          <Bar w={18} h={18} round />
          <span className="history-text">
            <span className="history-subject sk-flow">
              <Bar w={`${w}%`} h={10} />
            </span>
            <span className="small sk-flow">
              <Bar w="58%" h={8} />
            </span>
          </span>
          <Bar w={14} h={14} style={{ borderRadius: 3 }} />
        </div>
      ))}
    </div>
    <div className="history-diff">{view === 'file' ? <FileSkeleton /> : <DiffSkeleton view={view} />}</div>
  </Shape>
);

// A binary file: the two images side by side, or a line about its size.
const BinarySkeleton = ({ image }) =>
  image ? (
    <Shape className="image-diff" label="Loading the images">
      <div className="image-panes">
        {['Old image', 'New image'].map((title) => (
          <div className="image-pane" key={title}>
            <div className="image-title">{title}</div>
            <Bar w="100%" h={120} style={{ borderRadius: 'var(--radius)' }} />
            <div className="small sk-flow">
              <Bar w={90} h={8} />
            </div>
          </div>
        ))}
      </div>
    </Shape>
  ) : (
    <Shape className="pad binary-note sk-flow" label="Loading">
      <Bar w={180} h={10} />
    </Shape>
  );

// Where the old and new versions of the file in a diff come from:
// 'worktree', 'index' or a revision (null: that side has no file).
function versions(spec) {
  if (spec.kind === 'wip') {
    if (spec.mode === 'untracked') return [null, 'worktree'];
    return spec.mode === 'staged'
      ? [spec.status === 'A' ? null : 'HEAD', spec.status === 'D' ? null : 'index']
      : ['index', spec.status === 'D' ? null : 'worktree'];
  }
  if (spec.kind === 'compare') return [spec.sha, spec.status === 'D' ? null : 'worktree'];
  if (spec.kind === 'range') return [spec.status === 'A' ? null : spec.from, spec.status === 'D' ? null : spec.to];
  return [spec.status === 'A' ? null : `${spec.sha}^`, spec.status === 'D' ? null : spec.sha];
}

function ImagePane({ title, blob, type }) {
  const [dims, setDims] = useState(null);
  return (
    <div className="image-pane">
      <div className="image-title">{title}</div>
      {blob?.data ? (
        <div className="image-frame checker">
          <img
            src={`data:${type};base64,${blob.data}`}
            alt={title}
            onLoad={(e) => setDims([e.target.naturalWidth, e.target.naturalHeight])}
          />
        </div>
      ) : (
        <div className="image-frame empty muted">{blob ? 'Too large to preview' : 'No image'}</div>
      )}
      <div className="muted small">{blob && `${dims ? `${dims[0]} × ${dims[1]} px · ` : ''}${bytes(blob.size)}`}</div>
    </div>
  );
}

// The image diff: old and new side by side, or the new image laid
// over the old one in "difference" mode, where unchanged pixels turn black.
function ImageDiff({ old, next, type }) {
  const [overlay, setOverlay] = useState(false);
  const both = old?.data && next?.data;
  return (
    <div className="image-diff">
      {both && (
        <label className="check">
          <input type="checkbox" checked={overlay} onChange={(e) => setOverlay(e.target.checked)} /> Show the difference
        </label>
      )}
      {overlay && both ? (
        <div className="image-pane">
          <div className="image-title">Difference (unchanged pixels are black)</div>
          <div className="image-frame overlay">
            <img src={`data:${type};base64,${old.data}`} alt="Old image" />
            <img className="blend" src={`data:${type};base64,${next.data}`} alt="New image" />
          </div>
        </div>
      ) : (
        <div className="image-panes">
          <ImagePane title="Old image" blob={old} type={type} />
          <ImagePane title="New image" blob={next} type={type} />
        </div>
      )}
    </div>
  );
}

function BinaryContent({ spec, refreshKey }) {
  const [blobs, setBlobs] = useState(null);
  useEffect(() => {
    let live = true;
    setBlobs(null);
    const [from, to] = versions(spec);
    const get = (where, file) => (where ? api.git('fileBlob', where, file).catch(() => null) : null);
    Promise.all([get(from, spec.orig ?? spec.path), get(to, spec.path)]).then(
      ([old, next]) => live && setBlobs({ old, next }),
    );
    return () => {
      live = false;
    };
  }, [spec, refreshKey]);
  const type = IMAGE_TYPES[/\.([^./]+)$/.exec(spec.path)?.[1].toLowerCase()];
  if (!blobs) return <BinarySkeleton image={Boolean(type)} />;
  if (type) return <ImageDiff old={blobs.old} next={blobs.next} type={type} />;
  const { old, next } = blobs;
  return (
    <p className="muted pad binary-note">
      Binary file.{' '}
      {old && next
        ? `${bytes(old.size)} → ${bytes(next.size)}`
        : next
          ? `Added, ${bytes(next.size)}`
          : old
            ? `Deleted, was ${bytes(old.size)}`
            : ''}
    </p>
  );
}

function useDiffText(spec, context, refreshKey, ignoreWs) {
  const [text, setText] = useState(null);
  const [error, setError] = useState(null);
  // A diff loaded for another file or view mode must never be shown (or
  // used to build a hunk patch), so clear it before loading the new one.
  useEffect(() => {
    setText(null);
    setError(null);
  }, [spec, context, ignoreWs]);
  useEffect(() => {
    let live = true;
    const load =
      spec.kind === 'wip'
        ? api.git('fileDiff', spec.path, spec.mode, context, ignoreWs)
        : spec.kind === 'compare'
          ? api.git('compareFileDiff', spec.sha, spec.path, context, ignoreWs)
          : spec.kind === 'range'
            ? api.git('rangeFileDiff', spec.from, spec.to, spec.path, spec.orig, context, ignoreWs)
            : api.git('commitFileDiff', spec.sha, spec.path, spec.orig, context, ignoreWs);
    load
      .then((t) => {
        if (live) {
          setText(t);
          setError(null);
        }
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [spec, refreshKey, context, ignoreWs]);
  return [text, error];
}

// File View: the whole file as it is after the change (the
// working copy, the index or the commit; before it, for a deletion). The
// working copy can be edited and saved here ("Edit This File").
function FileContent({ spec, refreshKey, act, lang }) {
  // undefined while loading; null when that version doesn't exist.
  const [file, setFile] = useState(undefined);
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  // The file as it was when editing started: if it is different on disk at
  // save time, something else changed it.
  const base = useRef(null);
  const draftRef = useRef(null);
  draftRef.current = draft;
  const startEdit = (text) => {
    base.current = text;
    setDraft(text);
  };
  const [from, to] = versions(spec);
  const where = to ?? from;
  const editable = where === 'worktree';
  const path = to ? spec.path : (spec.orig ?? spec.path);
  // A refresh (the working copy changed) keeps the text shown, and the edit.
  // `spec.edit` (Edit File, Create File) opens straight into editing.
  const autoEdit = useRef(false);
  useEffect(() => {
    setDraft(null);
    setFile(undefined);
    autoEdit.current = !!spec.edit;
  }, [spec]);
  useEffect(() => {
    if (autoEdit.current && editable && file?.text != null) {
      autoEdit.current = false;
      startEdit(file.text);
    }
  }, [file, editable]);
  useEffect(() => {
    let live = true;
    setError(null);
    api
      .git('fileText', where, path)
      .then((f) => live && setFile(f))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [spec, refreshKey, where, path]);
  const text = file?.binary || file?.tooLarge ? null : file?.text;
  const lines = useMemo(() => (text == null ? [] : text.replace(/\n$/, '').split('\n')), [text]);
  const colored = useMemo(() => highlightLines(lines, lang), [lines, lang]);
  // Resolves true once saved (or nothing to save), false when not saved.
  const save = async () => {
    const text = draftRef.current;
    if (text == null) return true;
    if (saving) return false;
    setSaving(true);
    try {
      const disk = await api.git('fileText', 'worktree', path).catch(() => null);
      if (disk && !disk.binary && !disk.tooLarge && disk.text !== base.current) {
        const choice = await act.askOverwrite(path);
        if (choice === 'discard') {
          setDraft(null);
          return false;
        }
        if (choice !== 'overwrite') return false;
      }
      if (!(await act.saveFile(path, text))) return false;
      setDraft(null);
      return true;
    } finally {
      setSaving(false);
    }
  };
  // Staging this file while it has unsaved edits asks first (see act.stage).
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    if (draft == null) return undefined;
    const entry = {
      path,
      dirty: () => draftRef.current != null && draftRef.current !== base.current,
      save: () => saveRef.current(),
    };
    act.trackEditor?.(entry);
    return () => act.trackEditor?.(null, entry);
  }, [draft != null, path]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <p className="error-text pad">{error}</p>;
  if (file === undefined) return <FileSkeleton />;
  if (file === null) return <p className="muted pad">This version of the file doesn't exist.</p>;
  if (file.binary) return <BinaryContent spec={spec} refreshKey={refreshKey} />;
  if (file.tooLarge)
    return (
      <Notice
        icon="file"
        title="This file is too large to show"
        detail={`It is ${bytes(file.size)}. Open it in your editor to read or change it.`}
      >
        {spec.kind === 'wip' && spec.mode !== 'staged' && (
          <button className="btn-outline" onClick={() => act.openFile(spec.path)}>
            <Icon name="external" size={13} /> Open File
          </button>
        )}
      </Notice>
    );
  return (
    <div className="file-view">
      <div className="file-view-bar">
        <span className="muted small">
          {editable ? (draft != null ? 'Editing the working copy' : 'Working copy') : `${lines.length} lines`}
        </span>
        <span className="grow" />
        {editable && draft == null && (
          <button className="btn-outline" onClick={() => startEdit(file.text)}>
            <Icon name="pen" size={13} /> Edit This File
          </button>
        )}
        {draft != null && (
          <>
            <button className="btn-outline" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button
              className="btn-outline green"
              disabled={saving || draft === file.text}
              onClick={save}
              title={keyLabel('Ctrl+S')}
            >
              Save Changes
            </button>
          </>
        )}
      </div>
      {draft != null ? (
        <textarea
          className="file-editor"
          value={draft}
          spellCheck={false}
          autoFocus
          data-test="file-editor"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
              e.preventDefault();
              save();
            } else if (e.key === 'Escape') setDraft(null);
          }}
        />
      ) : (
        <table className="diff-table file-lines">
          <LazyRows
            rows={lines}
            cols={2}
            render={(l, i) => (
              <tr key={i} className="ctx">
                <td className="ln">{i + 1}</td>
                <td className="code">
                  <Code line={{ text: l, html: colored?.[i] }} />
                </td>
              </tr>
            )}
          />
        </table>
      )}
    </div>
  );
}

// "old mode 100644" / "new mode 100755" in a diff's header.
function modeChange(file) {
  const old = file.header.map((l) => /^old mode (\d+)/.exec(l)?.[1]).find(Boolean);
  const next = file.header.map((l) => /^new mode (\d+)/.exec(l)?.[1]).find(Boolean);
  return old && next ? [old, next] : null;
}

// A diff too large to draw straight away: what it is, and the ways on. Inline
// View shows the whole file, so it also offers the changes alone.
function LargeDiff({ text, view, onView, onShow }) {
  // The diff's lines, from its first hunk on (not the file headers).
  const lines = (text.slice(Math.max(0, text.indexOf('\n@@'))).match(/\n[-+ ]/g) ?? []).length;
  const size = `${lines.toLocaleString()} lines, ${bytes(text.length)}`;
  const inline = view === 'inline' && onView;
  return (
    <Notice
      icon="file"
      title={inline ? 'This file is large' : 'This diff is large'}
      detail={
        inline
          ? `Inline View shows the whole file (${size}), which can take a moment. Hunk View shows only what changed.`
          : `It runs to ${size}, which can take a moment to show.`
      }
    >
      {inline && (
        <button className="btn-outline" onClick={() => onView('hunk')}>
          <Icon name="viewHunk" size={13} /> Show Changes Only
        </button>
      )}
      <button className="btn-outline" onClick={onShow}>
        Show {inline ? 'Whole File' : 'Diff'} Anyway
      </button>
    </Notice>
  );
}

function DiffContent({ spec, view, refreshKey, act, hunkRefs, ignoreWs, lang, onView }) {
  const [showLarge, setShowLarge] = useState(false);
  const [text, error] = useDiffText(spec, view === 'inline' ? FULL_FILE : 3, refreshKey, ignoreWs);
  useEffect(() => setShowLarge(false), [spec]);
  const files = useMemo(
    () => (text == null || (text.length > LARGE && !showLarge) ? [] : parseDiff(text)),
    [text, showLarge],
  );
  // Each hunk's numbered lines, coloured by the file's language.
  const shown = useMemo(() => files.map((f) => f.hunks.map((h) => highlightHunk(numbered(h), lang))), [files, lang]);
  const wip = spec.kind === 'wip';
  // Selected lines, within a single hunk: { key: 'file:hunk', lines: Set, anchor }
  const [sel, setSel] = useState(null);
  useEffect(() => setSel(null), [text]);
  if (hunkRefs) hunkRefs.current = [];
  // With whitespace ignored the hunks aren't the file's real changes, so
  // they can't be staged or discarded from here.
  const linesEnabled = wip && spec.mode !== 'untracked' && view === 'hunk' && !ignoreWs;

  const pick = (key, hunk) => (i, range) =>
    setSel((cur) => {
      const lines = new Set(cur?.key === key ? cur.lines : []);
      if (range && cur?.key === key && cur.anchor != null) {
        const [from, to] = [Math.min(cur.anchor, i), Math.max(cur.anchor, i)];
        for (let k = from; k <= to; k++) if (/^[-+]/.test(hunk.lines[k])) lines.add(k);
        return { key, lines, anchor: cur.anchor };
      }
      if (lines.has(i)) lines.delete(i);
      else lines.add(i);
      return lines.size ? { key, lines, anchor: i } : null;
    });

  const hunkButtons = (file, hunk, key) => {
    if (view === 'inline' || ignoreWs) return null;
    // "Revert This Hunk": apply its inverse to the working copy.
    if (spec.kind === 'commit' || spec.kind === 'range') {
      return (
        <button
          className="btn-outline"
          title="Undo this hunk in your working files"
          data-test="revert-hunk"
          onClick={() => act.revertHunk(revertPatch(file, hunk, spec.status, spec.path))}
        >
          Revert Hunk
        </button>
      );
    }
    if (!wip || spec.mode === 'untracked') return null;
    const picked = sel?.key === key ? sel.lines : null;
    if (picked) {
      const n = `${picked.size} line${picked.size === 1 ? '' : 's'}`;
      if (spec.mode === 'staged') {
        return (
          <button
            className="btn-outline red"
            onClick={() => act.applyPatch(linesPatch(file, hunk, picked, true), { cached: true, reverse: true })}
          >
            Unstage {n}
          </button>
        );
      }
      return (
        <>
          <button className="btn-outline" onClick={() => act.discardHunk(linesPatch(file, hunk, picked, true), n)}>
            Discard {n}
          </button>
          <button
            className="btn-outline green"
            onClick={() => act.applyPatch(linesPatch(file, hunk, picked), { cached: true })}
          >
            Stage {n}
          </button>
        </>
      );
    }
    const patch = hunkPatch(file, hunk);
    if (spec.mode === 'staged') {
      return (
        <button className="btn-outline red" onClick={() => act.applyPatch(patch, { cached: true, reverse: true })}>
          Unstage Hunk
        </button>
      );
    }
    return (
      <>
        <button className="btn-outline" onClick={() => act.discardHunk(patch)}>
          Discard Hunk
        </button>
        <button className="btn-outline green" onClick={() => act.applyPatch(patch, { cached: true })}>
          Stage Hunk
        </button>
      </>
    );
  };

  return (
    <>
      {error && <p className="error-text pad">{error}</p>}
      {text == null && !error && <DiffSkeleton view={view} />}
      {text != null && text.length > LARGE && !showLarge && (
        <LargeDiff text={text} view={view} onView={onView} onShow={() => setShowLarge(true)} />
      )}
      {text != null && /^[-+ ]?version https:\/\/git-lfs\.github\.com\/spec\/v1$/m.test(text) && (
        <p className="muted pad">
          This file is stored in Git LFS; the diff shows its pointer (object id and size), not its contents.
        </p>
      )}
      {text != null && !text.trim() && (
        <p className="muted pad">
          {ignoreWs
            ? 'Only whitespace changed in this file.'
            : `No ${wip ? `${MODE_LABEL[spec.mode].toLowerCase()} ` : ''}changes in this file${wip ? ' anymore' : ''}.`}
        </p>
      )}
      {files.map((file, fi) => (
        <div key={fi}>
          {file.binary && <BinaryContent spec={spec} refreshKey={refreshKey} />}
          {modeChange(file) ? (
            <p className="muted pad mode-change" data-test="mode-change">
              File Mode Changes from {modeChange(file)[0]} to {modeChange(file)[1]}
            </p>
          ) : (
            file.hunks.length === 0 &&
            !file.binary &&
            file.header.some((l) => /mode/.test(l)) && (
              <p className="muted pad">{file.header.filter((l) => /mode/.test(l)).join(', ')}</p>
            )
          )}
          {view === 'inline' ? (
            <div className="hunk inline" ref={(el) => el && hunkRefs?.current.push(el)}>
              {file.hunks.map((h, hi) => (
                <UnifiedLines key={hi} lines={shown[fi][hi]} />
              ))}
            </div>
          ) : (
            file.hunks.map((h, hi) => (
              <div className="hunk" key={hi} ref={(el) => el && hunkRefs?.current.push(el)}>
                <div className="hunk-header">
                  <span className="mono">{h.header}</span>
                  <span className="hunk-actions">{hunkButtons(file, h, `${fi}:${hi}`)}</span>
                </div>
                {view === 'split' ? (
                  <SplitLines lines={shown[fi][hi]} />
                ) : (
                  <UnifiedLines
                    lines={shown[fi][hi]}
                    selected={sel?.key === `${fi}:${hi}` ? sel.lines : null}
                    onPick={linesEnabled ? pick(`${fi}:${hi}`, h) : null}
                  />
                )}
              </div>
            ))
          )}
        </div>
      ))}
    </>
  );
}

// Clicking a line number picks lines (Shift extends); Show History of These
// Lines opens their history (`onLineHistory`, git log -L).
function BlameContent({ spec, refreshKey, onSelectSha, onLineHistory, lang }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  // Picked lines, 1-based: { from, to, anchor }.
  const [pick, setPick] = useState(null);
  const rev = spec.kind === 'commit' ? spec.sha : spec.kind === 'range' ? spec.to : undefined;
  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    setPick(null);
    api
      .git('blame', spec.path, rev)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [spec, refreshKey, rev]);
  const pickLine = (n, extend) =>
    setPick((cur) =>
      extend && cur
        ? { from: Math.min(cur.anchor, n), to: Math.max(cur.anchor, n), anchor: cur.anchor }
        : cur && cur.from === n && cur.to === n
          ? null
          : { from: n, to: n, anchor: n },
    );
  const colored = useMemo(
    () =>
      data
        ? highlightLines(
            data.lines.map((l) => l.text),
            lang,
          )
        : null,
    [data, lang],
  );
  if (error)
    return (
      <p className="error-text pad">
        {/no such path|no such ref|does not exist/i.test(error) ? 'This file has no history to blame yet.' : error}
      </p>
    );
  if (!data) return <BlameSkeleton />;
  const picked = (i) => pick && i + 1 >= pick.from && i + 1 <= pick.to;
  return (
    <>
      {pick && (
        <div className="blame-pick" data-test="blame-pick">
          <span>
            {pick.from === pick.to ? `Line ${pick.from}` : `Lines ${pick.from}–${pick.to}`}
            <span className="muted"> · Shift-click a line number to pick more</span>
          </span>
          <span className="grow" />
          <button className="btn-outline" onClick={() => onLineHistory({ start: pick.from, end: pick.to, rev })}>
            <Icon name="history" size={12} /> Show History of {pick.from === pick.to ? 'This Line' : 'These Lines'}
          </button>
          <button
            className="icon-btn tiny"
            title="Clear"
            aria-label="Clear the picked lines"
            onClick={() => setPick(null)}
          >
            <Icon name="close" size={12} />
          </button>
        </div>
      )}
      <table className="diff-table blame">
        <LazyRows
          rows={data.lines}
          cols={3}
          render={(l, i) => {
            const c = data.commits[l.sha];
            const first = i === 0 || data.lines[i - 1].sha !== l.sha;
            const uncommitted = /^0+$/.test(l.sha);
            return (
              <tr key={i} className={`${first ? 'block-start' : ''} ${picked(i) ? 'picked' : ''}`}>
                <td className="blame-gutter" style={{ borderLeftColor: `hsl(${hue(l.sha)} 55% 50%)` }}>
                  {first &&
                    (uncommitted ? (
                      <span className="muted">Not committed yet</span>
                    ) : (
                      <>
                        <Avatar email={c.email} name={c.author} />
                        <span className="blame-author">{c.author}</span>
                        <button className="link mono" onClick={() => onSelectSha(l.sha)} title={c.summary}>
                          {short(l.sha)}
                        </button>
                        <span className="muted">{relTime(c.time)}</span>
                      </>
                    ))}
                </td>
                <td
                  className="ln pick"
                  title="Pick this line for its history (Shift: range)"
                  onClick={(e) => pickLine(i + 1, e.shiftKey)}
                >
                  {i + 1}
                </td>
                <td className="code">
                  <Code line={{ text: l.text, html: colored?.[i] }} />
                </td>
              </tr>
            );
          }}
        />
      </table>
    </>
  );
}

// One commit's patch of some lines (line history), as the diff views show it.
function PatchLines({ patch, view, lang }) {
  const hunks = useMemo(
    () => parseDiff(patch).flatMap((f) => f.hunks.map((h) => ({ h, lines: highlightHunk(numbered(h), lang) }))),
    [patch, lang],
  );
  if (!hunks.length) return <p className="muted pad">No changes to these lines in this commit.</p>;
  return hunks.map(({ h, lines }, i) => (
    <div className="hunk" key={i}>
      <div className="hunk-header">
        <span className="mono">{h.header}</span>
      </div>
      {view === 'split' ? <SplitLines lines={lines} /> : <UnifiedLines lines={lines} />}
    </div>
  ));
}

// With `lines` ({ start, end, rev }), only the commits that changed those
// lines, each with the patch of just those lines.
function HistoryContent({ spec, view, act, ignoreWs, lang, lines, onWholeFile }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [picked, setPicked] = useState(null);
  useEffect(() => {
    let live = true;
    setList(null);
    setError(null);
    setPicked(null);
    (lines ? api.git('lineHistory', spec.path, lines.start, lines.end, lines.rev) : api.git('fileHistory', spec.path))
      .then((l) => {
        if (!live) return;
        setList(l);
        setPicked(l[0] ?? null);
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [spec.path, lines]);
  const commitSpec = useMemo(
    () =>
      picked ? { kind: 'commit', sha: picked.sha, path: picked.path, orig: picked.orig, status: picked.status } : null,
    [picked],
  );
  const scope = lines && (
    <div className="history-scope" data-test="line-history">
      <Icon name="history" size={12} />
      <span className="grow">
        {lines.start === lines.end ? `Line ${lines.start}` : `Lines ${lines.start}–${lines.end}`}
      </span>
      <button className="link" onClick={onWholeFile}>
        Whole File
      </button>
    </div>
  );
  if (error)
    return (
      <>
        {scope}
        <p className="error-text pad">{error}</p>
      </>
    );
  if (!list) return <HistorySkeleton view={view} />;
  if (!list.length)
    return (
      <>
        {scope}
        <p className="muted pad">{lines ? 'No commits changed these lines.' : 'This file has no commits yet.'}</p>
      </>
    );
  return (
    <div className="history">
      <div className="history-list">
        {scope}
        {list.map((c) => (
          <button
            key={c.sha}
            className={`history-item ${picked?.sha === c.sha ? 'on' : ''}`}
            onClick={() => setPicked(c)}
          >
            <Avatar email={c.email} name={c.author} />
            <span className="history-text">
              <span className="history-subject">{c.subject}</span>
              <span className="muted small">
                {c.author} · {relTime(c.time)} · <span className="mono">{short(c.sha)}</span>
              </span>
            </span>
            {c.status && <StatusIcon status={c.status} />}
          </button>
        ))}
      </div>
      <div className="history-diff">
        {commitSpec &&
          (lines && view !== 'file' ? (
            <PatchLines patch={picked.patch} view={view} lang={lang} />
          ) : view === 'file' ? (
            <FileContent spec={commitSpec} act={act} lang={lang} />
          ) : (
            <DiffContent spec={commitSpec} view={view} act={act} ignoreWs={ignoreWs} lang={lang} />
          ))}
      </div>
    </div>
  );
}

const VIEWS = [
  ['hunk', 'viewHunk', 'Hunk View'],
  ['inline', 'viewInline', 'Inline View'],
  ['split', 'viewSplit', 'Split View'],
  ['file', 'fileView', 'File View'],
];

// True once highlight.js has loaded; starts loading it when colouring is on.
function useHighlighter(enabled) {
  const [ready, setReady] = useState(highlighterReady);
  useEffect(() => {
    if (!enabled || ready) return;
    let live = true;
    loadHighlighter().then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, [enabled, ready]);
  return ready;
}

export default function DiffView({
  spec,
  refreshKey,
  onClose,
  act,
  view,
  setView,
  wrap,
  setWrap,
  ignoreWs = false,
  setIgnoreWs,
  onSelectSha,
  encoding = 'utf-8',
  encodings = [],
  onEncoding,
  syntax = true,
}) {
  // A spec may open straight into Blame or History (the command palette does),
  // or into the File View to edit the file (`edit`), without changing the
  // view the other diffs use.
  const [mode, setMode] = useState(spec.initialMode ?? 'diff');
  // History of some lines, picked in Blame: { start, end, rev }.
  const [lines, setLines] = useState(null);
  const [localView, setLocalView] = useState(spec.edit ? 'file' : null);
  useEffect(() => setLocalView(spec.edit ? 'file' : null), [spec]);
  const shownView = localView ?? view;
  const pickView = (v) => {
    setLocalView(null);
    setView(v);
  };
  const [hunkIndex, setHunkIndex] = useState(-1);
  const hunkRefs = useRef([]);
  useEffect(() => {
    setMode(spec.initialMode ?? 'diff');
    setLines(null);
    setHunkIndex(-1);
  }, [spec]);

  const wip = spec.kind === 'wip';
  const hljsReady = useHighlighter(syntax);
  const lang = syntax && hljsReady ? langFor(spec.path) : null;
  const [dir, base] = splitPath(spec.path);
  const status = spec.mode === 'untracked' ? 'A' : spec.orig ? 'R' : (spec.status ?? 'M');

  const jump = (delta) => {
    const els = hunkRefs.current;
    if (!els.length) return;
    const next = Math.min(els.length - 1, Math.max(0, hunkIndex + delta));
    setHunkIndex(next);
    els[next].scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  const fileButtons = () => {
    if (!wip) return null;
    if (spec.mode === 'staged')
      return (
        <button className="btn-outline red" onClick={() => act.unstage([spec.path])}>
          Unstage File
        </button>
      );
    return (
      <>
        <button
          className="btn-outline"
          onClick={() => act.discard({ path: spec.path, status: spec.mode === 'untracked' ? '?' : 'M' })}
        >
          Discard File
        </button>
        <button className="btn-outline green" onClick={() => act.stage([spec.path])}>
          Stage File
        </button>
      </>
    );
  };

  return (
    <div className="diff-view">
      <div className="diff-head">
        <StatusIcon status={status} />
        <span className="diff-path" title={spec.orig ? `${spec.orig} → ${spec.path}` : spec.path}>
          {spec.orig && <span className="muted">{spec.orig} → </span>}
          <span className="muted">{dir}</span>
          <strong>{base}</strong>
        </span>
        <span className="pill">{wip ? MODE_LABEL[spec.mode] : spec.label}</span>
        <span className="grow" />
        {/* The encoding picker: how this repository's files are read. */}
        <select
          className="encoding"
          value={encoding}
          onChange={(e) => onEncoding?.(e.target.value)}
          title="File encoding for this repository"
          data-test="diff-encoding"
        >
          {encodings.map(([id, label]) => (
            <option key={id} value={id}>
              {label.replace(/^.*\((.*)\)$/, '$1')}
            </option>
          ))}
        </select>
        <button className="icon-btn" title="Close (Esc)" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="diff-toolbar">
        <span className="dt-left">
          {wip && spec.mode !== 'staged' && (
            <button
              className="btn-outline"
              title="Open the file in your default editor"
              onClick={() => act.openFile(spec.path)}
            >
              <Icon name="external" size={13} /> Open File
            </button>
          )}
          {mode === 'diff' && fileButtons()}
        </span>
        <span className="seg mode-seg">
          <button className={mode === 'diff' ? 'on' : ''} onClick={() => setMode('diff')}>
            Diff View
          </button>
          <button className={mode === 'blame' ? 'on' : ''} onClick={() => setMode('blame')}>
            <Icon name="blame" size={12} /> Blame
          </button>
          <button
            className={mode === 'history' ? 'on' : ''}
            onClick={() => {
              setLines(null);
              setMode('history');
            }}
          >
            <Icon name="history" size={12} /> History
          </button>
        </span>
        <span className="dt-right">
          {mode === 'diff' && shownView !== 'file' && (
            <>
              <button className="icon-btn tiny" title="Previous change" onClick={() => jump(-1)}>
                <Icon name="up" size={14} />
              </button>
              <button className="icon-btn tiny" title="Next change" onClick={() => jump(1)}>
                <Icon name="down" size={14} />
              </button>
              <span className="dt-sep" />
            </>
          )}
          {mode !== 'blame' &&
            VIEWS.map(([v, icon, title]) => (
              <button
                key={v}
                className={`icon-btn tiny view-btn ${shownView === v ? 'on' : ''}`}
                title={title}
                aria-label={title}
                onClick={() => pickView(v)}
              >
                <Icon name={icon} size={14} />
              </button>
            ))}
          {mode !== 'blame' && shownView !== 'file' && setIgnoreWs && (
            <button
              className={`icon-btn tiny view-btn ${ignoreWs ? 'on' : ''}`}
              title="Ignore Whitespace at Line Ends"
              aria-label="Ignore Whitespace at Line Ends"
              onClick={() => setIgnoreWs((v) => !v)}
            >
              <Icon name="whitespace" size={14} />
            </button>
          )}
          <button
            className={`icon-btn tiny view-btn ${wrap ? 'on' : ''}`}
            title="Word wrap"
            onClick={() => setWrap((w) => !w)}
          >
            <Icon name="wrap" size={14} />
          </button>
        </span>
      </div>
      <div className={`diff-body ${wrap ? 'wrap' : 'nowrap'} ${mode === 'history' ? 'no-scroll' : ''}`}>
        {mode === 'diff' && shownView === 'file' && (
          <FileContent spec={spec} refreshKey={refreshKey} act={act} lang={lang} />
        )}
        {mode === 'diff' && shownView !== 'file' && (
          <DiffContent
            spec={spec}
            view={shownView}
            refreshKey={refreshKey}
            act={act}
            hunkRefs={hunkRefs}
            ignoreWs={ignoreWs}
            lang={lang}
            onView={pickView}
          />
        )}
        {mode === 'blame' && (
          <BlameContent
            spec={spec}
            refreshKey={refreshKey}
            onSelectSha={onSelectSha}
            onLineHistory={(l) => {
              setLines(l);
              setMode('history');
            }}
            lang={lang}
          />
        )}
        {mode === 'history' && (
          <HistoryContent
            spec={spec}
            view={shownView}
            act={act}
            ignoreWs={ignoreWs}
            lang={lang}
            lines={lines}
            onWholeFile={() => setLines(null)}
          />
        )}
      </div>
    </div>
  );
}
