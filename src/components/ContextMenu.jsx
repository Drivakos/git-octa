import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { keyLabel } from '../keys.js';
import Icon from '../icons.jsx';

// items: [{ label, onClick, danger, disabled, keys, submenu: [...] } | '-']
// `header` (a node, or a function of onClose) goes above the items.
function MenuList({ items, onClose, style, innerRef, nested, header }) {
  const [open, setOpen] = useState(null);
  const [subPos, setSubPos] = useState(null);
  const ref = useRef(null);

  useLayoutEffect(() => {
    if (open == null || !ref.current) return;
    const row = ref.current.querySelectorAll(':scope > .menu-item')[open];
    if (!row) return;
    const r = row.getBoundingClientRect();
    const width = 300;
    const left = r.right + width > window.innerWidth ? r.left - width : r.right;
    setSubPos({ left, top: r.top - 4 });
  }, [open]);

  const rows = [];
  let itemIndex = -1;
  items.forEach((item, i) => {
    if (item === '-') {
      rows.push(<div key={`s${i}`} className="menu-sep" />);
      return;
    }
    itemIndex += 1;
    const idx = itemIndex;
    rows.push(
      <button
        key={i}
        className={`menu-item ${item.danger ? 'danger' : ''} ${open === idx ? 'open' : ''}`}
        disabled={item.disabled}
        onMouseEnter={() => setOpen(item.submenu ? idx : null)}
        onClick={() => {
          if (item.submenu) {
            setOpen(idx);
            return;
          }
          onClose();
          item.onClick();
        }}
      >
        <span>{item.label}</span>
        {item.keys && <kbd className="menu-keys">{keyLabel(item.keys)}</kbd>}
        {item.submenu && <Icon name="chevron" size={13} />}
      </button>,
    );
  });

  const openItem = open == null ? null : items.filter((x) => x !== '-')[open];
  return (
    <div
      className={`context-menu ${nested ? 'nested' : ''}`}
      ref={(el) => {
        ref.current = el;
        if (innerRef) innerRef.current = el;
      }}
      style={style}
    >
      {typeof header === 'function' ? header(onClose) : header}
      {rows}
      {openItem?.submenu && subPos && <MenuList items={openItem.submenu} onClose={onClose} style={subPos} nested />}
    </div>
  );
}

export default function ContextMenu({ x, y, items, header, onClose }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const r = ref.current.getBoundingClientRect();
    setPos({
      left: Math.min(x, window.innerWidth - r.width - 8),
      top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
  }, [x, y]);

  useEffect(() => {
    const onDown = (e) => !e.target.closest?.('.context-menu') && onClose();
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  return <MenuList items={items} header={header} onClose={onClose} style={pos} innerRef={ref} />;
}
