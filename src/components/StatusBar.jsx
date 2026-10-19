import Icon from '../icons.jsx';

export default function StatusBar({ busy, note, onCancel, zoom, setZoom, version, repo, onActivityLog, onShortcuts }) {
  return (
    <footer className="statusbar">
      <span className="sb-left">
        {busy ? (
          <>
            <span className="spinner" /> {busy}
            {onCancel && (
              <button className="sb-btn sb-cancel" title="Stop the running git command" onClick={onCancel}>
                Cancel
              </button>
            )}
          </>
        ) : note ? (
          <span className="sb-note" key={note.id}>
            <Icon name="check" size={13} /> {note.text}
          </span>
        ) : repo ? (
          <span className="muted">{repo.path}</span>
        ) : null}
      </span>
      <span className="sb-right">
        <button className="sb-btn" title="Activity Log" aria-label="Activity Log" onClick={onActivityLog}>
          <Icon name="list" size={13} />
        </button>
        <button
          className="sb-btn"
          title="Keyboard Shortcuts (Ctrl+/)"
          aria-label="Keyboard Shortcuts"
          onClick={onShortcuts}
        >
          <Icon name="keyboard" size={13} />
        </button>
        <span className="sb-sep" />
        <button className="sb-btn" title="Zoom out (Ctrl+-)" onClick={() => setZoom(zoom - 0.1)}>
          <Icon name="zoomOut" size={13} />
        </button>
        <button className="sb-btn" title="Reset zoom (Ctrl+0)" onClick={() => setZoom(1)}>
          {Math.round(zoom * 100)}%
        </button>
        <button className="sb-btn" title="Zoom in (Ctrl+=)" onClick={() => setZoom(zoom + 0.1)}>
          <Icon name="zoomIn" size={13} />
        </button>
        <span className="sb-version">Git Octa {version}</span>
      </span>
    </footer>
  );
}
