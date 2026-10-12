import { useEffect, useState } from 'react';
import * as api from '../api.js';

const MARKERS = /^(<{7}|={7}|>{7})( |$)/m;

export default function ConflictEditor({ path, close }) {
  const [text, setText] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.git('readFile', path).then(setText).catch((e) => setError(e.message));
  }, [path]);

  const save = async () => {
    try {
      await api.git('writeFile', path, text);
      await api.git('stage', [path]);
      close(true);
    } catch (e) {
      setError(e.message);
    }
  };

  const hasMarkers = text != null && MARKERS.test(text);

  return (
    <div className="conflict-editor">
      <h3>Resolve conflict: {path}</h3>
      <p className="dialog-msg">
        Edit the file to the version you want, removing the <code>&lt;&lt;&lt;&lt;&lt;&lt;&lt;</code>,{' '}
        <code>=======</code> and <code>&gt;&gt;&gt;&gt;&gt;&gt;&gt;</code> markers, then save to mark it resolved.
      </p>
      {error && <p className="error-text">{error}</p>}
      {text == null ? (
        <p className="muted">Loading…</p>
      ) : (
        <textarea spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
      )}
      <div className="dialog-actions">
        {hasMarkers && <span className="warn-text">Conflict markers are still present</span>}
        <button onClick={() => close(false)}>Cancel</button>
        <button className="primary" disabled={text == null} onClick={save}>Save and mark resolved</button>
      </div>
    </div>
  );
}
