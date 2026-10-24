import { useMemo, useRef, useState } from 'react';
import * as api from '../api.js';
import { compose, emptyPicks } from '../merge.js';
import { keyLabel } from '../keys.js';
import { withEol } from '../eol.js';

const MARKERS = /^(<{7}|={7}|>{7})( |$)/m;
const MARKER_LINE = /^(<{7}|={7}|>{7}|\|{7})( |$)/;
const show = (line) => line.replace(/\r?\n$/, '') || ' ';

// The merge tool: A (current) and B (incoming) side by side,
// click lines or "Take all" per conflict, and the output below is built from
// what was taken. The output can also be edited directly.
export default function ConflictEditor({ path, segments, labels, close, onExternal }) {
  const [picks, setPicks] = useState(() => emptyPicks(segments));
  const [output, setOutput] = useState(() => compose(segments, emptyPicks(segments), labels));
  const [edited, setEdited] = useState(false);
  const [current, setCurrent] = useState(0);
  const [askMarkers, setAskMarkers] = useState(false);
  const [error, setError] = useState(null);
  const chunkRefs = useRef({ a: [], b: [] });
  const gutterRef = useRef(null);
  const total = picks.length;

  const update = (next) => {
    setPicks(next);
    setOutput(compose(segments, next, labels));
    setEdited(false);
    setAskMarkers(false);
  };
  const toggleLine = (n, side, i) =>
    update(
      picks.map((p, k) => {
        if (k !== n) return p;
        const set = new Set(p[side]);
        if (set.has(i)) set.delete(i);
        else set.add(i);
        return { ...p, [side]: set };
      }),
    );
  const chunks = useMemo(() => segments.filter((s) => !s.common), [segments]);
  const allTaken = (n, side) => chunks[n][side].length > 0 && picks[n][side].size === chunks[n][side].length;
  const takeAll = (n, side) =>
    update(
      picks.map((p, k) =>
        k !== n
          ? p
          : {
              ...p,
              [side]: allTaken(n, side) ? new Set() : new Set(chunks[n][side].map((_, i) => i)),
            },
      ),
    );
  const takeSideEverywhere = (side) =>
    update(
      chunks.map((c) => ({
        a: side === 'a' ? new Set(c.a.map((_, i) => i)) : new Set(),
        b: side === 'b' ? new Set(c.b.map((_, i) => i)) : new Set(),
      })),
    );
  const resolvedCount = picks.filter((p) => p.a.size || p.b.size).length;
  const outputLines = output.split('\n');
  const markerLines = outputLines.filter((l) => MARKER_LINE.test(l)).length;

  const goTo = (n) => {
    const next = (n + total) % total;
    setCurrent(next);
    for (const side of ['a', 'b'])
      chunkRefs.current[side][next]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const save = async (withMarkers) => {
    if (!withMarkers && MARKERS.test(output)) {
      setAskMarkers(true);
      return;
    }
    try {
      await api.git('writeFile', path, withEol(output));
      if (!withMarkers) await api.git('stage', [path]);
      close(withMarkers ? 'markers' : 'resolved');
    } catch (e) {
      setError(e.message);
    }
  };

  const side = (key) => {
    let n = -1;
    return (
      <div className="merge-side">
        <div className={`merge-side-head ${key}`}>
          <span className="merge-badge">{key.toUpperCase()}</span>
          <span className="merge-side-label">{labels[key]}</span>
          <span className="muted small">{key === 'a' ? 'current' : 'incoming'}</span>
        </div>
        <div className="merge-code">
          {segments.map((s, si) => {
            if (s.common)
              return s.common.map((l, i) => (
                <div key={`${si}-${i}`} className="merge-line common">
                  {show(l)}
                </div>
              ));
            n += 1;
            const k = n;
            return (
              <div
                key={si}
                ref={(el) => {
                  chunkRefs.current[key][k] = el;
                }}
                className={`merge-chunk ${k === current ? 'current' : ''}`}
                onClick={() => setCurrent(k)}
              >
                <div className="merge-chunk-head">
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={allTaken(k, key)}
                      disabled={!s[key].length}
                      onChange={() => takeAll(k, key)}
                    />
                    Take all
                  </label>
                  <span className="muted small">
                    conflict {k + 1} of {total}
                  </span>
                </div>
                {s[key].length === 0 && <div className="merge-line empty">(no lines)</div>}
                {s[key].map((l, i) => {
                  const taken = picks[k][key].has(i);
                  return (
                    <div
                      key={i}
                      className={`merge-line pick ${taken ? 'taken' : ''}`}
                      title={taken ? "Don't take this line" : 'Take this line'}
                      onClick={() => toggleLine(k, key, i)}
                    >
                      <span className="merge-tick">{taken ? '✓' : ''}</span>
                      {show(l)}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // Ctrl+S: save the output and mark the file resolved.
  const onKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      save(false);
    }
  };

  return (
    <div className="merge-editor" onKeyDown={onKeyDown}>
      <h3>
        <span className="merge-title">{path}</span>
        <span className="merge-nav">
          <span className="muted small">
            {resolvedCount} of {total} conflict{total === 1 ? '' : 's'} resolved
          </span>
          <button className="icon-btn tiny" title="Previous conflict" onClick={() => goTo(current - 1)}>
            ▲
          </button>
          <button className="icon-btn tiny" title="Next conflict" onClick={() => goTo(current + 1)}>
            ▼
          </button>
        </span>
      </h3>
      <div className="merge-sides">
        {side('a')}
        {side('b')}
      </div>
      <div className="merge-output-head">
        <span>Output</span>
        {markerLines ? (
          <span className="warn-text small" data-test="marker-count">
            {markerLines} conflict marker line{markerLines === 1 ? '' : 's'} left
          </span>
        ) : (
          <span className="muted small">
            {edited ? 'Edited by hand; taking lines rebuilds it' : 'Click lines above to take them, or edit here'}
          </span>
        )}
      </div>
      <div className="merge-output-wrap">
        {/* Line numbers; lines that are still conflict markers stand out. */}
        <div className="merge-gutter" ref={gutterRef} aria-hidden="true">
          {outputLines.map((l, i) => (
            <div key={i} className={MARKER_LINE.test(l) ? 'marker' : undefined}>
              {i + 1}
            </div>
          ))}
        </div>
        <textarea
          className="merge-output"
          spellCheck={false}
          wrap="off"
          aria-label="Output"
          value={output}
          onScroll={(e) => {
            if (gutterRef.current) gutterRef.current.scrollTop = e.target.scrollTop;
          }}
          onChange={(e) => {
            setOutput(e.target.value);
            setEdited(true);
            setAskMarkers(false);
          }}
        />
      </div>
      {error && <p className="error-text">{error}</p>}
      {askMarkers ? (
        <div className="dialog-actions">
          <span className="warn-text">Some conflicts are still unresolved. What next?</span>
          <button onClick={() => setAskMarkers(false)}>Keep editing</button>
          <button className="danger" onClick={() => save(true)}>
            Save with conflict markers
          </button>
        </div>
      ) : (
        <div className="dialog-actions">
          <button onClick={() => takeSideEverywhere('a')}>Take all A</button>
          <button onClick={() => takeSideEverywhere('b')}>Take all B</button>
          <button onClick={() => update(emptyPicks(segments))}>Reset</button>
          {onExternal && (
            <button
              onClick={() => {
                close(null);
                onExternal();
              }}
            >
              Open in merge tool
            </button>
          )}
          <span className="merge-spacer" />
          <button onClick={() => close(null)}>Cancel</button>
          <button className="primary" title={keyLabel('Ctrl+S')} onClick={() => save(false)}>
            Save and mark resolved
          </button>
        </div>
      )}
    </div>
  );
}
