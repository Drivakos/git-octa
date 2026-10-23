// A strip along a panel's or column's side edge: drag it to set the width,
// double-click to give back the default. While dragging only the CSS
// variable `name` on `host` changes, so nothing re-renders until release,
// when onResize gets the new width (null on reset). `dir` is -1 when the
// strip sits on the left edge, so dragging left widens.
export default function Splitter({ className = '', hostRef, name, width, min, max, dir = 1, onResize }) {
  const start = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const host = hostRef.current;
    if (!host) return;
    const x0 = e.clientX;
    const limit = typeof max === 'function' ? max() : max;
    let w = width;
    const move = (ev) => {
      w = Math.round(Math.min(Math.max(min, limit), Math.max(min, width + dir * (ev.clientX - x0))));
      host.style.setProperty(name, `${w}px`);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('col-resizing');
      if (w !== width) onResize(w);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    document.body.classList.add('col-resizing');
  };
  return (
    <div
      className={`splitter ${className}`}
      title="Drag to resize, double-click to reset"
      onPointerDown={start}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onResize(null);
      }}
    />
  );
}
