import { useLayoutEffect, useRef, useState } from 'react';
import { ErrorStamp, SuccessStamp } from './Motion.jsx';

// Long messages (git output) show their first lines, with the rest a click away.
function Toast({ t, onDismiss, onHold }) {
  const textRef = useRef(null);
  // The first action is the main button; any others sit beside it, quieter.
  const actions = t.actions ?? (t.action ? [t.action] : []);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = textRef.current;
    if (el && !open) setLong(el.scrollHeight > el.clientHeight + 1);
  }, [t.text, open]);
  return (
    <div
      role={t.kind === 'error' ? 'alert' : 'status'}
      className={`toast ${t.kind}`}
      onClick={() => onDismiss(t.id)}
      onMouseEnter={() => onHold(t.id, true)}
      onMouseLeave={() => onHold(t.id, false)}
    >
      <div className="toast-body">
        {t.kind === 'error' && <ErrorStamp size={16} />}
        {t.kind === 'success' && <SuccessStamp size={16} />}
        <pre ref={textRef} className={open ? '' : 'clamped'}>
          {t.text}
        </pre>
      </div>
      {open && t.details && <pre className="toast-details">{t.details}</pre>}
      {(long || open || t.count > 1 || t.details || actions.length > 0) && (
        <div className="toast-foot">
          {t.count > 1 && <span className="toast-count">×{t.count}</span>}
          {actions.map((a, i) => (
            <button
              key={a.label}
              className={i === 0 ? 'toast-action' : 'toast-more'}
              onClick={(e) => {
                e.stopPropagation();
                onDismiss(t.id);
                a.run();
              }}
            >
              {a.label}
            </button>
          ))}
          {(long || open || t.details) && (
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
    <div className={`toasts ${position}`} aria-live="polite">
      {toasts.map((t) => (
        <Toast key={t.id} t={t} onDismiss={onDismiss} onHold={onHold} />
      ))}
    </div>
  );
}
