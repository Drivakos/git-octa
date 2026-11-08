import { Dots } from './Loading.jsx';

// The commit search's modes (Ctrl+F).
export const SEARCH_BY = {
  message: {
    label: 'Message',
    title: 'Messages, authors and SHAs',
    placeholder: 'Search commits by message, author or SHA',
  },
  change: {
    label: 'Changes',
    title: 'Commits that added or removed a line with this text',
    placeholder: 'Search commits whose changes add or remove this text',
  },
  path: {
    label: 'Path',
    title: 'Commits that changed a file whose path has this text',
    placeholder: 'Search commits that changed a file or folder by name',
  },
};

// The commit search above the graph (useCommitSearch holds its state). Enter
// and ↑ ↓ step through the matches; ← → step in and out of the selected
// commit's files as they do outside the box. `keys`: the app's keyboard
// handlers (commands.jsx). `fileKey` / `panelDiff`: the file the details panel
// is on (selection.js). `resumeRef` is set when → opens a file's diff, which
// hides the box, so focus comes back to it when the diff closes.
export default function SearchBar({ search: s, keys, fileKey, panelDiff, resumeRef, onClose }) {
  return (
    <div className="search-bar">
      <input
        ref={s.searchRef}
        placeholder={SEARCH_BY[s.searchBy].placeholder}
        value={s.search}
        spellCheck={false}
        onChange={(e) => s.setSearch(e.target.value)}
        onFocus={() => (resumeRef.current = false)}
        onKeyDown={(e) => {
          const k = keys();
          const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
          const t = e.target;
          const caretAtEnd = t.selectionStart === t.value.length && t.selectionEnd === t.value.length;
          if (e.key === 'Enter') s.stepMatch(e.shiftKey ? -1 : 1);
          // → only with the caret at the end of the text; in the files, ↑ ↓
          // move through them.
          else if (plain && e.key === 'ArrowRight' && (fileKey != null || caretAtEnd)) {
            if (fileKey != null && !panelDiff) resumeRef.current = true;
            k.fileRight(e);
          } else if (plain && e.key === 'ArrowLeft' && fileKey != null) k.fileLeft(e);
          else if (plain && fileKey != null && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            k.stepGraph(e.key === 'ArrowDown' ? 1 : -1);
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            s.stepMatch(e.key === 'ArrowDown' ? 1 : -1);
          }
        }}
      />
      <span className="seg" role="group" aria-label="Search by" data-test="search-by">
        {Object.entries(SEARCH_BY).map(([by, m]) => (
          <button
            key={by}
            className={s.searchBy === by ? 'on' : ''}
            aria-pressed={s.searchBy === by}
            title={m.title}
            onClick={() => {
              s.setSearchBy(by);
              s.searchRef.current?.focus();
            }}
          >
            {m.label}
          </button>
        ))}
      </span>
      <span className="muted small search-count">
        {s.searching ? (
          <Dots />
        ) : s.search.trim() ? (
          `${s.matchIndex >= 0 ? s.matchIndex + 1 : 0} of ${s.searchMatches.length}`
        ) : (
          ''
        )}
      </span>
      <button className="icon-btn tiny" title="Previous (↑ or Shift+Enter)" onClick={() => s.stepMatch(-1)}>
        ▲
      </button>
      <button className="icon-btn tiny" title="Next (↓ or Enter)" onClick={() => s.stepMatch(1)}>
        ▼
      </button>
      <button className="icon-btn tiny" title="Close (Esc)" onClick={onClose}>
        ✕
      </button>
    </div>
  );
}
