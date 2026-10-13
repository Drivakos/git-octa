// `position`: Preferences > UI Customization > Notification Location.
export default function Toasts({ toasts, onDismiss, position = 'bottom-right' }) {
  return (
    <div className={`toasts ${position}`}>
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} onClick={() => onDismiss(t.id)}>
          <pre>{t.text}</pre>
        </div>
      ))}
    </div>
  );
}
