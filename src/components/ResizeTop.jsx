import { useState } from 'react';

// Heights (px) the user dragged panel sections to, by section id, kept per
// viewer. Storage can be unavailable, so never rely on it.
export function useSizes(key) {
  const [sizes, setSizes] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(`octa.${key}`)) ?? {};
    } catch {
      return {};
    }
  });
  const setSize = (id, h) =>
    setSizes((s) => {
      const next = { ...s };
      if (h == null) delete next[id];
      else next[id] = h;
      try {
        localStorage.setItem(`octa.${key}`, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  return [sizes, setSize];
}

// A strip along a section's top edge: drag it to set the section's height,
// double-click to give the section back its natural size.
export default function ResizeTop({ onResize, min = 80 }) {
  const start = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const section = e.currentTarget.parentElement;
    const y0 = e.clientY,
      h0 = section.getBoundingClientRect().height;
    let moved = false;
    const move = (ev) => {
      moved = true;
      onResize(Math.max(min, Math.round(h0 - (ev.clientY - y0))));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('row-resizing');
      // Keep what the panel had room for, not how far the pointer went.
      if (moved) requestAnimationFrame(() => onResize(Math.round(section.getBoundingClientRect().height)));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    document.body.classList.add('row-resizing');
  };
  return (
    <div
      className="resize-top"
      title="Drag to resize, double-click to reset"
      onPointerDown={start}
      onDoubleClick={() => onResize(null)}
    />
  );
}
