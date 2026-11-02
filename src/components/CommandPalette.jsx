import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { keyLabel } from '../keys.js';
import { BusyBar } from './Loading.jsx';
import { Empty, NoMatches } from './Motion.jsx';

// The fuzzy finder (Ctrl+Shift+P): type to filter commands, Enter to
// run one. A command with `list` opens a second list in the same box (pick a
// branch to check out, a file to blame, a repository to open, …).

// Every word of the query must appear, in order of preference: at the start
// of the label, at a word start, anywhere; then as a loose subsequence.
function score(text, query) {
  if (!query) return 1;
  const t = text.toLowerCase();
  let total = 0;
  for (const word of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    const i = t.indexOf(word);
    if (i === 0) total += 30;
    else if (i > 0) total += /[\s/._-]/.test(t[i - 1]) ? 20 : 10;
    else {
      let j = 0;
      for (const ch of t) if (ch === word[j]) j++;
      if (j < word.length) return 0;
      total += 2;
    }
  }
  return total;
}

export default function CommandPalette({ root, onClose }) {
  // A stack of lists: the commands, then any sub-list a command opened.
  const [stack, setStack] = useState([root]);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const listId = useId();
  const level = stack[stack.length - 1];

  useEffect(() => {
    setStack([root]);
    setQuery('');
    setIndex(0);
  }, [root]);
  useEffect(() => {
    inputRef.current?.focus();
  }, [stack]);

  const items = useMemo(
    () =>
      level.items
        .map((it) => ({ it, s: score(`${it.label} ${it.keywords ?? ''}`, query.trim()) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s)
        .map((x) => x.it)
        .slice(0, 200),
    [level, query],
  );

  useEffect(() => {
    setIndex(0);
  }, [query, level]);
  useEffect(() => {
    listRef.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const choose = async (it) => {
    if (!it) return;
    if (it.list) {
      setLoading(true);
      try {
        const next = await it.list();
        if (next) {
          setStack((s) => [...s, next]);
          setQuery('');
        }
      } finally {
        setLoading(false);
      }
      return;
    }
    onClose();
    it.run?.();
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIndex((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(items[index]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (stack.length > 1) {
        setStack((s) => s.slice(0, -1));
        setQuery('');
      } else onClose();
    } else if (e.key === 'Backspace' && !query && stack.length > 1) {
      setStack((s) => s.slice(0, -1));
    }
  };

  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-label="Command palette">
        <div className="palette-input">
          {level.prefix && <span className="palette-prefix">{level.prefix}</span>}
          <input
            ref={inputRef}
            value={query}
            placeholder={level.placeholder}
            aria-label={level.placeholder}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={items[index] ? `${listId}-${index}` : undefined}
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
          {loading && <BusyBar className="palette-busy" label="Searching" />}
        </div>
        <div className="palette-list" ref={listRef} role="listbox" id={listId} aria-label={level.prefix ?? 'Commands'}>
          {items.map((it, i) => (
            <button
              key={it.id ?? it.label}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === index}
              tabIndex={-1}
              className={`palette-item ${i === index ? 'on' : ''}`}
              onMouseMove={() => setIndex(i)}
              onClick={() => choose(it)}
            >
              <span className="palette-label">{it.label}</span>
              {it.detail && <span className="palette-detail">{it.detail}</span>}
              {it.keys && <kbd>{keyLabel(it.keys)}</kbd>}
              {it.list && <span className="palette-more">›</span>}
            </button>
          ))}
          {!items.length && (
            <Empty art={<NoMatches />} title="No matches">
              {query ? <>Nothing matches “{query}”.</> : 'Nothing to show here.'}
            </Empty>
          )}
        </div>
      </div>
    </div>
  );
}
