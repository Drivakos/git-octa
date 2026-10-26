import { useEffect } from 'react';
import * as api from '../api.js';

// What's new after an update: the first start on a new version shows a
// notification whose button opens that version's entry on the website's
// changelog. Main (electron/updates.js) answers once per release, and a
// first install gets nothing. With system notifications on, a start the
// user isn't watching also gets a desktop notification, which opens the
// same page when clicked.
export default function useReleaseNote(toast, desktopNotifications) {
  useEffect(() => {
    api
      .releaseNote()
      .then((note) => {
        if (!note) return;
        const show = () => window.open(note.url);
        if (
          desktopNotifications &&
          !document.hasFocus() &&
          typeof Notification === 'function' &&
          Notification.permission === 'granted'
        ) {
          const n = new Notification(`Git Octa ${note.version}`, { body: "See what's new in this version." });
          n.onclick = show;
        }
        // It stays up until it's clicked away: a release is worth more than
        // the few seconds an ordinary message gets.
        toast(`Git Octa updated to ${note.version}`, 'info', {
          life: 0,
          action: { label: "What's new", run: show },
        });
      })
      .catch(() => {});
    // Asked once per start: main has already forgotten the note by now, and
    // turning notifications on later shouldn't ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
