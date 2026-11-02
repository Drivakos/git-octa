// The app's loading states, shared by every screen:
// - Dots: the status bar, where there is no edge to run a bar along and the
//   indicator has to sit on a line of text.
// - BusyBar: everywhere else something is working. It runs along the edge of
//   whatever is loading -- under the palette's search box, across the width
//   of the line it belongs to -- or inline where there is only room for a
//   short strip.
// - Spinner: the button you just pressed is working, and it holds the icon's
//   place until it finishes.
// - Loader: a line of text with a BusyBar under it ("Cloning…").
// - Shape and Bar: a skeleton, the component's own layout while its content
//   is on its way. Each component keeps its skeleton next to itself.

// Three dots carrying a wave. A spinning ring in a dense list or along the
// status bar reads as noise; this sits quietly until you look at it.
export function Dots({ small, label }) {
  return (
    <svg
      className={small ? 'dots small-dots' : 'dots'}
      viewBox="0 0 28 10"
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <circle cx="4" cy="5" r="2.6" />
      <circle cx="14" cy="5" r="2.6" />
      <circle cx="24" cy="5" r="2.6" />
    </svg>
  );
}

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

// Something working, with a line of text saying what. The bar runs the full
// width of wherever the loader is placed.
export function Loader({ children, className = '' }) {
  return (
    <div className={`loader ${className}`} role="status">
      <span>{children}</span>
      <BusyBar />
    </div>
  );
}

// Work with no percentage to report. The default stretches to its container,
// to run along an edge; `inline` is a short strip for a line of text. The
// segment eases in and out of the track rather than sliding at a constant
// speed.
export function BusyBar({ inline, className = '', label }) {
  return (
    <span
      className={`busybar ${inline ? 'busybar-inline' : ''} ${className}`.trim()}
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <i />
    </span>
  );
}

// A shimmering placeholder for one piece of a component: a line of text, a
// picture, a button. `w` and `h` take any CSS size.
export const Bar = ({ w, h, round, className = '', style }) => (
  <div className={`sk ${round ? 'sk-round' : ''} ${className}`} style={{ width: w, height: h, ...style }} />
);

// A skeleton is the component itself, built with its own classes, with Bars
// where the content will go; Shape announces it as loading.
export function Shape({ className = '', label = 'Loading', style, children }) {
  return (
    <div className={className} style={style} role="status" aria-busy="true" aria-label={label}>
      {children}
    </div>
  );
}
