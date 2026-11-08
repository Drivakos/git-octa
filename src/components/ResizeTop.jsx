import { useState } from 'react';
import { load, save } from '../storage.js';

// Heights (px) the user dragged panel sections to, by section id.
export function useSizes(key) {
  const [sizes, setSizes] = useState(() => load(key, {}));
  const setSize = (id, h) =>
    setSizes((s) => {
      const next = { ...s };
      if (h == null) delete next[id];
      else next[id] = h;
      save(key, next);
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
