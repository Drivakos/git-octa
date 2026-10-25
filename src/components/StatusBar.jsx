import Icon from '../icons.jsx';
import { keyLabel } from '../keys.js';
import { Spinner } from './Loading.jsx';

// The status bar's update button: what it says for each state of the update.
function updateLabel(u) {
  if (u.status === 'ready')
    return [`Restart to update to ${u.version}`, 'Quit, install the update and reopen Git Octa'];
  if (u.status === 'downloading') return [`Downloading ${u.version}… ${u.percent ?? 0}%`, 'Downloading the update'];
  if (u.status === 'available' && u.installable) return [`Update to ${u.version}`, 'Download the update'];
  if (u.status === 'available') return [`Git Octa ${u.version} is available`, 'Open the release page'];
  if (u.status === 'error') return ["Couldn't check for updates", `${u.error}. Click to try again`];
  return null;
}

export default function StatusBar({
  busy,
  note,
  onCancel,
  zoom,
  setZoom,
  version,
  repo,
  updating,
  onActivityLog,
  onShortcuts,
  update,
  onUpdate,
}) {
  const updateText = update && updateLabel(update);
  return (
    <footer className="statusbar">
      <span className="sb-left">
        {busy ? (
          <>
            <Spinner /> {busy}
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
        {!busy && repo && updating && (
          <span className="sb-updating" title="Updating the repository" data-test="sb-updating">
            <Spinner small label="Updating the repository" />
          </span>
        )}
      </span>
      <span className="sb-right">
        {updateText && (
          <>
            <button
              className={`sb-btn sb-update${update.status === 'error' ? ' sb-update-error' : ''}`}
              title={updateText[1]}
              disabled={update.status === 'downloading'}
              onClick={onUpdate}
              data-test="update"
            >
              <Icon name={update.status === 'error' ? 'warning' : 'down'} size={13} /> {updateText[0]}
            </button>
            <span className="sb-sep" />
          </>
        )}
        <button className="sb-btn" title="Activity Log" aria-label="Activity Log" onClick={onActivityLog}>
          <Icon name="list" size={13} />
        </button>
        <button
          className="sb-btn"
          title={keyLabel('Keyboard Shortcuts (Ctrl+/)')}
          aria-label="Keyboard Shortcuts"
          onClick={onShortcuts}
        >
          <Icon name="keyboard" size={13} />
        </button>
        <span className="sb-sep" />
        <button className="sb-btn" title={keyLabel('Zoom out (Ctrl+-)')} onClick={() => setZoom(zoom - 0.1)}>
          <Icon name="zoomOut" size={13} />
        </button>
        <button className="sb-btn" title={keyLabel('Reset zoom (Ctrl+0)')} onClick={() => setZoom(1)}>
          {Math.round(zoom * 100)}%
        </button>
        <button className="sb-btn" title={keyLabel('Zoom in (Ctrl+=)')} onClick={() => setZoom(zoom + 0.1)}>
          <Icon name="zoomIn" size={13} />
        </button>
        <span className="sb-version">Git Octa {version}</span>
      </span>
    </footer>
  );
}
