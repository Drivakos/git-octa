import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { keyLabel } from '../keys.js';
import Icon from '../icons.jsx';

// items: [{ label, onClick, danger, disabled, keys, submenu: [...] } | '-']
// `header` (a node, or a function of onClose) goes above the items.
function MenuList({ items, onClose, style, innerRef, nested, header, focusFirst, onBack }) {
  const [open, setOpen] = useState(null);
  // A submenu opened from the keyboard takes the focus.
  const [openByKey, setOpenByKey] = useState(false);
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

  useEffect(() => {
    // Not when the header (a name field, say) took the focus already.
    if (focusFirst && !ref.current?.contains(document.activeElement))
      ref.current?.querySelector(':scope > .menu-item:not(:disabled)')?.focus();
  }, [focusFirst]);

  // ↑ ↓ Home End move between items, → opens a submenu, ← closes it.
  const onKeyDown = (e) => {
    const list = [...ref.current.querySelectorAll(':scope > .menu-item:not(:disabled)')];
    const i = list.indexOf(document.activeElement);
    const go = (n) => {
      e.preventDefault();
      e.stopPropagation();
      list[(n + list.length) % list.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i < 0 ? list.length - 1 : i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'ArrowRight' && document.activeElement?.getAttribute('aria-haspopup')) {
      e.preventDefault();
      e.stopPropagation();
      setOpenByKey(true);
      setOpen(Number(document.activeElement.dataset.index));
    } else if (e.key === 'ArrowLeft' && nested) {
      e.preventDefault();
      e.stopPropagation();
      onBack?.();
    }
  };

  const rows = [];
  let itemIndex = -1;
  items.forEach((item, i) => {
    if (item === '-') {
      rows.push(<div key={`s${i}`} className="menu-sep" role="separator" />);
      return;
    }
    itemIndex += 1;
    const idx = itemIndex;
    rows.push(
      <button
        key={i}
        role="menuitem"
        data-index={idx}
        aria-haspopup={item.submenu ? 'menu' : undefined}
        aria-expanded={item.submenu ? open === idx : undefined}
        tabIndex={-1}
        className={`menu-item ${item.danger ? 'danger' : ''} ${open === idx ? 'open' : ''}`}
        disabled={item.disabled}
        onMouseEnter={() => {
          setOpenByKey(false);
          setOpen(item.submenu ? idx : null);
        }}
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
      role="menu"
      ref={(el) => {
        ref.current = el;
        if (innerRef) innerRef.current = el;
      }}
      style={style}
      onKeyDown={onKeyDown}
    >
      {typeof header === 'function' ? header(onClose) : header}
      {rows}
      {openItem?.submenu && subPos && (
        <MenuList
          items={openItem.submenu}
          onClose={onClose}
          style={subPos}
          nested
          focusFirst={openByKey}
          onBack={() => {
            ref.current?.querySelectorAll(':scope > .menu-item')[open]?.focus();
            setOpen(null);
          }}
        />
      )}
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

  // Keyboard users land on the first item; focus goes back when it closes,
  // unless what the item opened (a dialog, a name field) has it.
  useEffect(() => {
    const before = document.activeElement;
    return () => {
      const lost = !document.activeElement || document.activeElement === document.body;
      if (lost && before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  return <MenuList items={items} header={header} onClose={onClose} style={pos} innerRef={ref} focusFirst />;
}
