import Icon from '../icons.jsx';

// `aliases` are repository aliases (Rename tab), by path.
export default function TabBar({
  tabs,
  activeId,
  onActivate,
  onClose,
  onNew,
  onOpen,
  onSettings,
  onContext,
  onTabsList,
  aliases = {},
}) {
  return (
    <div className="tabbar">
      <button className="tab-icon-btn" title="Open a repository" onClick={onOpen}>
        <Icon name="folder" size={16} />
      </button>
      <div className="tabs">
        {tabs.map((t) => (
          <div
            key={t.id}
            className={`tab ${t.id === activeId ? 'active' : ''}`}
            onClick={() => onActivate(t.id)}
            onMouseDown={(e) => e.button === 1 && onClose(t.id)}
            onContextMenu={onContext ? (e) => onContext(e, t) : undefined}
            title={t.path ?? 'New tab'}
          >
            <Icon name="tab" size={13} className="tab-glyph" />
            <span className="tab-name">{(t.path && aliases[t.path]) || t.name || 'New tab'}</span>
            <button
              className="tab-close"
              title="Close tab"
              onClick={(e) => {
                e.stopPropagation();
                onClose(t.id);
              }}
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        ))}
        <button className="tab-icon-btn" title="New tab (Ctrl+T)" onClick={onNew}>
          <Icon name="plus" size={16} />
        </button>
      </div>
      <span className="grow" />
      {onTabsList && (
        <button className="tab-icon-btn" title="Tabs list (Ctrl + Shift + A)" onClick={onTabsList}>
          <Icon name="list" size={16} />
        </button>
      )}
      <button className="tab-icon-btn" title="Preferences" onClick={onSettings}>
        <Icon name="gear" size={16} />
      </button>
    </div>
  );
}
