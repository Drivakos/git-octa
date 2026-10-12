import Icon from '../icons.jsx';

export default function Welcome({ recent, onOpen, onOpenPath, onClone, onInit, onRemoveRecent, busy }) {
  return (
    <div className="welcome">
      <div className="welcome-card">
        <div className="brand">
          <div className="brand-mark">GO</div>
          <div>
            <h1>Git Octa</h1>
            <p className="muted">A simple local Git client. Public and private repositories.</p>
          </div>
        </div>
        <div className="welcome-actions">
          <button className="big" onClick={onOpen} disabled={!!busy}><Icon name="folder" size={20} /> Open repository</button>
          <button className="big" onClick={onClone} disabled={!!busy}><Icon name="clone" size={20} /> Clone repository</button>
          <button className="big" onClick={onInit} disabled={!!busy}><Icon name="plus" size={20} /> New repository</button>
        </div>
        {busy && <p className="busy-line"><span className="spinner" /> {busy}</p>}
        <h4 className="section-title">Recent</h4>
        {recent.length === 0 ? (
          <p className="muted small">No recent repositories yet.</p>
        ) : (
          <ul className="recent-list">
            {recent.map((p) => (
              <li key={p}>
                <button className="recent-open" onClick={() => onOpenPath(p)} disabled={!!busy}>
                  <strong>{p.split('/').pop()}</strong>
                  <span className="muted small">{p}</span>
                </button>
                <button className="icon-btn" title="Remove from list" onClick={() => onRemoveRecent(p)}>
                  <Icon name="close" size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
