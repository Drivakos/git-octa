import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.js';

export default function useHosting({ data, repoPath, repoRef, prefsEpoch }) {
  // Pull requests and issues for the left panel, with the repository's
  // saved filters (null: the defaults). Reloaded when the remotes change
  // (the main process decides which are on GitHub or Bitbucket), after
  // fetches and every five minutes.
  const [hosting, setHosting] = useState(null);
  // The Create Pull Request panel: { branch } while open.
  const [creatingPr, setCreatingPr] = useState(null);
  const hostingSeq = useRef(0);
  const hostedRemotes = data?.refs.remotes.map((r) => `${r.name} ${r.url}`).join('\n') ?? '';
  const loadHosting = useCallback(async () => {
    const path = repoRef.current;
    if (!path) return;
    const seq = ++hostingSeq.current;
    const [list, saved] = await Promise.all([
      api.hostingList().catch((e) => ({ remotes: [], error: e.message })),
      api.repoSettings(path).catch(() => ({})),
    ]);
    if (repoRef.current === path && seq === hostingSeq.current) {
      setHosting({
        ...list,
        prFilters: saved.pullRequests?.filters ?? null,
        issueFilters: saved.issues?.filters ?? null,
      });
    }
  }, [repoRef]);
  useEffect(() => {
    setHosting(null);
    setCreatingPr(null);
    if (!hostedRemotes) return undefined;
    loadHosting();
    const timer = setInterval(loadHosting, 5 * 60000);
    return () => clearInterval(timer);
  }, [repoPath, hostedRemotes, loadHosting]);
  // A token saved in Preferences > Integrations applies on leaving them.
  useEffect(() => {
    if (prefsEpoch && hostedRemotes) loadHosting();
  }, [prefsEpoch]); // eslint-disable-line react-hooks/exhaustive-deps
  return { hosting, setHosting, creatingPr, setCreatingPr, hostedRemotes, loadHosting };
}
