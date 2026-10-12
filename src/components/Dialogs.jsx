import { useCallback, useEffect, useMemo, useState } from 'react';

// Promise-based dialogs: `await dialogs.prompt({...})` resolves with the
// field values (or null), `await dialogs.confirm({...})` with true/false.
// Dialogs queue up, so an askpass prompt can arrive during another dialog.
export function useDialogs() {
  const [queue, setQueue] = useState([]);

  const open = useCallback(
    (d) => new Promise((resolve) => setQueue((q) => [...q, { ...d, resolve, id: Math.random() }])),
    [],
  );

  const api = useMemo(() => ({
    prompt: (opts) => open({ kind: 'prompt', ...opts }),
    confirm: (opts) => open({ kind: 'confirm', ...opts }),
    custom: (render, opts = {}) => open({ kind: 'custom', render, ...opts }),
  }), [open]);

  const current = queue[0];
  const close = (value) => {
    setQueue((q) => q.slice(1));
    current.resolve(value);
  };
  const element = current ? <Dialog key={current.id} d={current} close={close} /> : null;

  return { ...api, element };
}

export function Modal({ children, onClose, wide }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`}>{children}</div>
    </div>
  );
}

function Dialog({ d, close }) {
  if (d.kind === 'custom') {
    return <Modal wide={d.wide} onClose={() => close(null)}>{d.render({ close })}</Modal>;
  }
  if (d.kind === 'confirm') {
    return (
      <Modal onClose={() => close(false)}>
        <h3>{d.title}</h3>
        {d.message && <p className="dialog-msg">{d.message}</p>}
        <div className="dialog-actions">
          <button onClick={() => close(false)}>Cancel</button>
          <button autoFocus className={d.danger ? 'danger' : 'primary'} onClick={() => close(true)}>
            {d.confirmLabel ?? 'OK'}
          </button>
        </div>
      </Modal>
    );
  }
  return <PromptForm d={d} close={close} />;
}

function PromptForm({ d, close }) {
  const [vals, setVals] = useState(() =>
    Object.fromEntries(d.fields.map((f) => [f.name, f.value ?? (f.type === 'checkbox' ? false : '')])),
  );
  const set = (key, value) => setVals((v) => ({ ...v, [key]: value }));
  return (
    <Modal onClose={() => close(null)}>
      <form onSubmit={(e) => { e.preventDefault(); close(vals); }}>
        <h3>{d.title}</h3>
        {d.message && <pre className="dialog-msg">{d.message}</pre>}
        {d.fields.map((f, i) =>
          f.type === 'checkbox' ? (
            <label className="check" key={f.name}>
              <input type="checkbox" checked={vals[f.name]} onChange={(e) => set(f.name, e.target.checked)} />
              {f.label}
            </label>
          ) : (
            <label className="field" key={f.name}>
              {f.label && <span>{f.label}</span>}
              <input
                type={f.type || 'text'}
                autoFocus={i === 0}
                value={vals[f.name]}
                placeholder={f.placeholder}
                spellCheck={false}
                onChange={(e) => set(f.name, e.target.value)}
              />
            </label>
          ),
        )}
        <div className="dialog-actions">
          <button type="button" onClick={() => close(null)}>Cancel</button>
          <button type="submit" className="primary">{d.submitLabel ?? 'OK'}</button>
        </div>
      </form>
    </Modal>
  );
}
