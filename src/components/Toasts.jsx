import { useLayoutEffect, useRef, useState } from 'react';

// Long messages (git output) show their first lines, with the rest a click away.
function Toast({ t, onDismiss, onHold }) {
  const textRef = useRef(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = textRef.current;
    if (el && !open) setLong(el.scrollHeight > el.clientHeight + 1);
  }, [t.text, open]);
  return (
    <div
      className={`toast ${t.kind}`}
      onClick={() => onDismiss(t.id)}
      onMouseEnter={() => onHold(t.id, true)}
      onMouseLeave={() => onHold(t.id, false)}
    >
      <pre ref={textRef} className={open ? '' : 'clamped'}>
        {t.text}
      </pre>
      {(long || open || t.count > 1) && (
        <div className="toast-foot">
          {t.count > 1 && <span className="toast-count">×{t.count}</span>}
          {(long || open) && (
            <button
              className="toast-more"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(!open);
              }}
            >
              {open ? 'Show less' : 'Show details'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// `position`: Preferences > UI Customization > Where notifications appear.
export default function Toasts({ toasts, onDismiss, onHold, position = 'bottom-right' }) {
  return (
    <div className={`toasts ${position}`}>
      {toasts.map((t) => (
        <Toast key={t.id} t={t} onDismiss={onDismiss} onHold={onHold} />
      ))}
    </div>
  );
}
