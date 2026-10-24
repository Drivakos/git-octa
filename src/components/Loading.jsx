// The app's loading states, shared by every screen:
// - Spinner: an action in progress (a button, the status bar, a row).
// - Loader: a spinner with a line of text ("Cloning…").
// - Skeleton: content on its way, shaped like what will appear.

export function Spinner({ small, label }) {
  return (
    <span
      className={small ? 'spinner small-spin' : 'spinner'}
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

export function Loader({ children, className = '' }) {
  return (
    <div className={`loader ${className}`} role="status">
      <Spinner /> {children}
    </div>
  );
}

// Varied line widths so a skeleton reads as text, not as a grid of bars.
const WIDTHS = [72, 54, 88, 63, 46, 80, 58, 92, 67, 50];
const width = (i, offset = 0) => `${WIDTHS[(i + offset) % WIDTHS.length]}%`;

// `variant` picks the shape:
// - lines: a paragraph (settings, dialogs)
// - list: rows with an icon (sidebar sections, file history)
// - code: a diff, blame or file view, with a line-number gutter
// - panel: a details panel (a title, a few facts, a body)
// - graph: commit rows with a dot and a message (opening a repository)
export function Skeleton({ variant = 'lines', rows, label = 'Loading', className = '' }) {
  const n = rows ?? { lines: 3, list: 4, code: 14, panel: 6, graph: 18 }[variant] ?? 3;
  const range = Array.from({ length: n }, (_, i) => i);
  return (
    <div className={`skeleton skeleton-${variant} ${className}`} role="status" aria-busy="true" aria-label={label}>
      {variant === 'panel' && (
        <>
          <div className="sk sk-title" />
          <div className="sk-row">
            <div className="sk sk-avatar" />
            <div className="sk sk-line" style={{ width: '40%' }} />
          </div>
        </>
      )}
      {range.map((i) =>
        variant === 'list' || variant === 'graph' ? (
          <div className="sk-row" key={i} style={variant === 'graph' ? { paddingLeft: `${(i % 3) * 14}px` } : null}>
            <div className={variant === 'graph' ? 'sk sk-dot' : 'sk sk-icon'} />
            <div className="sk sk-line" style={{ width: width(i) }} />
          </div>
        ) : variant === 'code' ? (
          <div className="sk-row" key={i}>
            <div className="sk sk-gutter" />
            <div className="sk sk-line" style={{ width: width(i, 3) }} />
          </div>
        ) : (
          <div className="sk sk-line" key={i} style={{ width: width(i, variant === 'panel' ? 5 : 0) }} />
        ),
      )}
    </div>
  );
}
