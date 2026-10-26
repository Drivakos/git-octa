import Icon from '../icons.jsx';

// A message that stands in for a panel's content (a diff too large to draw
// at once, a panel that failed): an icon, a title, a line about it and the
// buttons that go on from there. `error` colours the icon red.
export default function Notice({ icon, title, detail, error, className = '', children }) {
  return (
    <div className={`notice ${error ? 'error' : ''} ${className}`} role={error ? 'alert' : undefined}>
      <Icon name={icon} size={22} />
      <h3>{title}</h3>
      {detail && <p className="notice-detail">{detail}</p>}
      {children && <div className="notice-actions">{children}</div>}
    </div>
  );
}
