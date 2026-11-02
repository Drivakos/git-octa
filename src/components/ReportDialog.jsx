import { useEffect, useState } from 'react';
import * as api from '../api.js';
import { Spinner } from './Loading.jsx';

const HELP = 'help@gitocta.com';

// An error report before it goes (electron/reporting.js): each field with why
// it's there and what it holds, the optional ones as checkboxes, and the exact
// data that will be sent. `preview` and `first` (the data with the fields
// ticked at first) are loaded before it opens.
export default function ReportDialog({ preview, first, close }) {
  const { id, manual, available, fields } = preview;
  const [keys, setKeys] = useState(preview.chosen);
  const [comment, setComment] = useState('');
  const [email, setEmail] = useState('');
  const [data, setData] = useState(first);
  const [showData, setShowData] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  // The exact data follows the ticks and the text; the last one shown stays
  // until the next arrives.
  useEffect(() => {
    let live = true;
    const t = setTimeout(
      () =>
        api
          .reportEvent(id, keys, { comment, email })
          .then((d) => live && setData(d))
          .catch(() => {}),
      150,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [id, keys, comment, email]);

  const toggle = (key, on) => setKeys((k) => (on ? [...k, key] : k.filter((x) => x !== key)));
  const json = JSON.stringify(data, null, 2);
  const send = async () => {
    setSending(true);
    setError('');
    try {
      close(await api.reportSend(id, keys, { comment, email }));
    } catch (e) {
      setError(e.message);
      setSending(false);
    }
  };

  return (
    <div className="report">
      <h3>{manual ? 'Report a Problem' : 'Report this error?'}</h3>
      <p className="dialog-msg">
        {manual
          ? 'Tell the Git Octa team what went wrong. The report holds what you write and the details you tick below.'
          : 'A report helps fix this. It holds only what is listed here: never repository names or paths, branch or file names, code, or passwords and tokens.'}
      </p>
      <textarea
        className="report-comment"
        rows={manual ? 4 : 2}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder={manual ? 'What were you doing, and what happened?' : 'Anything to add? (optional)'}
        autoFocus={manual}
        data-test="report-comment"
      />
      <div className="report-fields">
        {fields.map((f) => (
          <label key={f.key} className="report-field" data-test={`report-field-${f.key}`}>
            <input
              type="checkbox"
              checked={f.required || keys.includes(f.key)}
              disabled={f.required}
              onChange={(e) => toggle(f.key, e.target.checked)}
            />
            <span className="report-field-text">
              <span className="report-field-label">{f.label}</span>
              <span className="muted"> {f.required ? `${f.why} Always included.` : f.why}</span>
              <pre className="report-value">{f.value}</pre>
            </span>
          </label>
        ))}
      </div>
      <input
        className="report-email"
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="Your email, if you'd like a reply (optional)"
      />
      <button className="link report-data-toggle" onClick={() => setShowData(!showData)} data-test="report-data-toggle">
        {showData ? 'Hide the exact data' : 'Show the exact data that will be sent'}
      </button>
      {showData && (
        <pre className="report-data" data-test="report-data">
          {json}
        </pre>
      )}
      {!available && (
        <p className="pref-warn report-note">
          Sending reports isn't set up in this version. Copy the report and email it to {HELP}.
        </p>
      )}
      {error && <p className="report-error">{error}</p>}
      <div className="dialog-actions">
        <span className="muted report-note">Preferences ▸ Privacy decides whether Git Octa asks first.</span>
        <button onClick={() => close(null)}>{manual ? 'Cancel' : "Don't Send"}</button>
        <button onClick={() => api.copy(json).then(() => close({ copied: true }))}>Copy</button>
        <button
          className="primary"
          disabled={!available || sending || (manual && !comment.trim())}
          onClick={send}
          data-test="report-send"
        >
          {sending && <Spinner />} Send Report
        </button>
      </div>
    </div>
  );
}

/**
 * Opens the review dialog for an error's report (`id`) or one the user writes
 * (null), and says how it went.
 */
export async function openReport({ dialogs, toast, id }) {
  let preview;
  let first;
  try {
    preview = await api.reportPreview(id);
    first = await api.reportEvent(preview.id, preview.chosen);
  } catch (e) {
    toast(e.message, 'error');
    return;
  }
  const result = await dialogs.custom(({ close }) => <ReportDialog preview={preview} first={first} close={close} />, {
    wide: true,
  });
  if (result?.copied) toast(`Report copied. Paste it into an email to ${HELP}.`, 'success');
  if (result?.reportId) reportSent(toast, result.reportId);
}

/**
 * Says a report went, with its ID to quote to support. `quiet`: one sent
 * without asking, noted in the status bar only.
 */
export const reportSent = (toast, reportId, { quiet = false } = {}) =>
  toast(
    `Report sent. If you write to ${HELP}, mention report ${reportId}.`,
    'success',
    quiet ? {} : { pop: true, action: { label: 'Copy ID', run: () => api.copy(reportId) } },
  );
