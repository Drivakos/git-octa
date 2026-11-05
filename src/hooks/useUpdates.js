import { useEffect, useRef, useState } from 'react';
import * as api from '../api.js';
import { load, save } from '../storage.js';

// The version Don't show again was picked for; a newer one notifies again.
const SKIPPED = 'updateNoticeSkipped';

// A new Git Octa release (electron/updates.js), shown in the status bar:
// Update downloads it, Restart installs it. Formats that can't update
// themselves open the release page instead. A failed check retries.
//
// A release also gets a notification, once per start: closing it only hides
// it until the next start, and Don't show again stops it for that version. With
// system notifications on, a start the user isn't watching also gets a
// desktop notification.
export default function useUpdates(toast, desktopNotifications) {
  const [update, setUpdate] = useState({ status: 'idle' });
  useEffect(() => {
    api
      .updateState()
      .then(setUpdate)
      .catch(() => {});
    return window.octa.onUpdateState(setUpdate);
  }, []);

  const download = () =>
    api.downloadUpdate().catch((e) => toast(`Couldn't download the update: ${e.message}`, 'error'));
  const install = () => api.installUpdate().catch((e) => toast(`Couldn't install the update: ${e.message}`, 'error'));
  const act = () => {
    if (update.status === 'ready') install();
    else if (update.status === 'available' && update.installable) download();
    else if (update.status === 'available' && update.url) window.open(update.url);
    else if (update.status === 'error')
      api.checkUpdates().catch((e) => toast(`Couldn't check for updates: ${e.message}`, 'error'));
  };

  // The periodic check finds the same release every few hours: one
  // notification per version per start is enough.
  const noticed = useRef(new Set());
  const notifyRef = useRef(desktopNotifications);
  notifyRef.current = desktopNotifications;
  useEffect(() => {
    const { status, version, installable, url } = update;
    if (status !== 'available' || !version) return;
    if (noticed.current.has(version) || load(SKIPPED, '') === version) return;
    noticed.current.add(version);
    const text = `Git Octa ${version} is available`;
    if (
      notifyRef.current &&
      !document.hasFocus() &&
      typeof Notification === 'function' &&
      Notification.permission === 'granted'
    ) {
      const n = new Notification(text, {
        body: installable ? 'Open Git Octa to update.' : 'Open Git Octa to download it.',
      });
      n.onclick = () => window.octa.focusWindow();
    }
    toast(text, 'info', {
      life: 0,
      actions: [
        installable ? { label: 'Update', run: download } : { label: 'Download', run: () => window.open(url) },
        { label: "Don't show again", run: () => save(SKIPPED, version) },
      ],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [update.status, update.version]);

  return { update, download, install, act };
}
