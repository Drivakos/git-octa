import { useCallback, useRef, useState } from 'react';

// Short messages in the corner; with desktopNotifications on, results (not
// info) also go to the desktop while the window isn't focused.
export default function useToasts(desktopNotifications) {
  const [toasts, setToasts] = useState([]);
  const notifyRef = useRef(desktopNotifications);
  notifyRef.current = desktopNotifications;
  const dismissToast = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback(
    (text, kind = 'info') => {
      const id = Math.random();
      setToasts((t) => [...t.slice(-4), { id, text, kind }]);
      if (notifyRef.current && kind !== 'info' && !document.hasFocus() && typeof Notification === 'function') {
        const n = new Notification(kind === 'error' ? 'Git Octa: something went wrong' : 'Git Octa', { body: text });
        n.onclick = () => window.octa.focusWindow();
      }
      setTimeout(() => dismissToast(id), kind === 'error' ? 10000 : 3500);
    },
    [dismissToast],
  );
  return { toasts, toast, dismissToast };
}
