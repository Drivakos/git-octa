import { Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import useFocusTrap from '../hooks/useFocusTrap.js';
import Icon from '../icons.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';
import { Spinner } from './Loading.jsx';

// Promise-based dialogs: `await dialogs.prompt({...})` resolves with the
// field values (or null), `await dialogs.confirm({...})` with true/false,
// `await dialogs.choose({ choices: [{ label, value }] })` with a value (or null).
// Dialogs queue up, so an askpass prompt can arrive during another dialog.
export function useDialogs() {
  const [queue, setQueue] = useState([]);

  const open = useCallback(
    (d) => new Promise((resolve) => setQueue((q) => [...q, { ...d, resolve, id: Math.random() }])),
    [],
  );

  const api = useMemo(
    () => ({
      prompt: (opts) => open({ kind: 'prompt', ...opts }),
      confirm: (opts) => open({ kind: 'confirm', ...opts }),
      choose: (opts) => open({ kind: 'choose', ...opts }),
      custom: (render, opts = {}) => open({ kind: 'custom', render, ...opts }),
    }),
    [open],
  );

  const current = queue[0];
  const close = (value) => {
    setQueue((q) => q.slice(1));
    current.resolve(value);
  };
  const element = current ? <Dialog key={current.id} d={current} close={close} /> : null;

  return { ...api, element };
}

// A dialog for screen readers too: named by its first heading, keyboard
// focus kept inside while it's open.
export function Modal({ children, onClose, wide, full }) {
  const ref = useRef(null);
  const titleId = useId();
  const [labelled, setLabelled] = useState(false);
  useLayoutEffect(() => {
    const h = ref.current?.querySelector('h1, h2, h3');
    if (h && !h.id) h.id = titleId;
    setLabelled(!!h);
  }, [titleId]);
  useFocusTrap(ref);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelled ? (ref.current?.querySelector('h1, h2, h3')?.id ?? titleId) : undefined}
        tabIndex={-1}
        className={`modal ${wide ? 'wide' : ''} ${full ? 'full' : ''}`}
      >
        {children}
      </div>
    </div>
  );
}

function Dialog({ d, close }) {
  if (d.kind === 'custom') {
    return (
      <Modal wide={d.wide} full={d.full} onClose={() => close(null)}>
        <ErrorBoundary label="this dialog" onClose={() => close(null)}>
          <Suspense fallback={null}>{d.render({ close })}</Suspense>
        </ErrorBoundary>
      </Modal>
    );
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
  if (d.kind === 'choose') {
    // Enter picks the primary (or last) choice, never a dangerous one: Cancel then.
    const focused = d.choices.find((c) => c.primary) ?? d.choices.findLast((c) => !c.danger);
    return (
      <Modal onClose={() => close(null)}>
        <h3>{d.title}</h3>
        {d.message && <p className="dialog-msg">{d.message}</p>}
        <div className="dialog-actions">
          <button autoFocus={!focused} onClick={() => close(null)}>
            Cancel
          </button>
          {d.choices.map((c) => (
            <button
              key={c.label}
              autoFocus={c === focused}
              className={c.danger ? 'danger' : c.primary ? 'primary' : ''}
              onClick={() => close(c.value)}
            >
              {c.label}
            </button>
          ))}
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
  // A field's `generate` (e.g. an AI stash message) resolves with its new value.
  const [generating, setGenerating] = useState(null);
  const generate = async (f) => {
    setGenerating(f.name);
    try {
      const value = await f.generate();
      if (typeof value === 'string') set(f.name, value);
    } finally {
      setGenerating(null);
    }
  };
  return (
    <Modal onClose={() => close(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          close(vals);
        }}
      >
        <h3>{d.title}</h3>
        {d.message && <pre className="dialog-msg">{d.message}</pre>}
        {d.fields.map((f, i) =>
          f.type === 'checkbox' ? (
            <label className="check" key={f.name}>
              <input type="checkbox" checked={vals[f.name]} onChange={(e) => set(f.name, e.target.checked)} />
              {f.label}
            </label>
          ) : f.type === 'select' ? (
            <label className="field" key={f.name}>
              {f.label && <span>{f.label}</span>}
              <select value={vals[f.name]} onChange={(e) => set(f.name, e.target.value)}>
                {f.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              {f.help && <span className="muted small">{f.help}</span>}
            </label>
          ) : f.type === 'textarea' ? (
            <label className="field" key={f.name}>
              {f.label && <span>{f.label}</span>}
              <textarea
                rows={f.rows ?? 5}
                autoFocus={i === 0}
                value={vals[f.name]}
                placeholder={f.placeholder}
                spellCheck={false}
                onChange={(e) => set(f.name, e.target.value)}
              />
              {f.help && <span className="muted small">{f.help}</span>}
            </label>
          ) : (
            <label className="field" key={f.name}>
              {f.label && <span>{f.label}</span>}
              <span className={f.generate ? 'input-row' : 'contents'}>
                <input
                  type={f.type || 'text'}
                  autoFocus={i === 0}
                  required={f.required}
                  value={vals[f.name]}
                  placeholder={f.placeholder}
                  spellCheck={false}
                  onChange={(e) => set(f.name, e.target.value)}
                />
                {f.generate && (
                  <button
                    type="button"
                    className="ai-btn"
                    title={f.generateLabel ?? 'Generate with AI'}
                    disabled={!!generating}
                    onClick={() => generate(f)}
                  >
                    {generating === f.name ? <Spinner /> : <Icon name="sparkles" size={15} />}
                  </button>
                )}
              </span>
            </label>
          ),
        )}
        <div className="dialog-actions">
          <button type="button" onClick={() => close(null)}>
            Cancel
          </button>
          <button type="submit" className="primary">
            {d.submitLabel ?? 'OK'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
