import { useCallback, useRef, useState } from 'react';

const SHOWN = 3;
const LIFE = { error: 10000, info: 5000, success: 4000 };

// Errors, warnings and slow results pop up as toasts; routine successes
// (`pop` false) show in the status bar instead. With desktopNotifications on,
// results (not info) also go to the desktop while the window isn't focused.
export default function useToasts(desktopNotifications) {
  const [toasts, setToasts] = useState([]);
  const [note, setNote] = useState(null);
  const listRef = useRef([]);
  const timers = useRef(new Map());
  const noteTimer = useRef(null);
  const notifyRef = useRef(desktopNotifications);
  notifyRef.current = desktopNotifications;

  const update = useCallback((next) => {
    listRef.current = next;
    setToasts(next);
  }, []);
  const dismissToast = useCallback(
    (id) => {
      clearTimeout(timers.current.get(id));
      timers.current.delete(id);
      update(listRef.current.filter((x) => x.id !== id));
    },
    [update],
  );
  // `ms` 0 leaves the toast up until it's clicked away.
  const schedule = useCallback(
    (id, ms) => {
      clearTimeout(timers.current.get(id));
      timers.current.delete(id);
      if (!ms) return;
      timers.current.set(
        id,
        setTimeout(() => dismissToast(id), ms),
      );
    },
    [dismissToast],
  );
  // Hovering a toast keeps it open; leaving gives it a few more seconds, or
  // leaves one that doesn't time out alone.
  const holdToast = useCallback(
    (id, held) => {
      if (held) clearTimeout(timers.current.get(id));
      else schedule(id, listRef.current.find((x) => x.id === id)?.life === 0 ? 0 : 4000);
    },
    [schedule],
  );

  const toast = useCallback(
    // `details`: the raw text behind a plain-words message (Show details);
    // `action`: { label, run }, a button that fixes the problem (`actions`:
    // several, the first one the main one); `life`: how long it stays, for
    // the few messages worth more than the usual seconds (0: until the user
    // clicks it away).
    (text, kind = 'info', { pop = false, details, action, actions, life } = {}) => {
      if (notifyRef.current && kind !== 'info' && !document.hasFocus() && typeof Notification === 'function') {
        const n = new Notification(kind === 'error' ? 'Git Octa: something went wrong' : 'Git Octa', { body: text });
        n.onclick = () => window.octa.focusWindow();
      }
      if (kind === 'success' && !pop) {
        const id = Math.random();
        setNote({ id, text });
        clearTimeout(noteTimer.current);
        noteTimer.current = setTimeout(() => setNote((n) => (n?.id === id ? null : n)), 5000);
        return;
      }
      // The same message again counts up instead of stacking.
      const same = listRef.current.find((x) => x.text === text && x.kind === kind);
      if (same) {
        update(listRef.current.map((x) => (x === same ? { ...x, count: x.count + 1 } : x)));
        schedule(same.id, life ?? LIFE[kind] ?? LIFE.info);
        return;
      }
      const id = Math.random();
      const next = [...listRef.current, { id, text, kind, count: 1, details, action, actions, life }];
      for (const old of next.slice(0, -SHOWN)) {
        clearTimeout(timers.current.get(old.id));
        timers.current.delete(old.id);
      }
      update(next.slice(-SHOWN));
      schedule(id, life ?? LIFE[kind] ?? LIFE.info);
    },
    [schedule, update],
  );
  return { toasts, toast, dismissToast, holdToast, note };
}
