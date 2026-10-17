import Icon from '../icons.jsx';

export default function StatusBar({ busy, zoom, setZoom, version, repo }) {
  return (
    <footer className="statusbar">
      <span className="sb-left">
        {busy ? (
          <>
            <span className="spinner" /> {busy}
          </>
        ) : repo ? (
          <span className="muted">{repo.path}</span>
        ) : null}
      </span>
      <span className="sb-right">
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
