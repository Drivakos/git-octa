import { useEffect, useState } from 'react';
import * as api from '../api.js';

// A new Git Octa release (electron/updates.js), shown in the status bar:
// Update downloads it, Restart installs it. Formats that can't update
// themselves open the release page instead. A failed check retries.
export default function useUpdates(toast) {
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
  return { update, download, install, act };
}
