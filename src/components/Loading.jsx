// The app's loading states, shared by every screen:
// - Spinner: an action in progress (a button, the status bar, a row).
// - Loader: a spinner with a line of text ("Cloning…").
// - Shape and Bar: a skeleton, the component's own layout while its content
//   is on its way. Each component keeps its skeleton next to itself.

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
