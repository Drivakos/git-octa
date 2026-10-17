import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';

// Filterable dropdown anchored under a toolbar control (branch picker).
// groups: [{ title, items: [{ key, label, icon, current, onSelect }] }]
export default function Picker({ x, y, groups, placeholder, onClose }) {
  const ref = useRef(null);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const r = ref.current.getBoundingClientRect();
    setPos({ left: Math.min(x, window.innerWidth - r.width - 8), top: y });
  }, [x, y]);

  useEffect(() => {
    const onDown = (e) => !ref.current?.contains(e.target) && onClose();
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const match = (s) => s.toLowerCase().includes(q.toLowerCase());
  const visible = groups
    .map((g) => ({ ...g, items: g.items.filter((i) => match(i.label)) }))
    .filter((g) => g.items.length);
  const first = visible[0]?.items[0];

  return (
    <div className="picker" ref={ref} style={pos}>
      <input
        autoFocus
        placeholder={placeholder}
        value={q}
        spellCheck={false}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && first) {
            onClose();
            first.onSelect();
          }
        }}
      />
      <div className="picker-list">
        {visible.map((g) => (
          <div key={g.title}>
            <div className="picker-group">{g.title}</div>
            {g.items.map((i) => (
              <button
                key={i.key}
                className={i.current ? 'current' : ''}
                onClick={() => {
                  onClose();
                  i.onSelect();
                }}
              >
                <Icon name={i.current ? 'check' : i.icon} size={13} />
                <span>{i.label}</span>
              </button>
            ))}
          </div>
        ))}
        {!visible.length && <div className="picker-empty">No matches</div>}
      </div>
    </div>
  );
}
